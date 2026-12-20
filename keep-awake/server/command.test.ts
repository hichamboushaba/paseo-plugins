import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { unlink, mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { suppressionCommand, type SuppressionCommand, type SuppressionResolution } from "./command.js";

function spec(resolution: SuppressionResolution): SuppressionCommand {
  if (resolution.status !== "ok") {
    assert.fail(`expected a runnable command, got "${resolution.status}"`);
  }
  return resolution.spec;
}

const POSIX_ONLY = { skip: process.platform === "win32" };

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 5_000, description = "condition"): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await predicate()) {
      return;
    }
    if (Date.now() >= deadline) {
      throw new Error(`timed out waiting for ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function readEvents(path: string): Promise<string[]> {
  try {
    return (await readFile(path, "utf8")).split("\n").filter((line) => line !== "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

function killGroup(child: ChildProcess): void {
  if (child.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGTERM");
      return;
    } catch {
      // Group may already have exited.
    }
  }
  child.kill("SIGTERM");
}

async function withLinuxHarness(
  options: {
    initialOwner?: string;
    waitBlocks?: boolean;
    inhibitMode?: "exec" | "fail-fast";
  },
  run: (harness: {
    dir: string;
    log: string;
    setOwner: (owner: string) => Promise<void>;
    blockWait: () => Promise<void>;
    releaseWait: () => Promise<void>;
    stopPlugin: () => void;
    waitForExit: () => Promise<number | null>;
    events: () => Promise<string[]>;
  }) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "keep-awake-"));
  const bin = join(dir, "bin");
  await mkdir(bin);
  const log = join(dir, "events");
  const ownerFile = join(dir, "owner");
  const waitGate = join(dir, "wait-gate");
  const stub = async (name: string, body: string) =>
    writeFile(join(bin, name), `${body}\n`, { mode: 0o755 });

  await writeFile(ownerFile, options.initialOwner ?? ":1.10");
  if (!options.waitBlocks) {
    await writeFile(waitGate, "open");
  }

  // Omit shebangs so macOS executes stubs immediately via /bin/sh without extra first-exec overhead.
  await stub("systemd-inhibit", "exit 0");
  await stub(
    "sleep",
    `echo "sleep $1" >> '${log}'\n/bin/sleep 0.02`,
  );
  await stub(
    "gdbus",
    [
      `if [ "$1" = "wait" ]; then`,
      `  echo "wait" >> '${log}'`,
      `  while [ ! -f '${waitGate}' ]; do /bin/sleep 0.02; done`,
      `  exit 0`,
      `fi`,
      `v=$(cat '${ownerFile}')`,
      `[ -n "$v" ] || exit 1`,
      `printf "('%s',)\\n" "$v"`,
    ].join("\n"),
  );

  // The owner-watched child sets `expected`; the fallback child runs with it empty.
  const runChild = options.inhibitMode === "fail-fast" ? "exit 1" : `"$7" -c "$9"`;
  await stub(
    "gnome-session-inhibit",
    [
      `if [ -n "$expected" ]; then`,
      `  echo "inhibit $expected" >> '${log}'`,
      `  ${runChild}`,
      `  echo "inhibit-exit $expected" >> '${log}'`,
      `else`,
      `  echo "fallback" >> '${log}'`,
      `  ${runChild}`,
      `  echo "fallback-exit" >> '${log}'`,
      `fi`,
    ].join("\n"),
  );

  const plugin = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
  const resolved = spec(suppressionCommand("linux", { keepDisplayAwake: false, customCommand: "" }, plugin.pid!));
  const child = spawn(resolved.command, resolved.args, {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DBUS_SESSION_BUS_ADDRESS: "test" },
    stdio: "ignore",
    detached: true,
  });

  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
  });

  try {
    await run({
      dir,
      log,
      setOwner: (owner) => writeFile(ownerFile, owner),
      blockWait: () => unlink(waitGate).catch(() => {}),
      releaseWait: () => writeFile(waitGate, "open"),
      stopPlugin: () => plugin.kill("SIGTERM"),
      waitForExit: async () => {
        const result = await Promise.race([
          exited,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("script did not exit")), 5_000)),
        ]);
        return result;
      },
      events: () => readEvents(log),
    });
  } finally {
    killGroup(child);
    plugin.kill("SIGTERM");
    await exited.catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
}

test("darwin prevents idle and disk sleep and watches the plugin pid", () => {
  const resolved = suppressionCommand("darwin", { keepDisplayAwake: false, customCommand: "" }, 4242);
  assert.deepEqual(resolved, { status: "ok", spec: { command: "caffeinate", args: ["-i", "-m", "-w", "4242"] } });
});

test("darwin adds the display assertion when asked", () => {
  const resolved = suppressionCommand("darwin", { keepDisplayAwake: true, customCommand: "" }, 4242);
  assert.deepEqual(resolved, {
    status: "ok",
    spec: { command: "caffeinate", args: ["-i", "-m", "-d", "-w", "4242"] },
  });
});

test("linux waits for the GNOME session manager before taking its inhibitor", () => {
  const linux = spec(suppressionCommand("linux", { keepDisplayAwake: false, customCommand: "" }, 4242));
  assert.equal(linux.command, "sh");
  assert.equal(linux.args[0], "-c");
  const script = linux.args[1] ?? "";
  assert.match(script, /systemd-inhibit --what=idle.*--mode=block tail --pid=4242 -f \/dev\/null &/);
  assert.match(script, /gdbus wait --session --timeout=300/);
  assert.match(script, /GetNameOwner/);
  assert.match(script, /sleep 10/);
  assert.match(script, /expected="\$owner" gnome-session-inhibit/);
  assert.match(script, /\[ "\$current" = "\$owner" \] && sleep 30/);
  assert.match(script, /fallbackWatcher='while kill -0 4242 .*\[ -n "\$owner" \] && exit 0; sleep 10; done'/);
  assert.match(script, /if \[ -z "\$owner" \]; then gnome-session-inhibit .*sh -c "\$fallbackWatcher"; kill -0 4242 2>\/dev\/null \|\| break;/);
  assert.match(script, /kill -0 4242 2>\/dev\/null \|\| break/);
});

test("linux shell holds the inhibitor while the GNOME session owner stays the same", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: ":1.10" }, async (h) => {
    await waitFor(
      async () => {
        const events = await h.events();
        return events.includes("inhibit (':1.10',)") && events.filter((e) => e === "sleep 10").length >= 2;
      },
      5_000,
      "initial inhibitor and owner polling",
    );
    const events = await h.events();
    assert.equal(events.filter((e) => e.startsWith("inhibit ")).length, 1);
    assert.equal(events.includes("inhibit-exit (':1.10',)"), false);
    assert.equal(events.includes("sleep 30"), false);
  });
});

test("linux shell re-acquires promptly when the GNOME session owner changes", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: ":1.10" }, async (h) => {
    await waitFor(
      async () => (await h.events()).includes("inhibit (':1.10',)"),
      5_000,
      "initial inhibit for :1.10",
    );
    await h.setOwner(":1.20");
    await waitFor(
      async () => {
        const events = await h.events();
        return events.includes("inhibit-exit (':1.10',)") && events.includes("inhibit (':1.20',)");
      },
      5_000,
      "re-acquisition for :1.20",
    );
    const events = await h.events();
    assert.equal(events.includes("sleep 30"), false, `unexpected retry sleep:\n${events.join("\n")}`);
  });
});

test("linux shell waits and re-acquires after the GNOME session owner disappears", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: ":1.10" }, async (h) => {
    await waitFor(
      async () => (await h.events()).includes("inhibit (':1.10',)"),
      5_000,
      "initial inhibit for :1.10",
    );
    await h.blockWait();
    await h.setOwner("");
    await waitFor(
      async () => {
        const events = await h.events();
        return events.includes("inhibit-exit (':1.10',)") && events.filter((e) => e === "wait").length >= 2;
      },
      5_000,
      "exit and second gdbus wait after owner disappearance",
    );
    await h.setOwner(":1.30");
    await h.releaseWait();
    await waitFor(
      async () => (await h.events()).includes("inhibit (':1.30',)"),
      5_000,
      "re-acquisition for :1.30",
    );
    const events = await h.events();
    assert.equal(events.includes("sleep 30"), false, `unexpected retry sleep:\n${events.join("\n")}`);
  });
});

test("linux shell paces retries when gnome-session-inhibit exits for the same owner", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: ":1.10", inhibitMode: "fail-fast" }, async (h) => {
    await waitFor(
      async () => {
        const events = await h.events();
        return events.filter((e) => e === "inhibit (':1.10',)").length >= 2 && events.includes("sleep 30");
      },
      5_000,
      "paced retries for same owner",
    );
  });
});

test("linux shell holds a fallback watcher while GetNameOwner is empty, then re-acquires once an owner appears", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: "" }, async (h) => {
    await waitFor(
      async () => {
        const events = await h.events();
        return events.includes("fallback") && events.filter((e) => e === "sleep 10").length >= 2;
      },
      5_000,
      "fallback watcher polling the empty owner",
    );
    const held = await h.events();
    assert.equal(held.includes("fallback-exit"), false, `fallback released early:\n${held.join("\n")}`);
    assert.equal(held.includes("sleep 30"), false, `unexpected retry sleep:\n${held.join("\n")}`);
    await h.setOwner(":1.40");
    await waitFor(
      async () => (await h.events()).includes("inhibit (':1.40',)"),
      5_000,
      "recovery to owner-watched inhibit once session manager appears",
    );
    const events = await h.events();
    const exitIndex = events.indexOf("fallback-exit");
    assert.notEqual(exitIndex, -1, `fallback never exited:\n${events.join("\n")}`);
    assert.ok(exitIndex < events.indexOf("inhibit (':1.40',)"), `owner-watched inhibit began before fallback exit:\n${events.join("\n")}`);
    assert.equal(events.includes("sleep 30"), false, `unexpected retry sleep:\n${events.join("\n")}`);
  });
});

test("linux shell paces fallback retries when gnome-session-inhibit fails fast with an empty owner", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: "", inhibitMode: "fail-fast" }, async (h) => {
    await waitFor(
      async () => {
        const events = await h.events();
        return events.filter((e) => e === "fallback").length >= 2 && events.includes("sleep 30");
      },
      5_000,
      "paced fallback retries",
    );
  });
});

test("linux shell fallback exits cleanly without retry sleep when the plugin pid dies", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: "" }, async (h) => {
    await waitFor(
      async () => {
        const events = await h.events();
        return events.includes("fallback") && events.includes("sleep 10");
      },
      5_000,
      "fallback watcher polling the empty owner",
    );
    assert.equal((await h.events()).includes("fallback-exit"), false);
    h.stopPlugin();
    const code = await h.waitForExit();
    assert.equal(code, 0);
    const events = await h.events();
    assert.equal(events.includes("sleep 30"), false, `unexpected retry sleep on exit:\n${events.join("\n")}`);
  });
});

test("linux shell exits cleanly without retry sleep when the plugin pid dies", POSIX_ONLY, async () => {
  await withLinuxHarness({ initialOwner: ":1.10" }, async (h) => {
    await waitFor(
      async () => (await h.events()).includes("inhibit (':1.10',)"),
      5_000,
      "initial inhibit for :1.10",
    );
    h.stopPlugin();
    const code = await h.waitForExit();
    assert.equal(code, 0);
    const events = await h.events();
    assert.equal(events.includes("sleep 30"), false, `unexpected retry sleep on exit:\n${events.join("\n")}`);
  });
});

test("linux ignores keepDisplayAwake because neither lock has a display scope", () => {
  const off = suppressionCommand("linux", { keepDisplayAwake: false, customCommand: "" }, 7);
  const on = suppressionCommand("linux", { keepDisplayAwake: true, customCommand: "" }, 7);
  assert.deepEqual(off, on);
});

test("win32 requests the system flag and clears it on exit", () => {
  const win = spec(suppressionCommand("win32", { keepDisplayAwake: false, customCommand: "" }, 99));
  assert.equal(win.command, "powershell.exe");
  assert.deepEqual(win.args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-Command"]);
  const script = win.args[3] ?? "";
  assert.match(script, /SetThreadExecutionState\(\[uint32\]2147483649\)/);
  assert.match(script, /Get-Process -Id 99/);
  assert.match(script, /SetThreadExecutionState\(\[uint32\]2147483648\)/);
});

test("win32 adds the display flag when asked", () => {
  const win = spec(suppressionCommand("win32", { keepDisplayAwake: true, customCommand: "" }, 99));
  assert.match(win.args[3] ?? "", /SetThreadExecutionState\(\[uint32\]2147483651\)/);
});

test("unsupported platforms report unsupported instead of throwing", () => {
  const resolved = suppressionCommand("freebsd", { keepDisplayAwake: false, customCommand: "" }, 1);
  assert.deepEqual(resolved, { status: "unsupported" });
});

test("a custom command substitutes {pid} with the watched process id", () => {
  const resolved = suppressionCommand(
    "darwin",
    { keepDisplayAwake: false, customCommand: "caffeinate -i -m -w {pid}" },
    4242,
  );
  assert.deepEqual(resolved, { status: "ok", spec: { command: "caffeinate", args: ["-i", "-m", "-w", "4242"] } });
});

test("a custom command ignores keepDisplayAwake because it replaces the built-in command entirely", () => {
  const off = suppressionCommand("darwin", { keepDisplayAwake: false, customCommand: "echo hi" }, 4242);
  const on = suppressionCommand("darwin", { keepDisplayAwake: true, customCommand: "echo hi" }, 4242);
  assert.deepEqual(off, on);
});

test("a blank custom command falls back to the platform's built-in command", () => {
  const resolved = suppressionCommand("darwin", { keepDisplayAwake: false, customCommand: "   " }, 4242);
  assert.deepEqual(resolved, { status: "ok", spec: { command: "caffeinate", args: ["-i", "-m", "-w", "4242"] } });
});

test("an untokenisable custom command reports why rather than falling back", () => {
  const resolved = suppressionCommand(
    "darwin",
    { keepDisplayAwake: false, customCommand: 'caffeinate --why="never closed' },
    4242,
  );
  assert.deepEqual(resolved, { status: "invalid", error: 'Unbalanced " quote' });
});

test("a custom command makes an unsupported platform work", () => {
  const resolved = suppressionCommand("freebsd", { keepDisplayAwake: false, customCommand: "echo hi" }, 1);
  assert.deepEqual(resolved, { status: "ok", spec: { command: "echo", args: ["hi"] } });
});

// The platform is beside the point when the command the user typed cannot run: telling them the
// host is unsupported would hide the typo that is actually stopping the hold.
test("an invalid custom command reports invalid rather than unsupported on an unsupported platform", () => {
  const resolved = suppressionCommand("freebsd", { keepDisplayAwake: false, customCommand: '""' }, 1);
  assert.deepEqual(resolved, { status: "invalid", error: "Command must start with a program name" });
});

test("an empty argument is fine as long as the program name is not the empty one", () => {
  const custom = 'runner --label="" ""';
  const resolved = suppressionCommand("darwin", { keepDisplayAwake: false, customCommand: custom }, 4242);
  assert.deepEqual(resolved, { status: "ok", spec: { command: "runner", args: ["--label=", ""] } });
});
