import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import type { PaseoApi } from "@getpaseo/client";
import type { AgentPermissionRequest } from "@getpaseo/plugin";
import type { AgentToolContext } from "@getpaseo/plugin/server";
import { decidePermission, modeOptionsPatch, needsModeSync, pickLaunch } from "./agent-config.js";
import {
  countTurnsBehind,
  createSearchTool,
  readContext,
  readUpdates,
} from "./context.js";
import { openStore, type StoredThread } from "./store.js";

type TimelineHandle = ReturnType<PaseoApi["agents"]["ref"]>["timeline"];
type TimelinePage = Awaited<ReturnType<TimelineHandle["refetch"]>>;
type TimelineEntry = TimelinePage["entries"][number];
type PromptsResult = Awaited<ReturnType<TimelineHandle["listPrompts"]>>;
type SearchResult = Awaited<ReturnType<TimelineHandle["search"]>>;
type ForkResult = Awaited<ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["buildForkContext"]>>;

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "changes-plus-slice4-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

function makeThread(overrides: Partial<StoredThread> = {}): StoredThread {
  const id = overrides.id ?? "thread-1";
  return {
    id,
    workspaceId: "ws-1",
    agentId: `agent-${id}`,
    provider: "claude",
    model: "sonnet",
    thinking: null,
    title: `Thread ${id}`,
    status: "open",
    mode: "ask",
    anchor: {
      scope: { kind: "uncommitted" },
      path: "src/app.ts",
      side: "new",
      startLine: 1,
      endLine: 2,
      lines: ["const a = 1;", "const b = 2;"],
      contextBefore: [],
      contextAfter: [],
      originalHunk: { oldStart: 1, oldCount: 0, newStart: 1, newCount: 2, lines: [] },
    },
    mainAgentId: "main-1",
    createdAt: "2026-12-31T00:00:00.000Z",
    askEnforced: true,
    sync: null,
    refreshQueued: false,
    ...overrides,
  };
}

function makeEntry(seq: number, item: TimelineEntry["item"]): TimelineEntry {
  return {
    provider: "claude",
    item,
    timestamp: "2026-12-31T00:00:00.000Z",
    seqStart: seq,
    seqEnd: seq,
    sourceSeqRanges: [{ startSeq: seq, endSeq: seq }],
    collapsed: [],
  };
}

function makePage(overrides: Partial<TimelinePage> = {}): TimelinePage {
  return {
    requestId: "req-1",
    agentId: "main-1",
    agent: null,
    direction: "tail",
    projection: "projected",
    epoch: "epoch-1",
    reset: false,
    staleCursor: false,
    gap: false,
    window: { minSeq: 1, maxSeq: 1, nextSeq: 2 },
    startCursor: { epoch: "epoch-1", seq: 1 },
    endCursor: { epoch: "epoch-1", seq: 1 },
    hasOlder: false,
    hasNewer: false,
    entries: [],
    error: null,
    ...overrides,
  };
}

interface FakeAgentHandlers {
  refetch?: (options?: Parameters<TimelineHandle["refetch"]>[0]) => Promise<TimelinePage>;
  listPrompts?: () => Promise<PromptsResult>;
  search?: (
    query: string,
    options?: Parameters<TimelineHandle["search"]>[1],
  ) => Promise<SearchResult>;
  buildForkContext?: () => Promise<ForkResult>;
}

function makeFakePaseo(handlers: FakeAgentHandlers): PaseoApi {
  const agentHandle = {
    timeline: {
      refetch: handlers.refetch ?? (async () => makePage()),
      listPrompts:
        handlers.listPrompts ?? (async () => ({ epoch: "epoch-1", prompts: [] })),
      search:
        handlers.search ??
        (async () => ({ epoch: "epoch-1", locations: [], nextCursor: null })),
    },
    buildForkContext:
      handlers.buildForkContext ??
      (async () => ({
        attachment: null,
        itemCount: 0,
        boundaryMessageId: null,
        boundaryCursor: null,
      })),
  };

  return {
    agents: {
      ref: () => agentHandle,
    },
  } as unknown as PaseoApi;
}

function makePermissionRequest(
  overrides: Partial<AgentPermissionRequest> = {},
): AgentPermissionRequest {
  return {
    id: "perm-1",
    provider: "claude",
    name: "CustomTool",
    kind: "tool",
    ...overrides,
  };
}

describe("store", () => {
  it("serializes concurrent put calls and supports list/get/byAgent/remove with undo cleanup", async () => {
    const dataDir = await makeTempDir();
    const store = await openStore(dataDir);

    const t1 = makeThread({ id: "t1", workspaceId: "ws-1", agentId: "a1" });
    const t2 = makeThread({ id: "t2", workspaceId: "ws-1", agentId: "a2" });
    const t3 = makeThread({ id: "t3", workspaceId: "ws-2", agentId: "a3" });

    await Promise.all([store.put(t1), store.put(t2), store.put(t3)]);

    assert.equal(store.list("ws-1").length, 2);
    assert.equal(store.list("ws-2").length, 1);
    assert.equal(store.get("t2")?.agentId, "a2");
    assert.equal(store.byAgent("a1")?.id, "t1");

    await store.put({ ...t1, agentId: "a1-renamed" });
    assert.equal(store.byAgent("a1"), undefined);
    assert.equal(store.byAgent("a1-renamed")?.id, "t1");

    await store.writeUndo("t1", { files: ["src/app.ts"] });
    assert.deepEqual(await store.readUndo<{ files: string[] }>("t1"), {
      files: ["src/app.ts"],
    });
    assert.equal(await store.readUndo("missing"), null);

    await store.remove("t1");
    await store.remove("t2");
    assert.equal(store.get("t1"), undefined);
    assert.equal(store.byAgent("a1-renamed"), undefined);
    assert.equal(await store.readUndo("t1"), null);

    const persisted = JSON.parse(await readFile(join(dataDir, "threads.json"), "utf8")) as StoredThread[];
    assert.deepEqual(
      persisted.map((t) => t.id),
      ["t3"],
    );

    await assert.rejects(() => store.readUndo("../escape"), /Invalid thread ID/);
    await assert.rejects(() => store.writeUndo("a/b", {}), /Invalid thread ID/);
  });

  it("recovers from corrupt threads.json by renaming it aside", async () => {
    const dataDir = await makeTempDir();
    await writeFile(join(dataDir, "threads.json"), "{not valid json", "utf8");

    const originalError = console.error;
    const errors: unknown[][] = [];
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
    try {
      const store = await openStore(dataDir);
      assert.deepEqual(store.list("ws-1"), []);
    } finally {
      console.error = originalError;
    }

    const files = await readdir(dataDir);
    assert.ok(files.some((name) => name.startsWith("threads.corrupt-") && name.endsWith(".json")));
    assert.equal(errors.length, 1);
  });
});

describe("agent-config", () => {
  it("picks launch settings for claude, profiles extending claude, codex, and other providers", () => {
    assert.deepEqual(pickLaunch({ provider: "claude" }), {
      config: {
        modeId: "default",
        options: { settings: { permissions: { ask: ["Edit", "Write", "NotebookEdit", "Bash"] } } },
      },
      askEnforced: true,
    });

    assert.equal(
      pickLaunch({ provider: "claude-custom", extends: "claude" }).askEnforced,
      true,
    );
    assert.equal(
      pickLaunch({ provider: "claude-custom", extends: "claude" }).config.modeId,
      "default",
    );

    assert.deepEqual(pickLaunch({ provider: "codex" }), {
      config: {
        modeId: "auto",
        options: { sandbox_mode: "read-only", approval_policy: "on-request" },
      },
      askEnforced: true,
    });

    assert.deepEqual(
      pickLaunch({
        provider: "other",
        defaultModeId: "normal",
        modes: [
          { id: "normal", isUnattended: false },
          { id: "yolo", isUnattended: true },
        ],
      }),
      { config: { modeId: "normal" }, askEnforced: false },
    );

    assert.deepEqual(
      pickLaunch({
        provider: "other",
        defaultModeId: "yolo",
        modes: [
          { id: "yolo", isUnattended: true },
          { id: "review", isUnattended: false },
        ],
      }),
      { config: { modeId: "review" }, askEnforced: false },
    );

    assert.deepEqual(
      pickLaunch({
        provider: "other",
        defaultModeId: "yolo",
        modes: [{ id: "yolo", isUnattended: true }],
      }),
      { config: {}, askEnforced: false },
    );
  });

  it("picks Auto mode in Edit mode when supported and falls back to Accept Edits", () => {
    assert.deepEqual(
      pickLaunch(
        {
          provider: "claude",
          modes: [
            { id: "default", label: "Always Ask" },
            { id: "acceptEdits", label: "Accept File Edits" },
            { id: "auto", label: "Auto mode" },
            { id: "bypassPermissions", label: "Bypass", isUnattended: true },
          ],
        },
        "edit",
      ),
      { config: { modeId: "auto" }, fallbackModeId: "acceptEdits", askEnforced: true },
    );

    assert.deepEqual(
      pickLaunch(
        {
          provider: "claude",
          modes: [
            { id: "default", label: "Always Ask" },
            { id: "acceptEdits", label: "Accept File Edits" },
          ],
        },
        "edit",
      ),
      { config: { modeId: "acceptEdits" }, askEnforced: true },
    );

    assert.deepEqual(
      pickLaunch(
        {
          provider: "codex",
          modes: [
            { id: "auto", label: "Default Permissions" },
            { id: "auto-review", label: "Auto-review" },
            { id: "full-access", label: "Full Access", isUnattended: true },
          ],
        },
        "edit",
      ),
      { config: { modeId: "auto-review" }, fallbackModeId: "auto", askEnforced: true },
    );

    assert.deepEqual(
      pickLaunch(
        {
          provider: "antigravity",
          defaultModeId: "full-access",
          modes: [
            { id: "default", label: "Default" },
            { id: "accept-edits", label: "Accept edits" },
            { id: "auto", label: "Auto", isUnattended: false },
            { id: "full-access", label: "Full access", isUnattended: true },
          ],
        },
        "edit",
      ),
      { config: { modeId: "auto" }, fallbackModeId: "accept-edits", askEnforced: false },
    );

    assert.deepEqual(
      pickLaunch(
        {
          provider: "custom",
          modes: [
            { id: "default", label: "Ask" },
            { id: "accept-edits", label: "Accept edits" },
          ],
        },
        "edit",
      ),
      { config: { modeId: "accept-edits" }, askEnforced: false },
    );

    assert.deepEqual(
      pickLaunch(
        {
          provider: "opencode",
          defaultModeId: "default",
          modes: [
            { id: "default", label: "Build" },
            { id: "plan", label: "Plan" },
          ],
        },
        "edit",
      ),
      { config: { modeId: "default" }, askEnforced: false },
    );

    assert.deepEqual(modeOptionsPatch({ provider: "claude" }, "edit"), { settings: null });
    assert.deepEqual(modeOptionsPatch({ provider: "codex" }, "edit"), {
      sandbox_mode: null,
      approval_policy: null,
    });
    assert.equal(
      needsModeSync(
        { currentModeId: "default", options: { settings: { permissions: { ask: ["Edit"] } } } },
        { provider: "claude" },
        "edit",
      ),
      true,
    );
    assert.equal(
      needsModeSync(
        { currentModeId: "acceptEdits", options: {} },
        { provider: "claude" },
        "edit",
      ),
      false,
    );
  });

  it("enforces decidePermission priority rules", () => {
    const root = "/repo";
    const cwd = "/repo/pkg";

    assert.equal(
      decidePermission(makePermissionRequest({ kind: "question" }), {
        mode: "ask",
        blocked: "blocked",
        root,
        cwd,
      }),
      undefined,
    );

    for (const kind of ["plan", "mode"] as const) {
      const decision = decidePermission(makePermissionRequest({ kind }), {
        mode: "edit",
        blocked: null,
        root,
        cwd,
      });
      assert.equal(decision?.type, "deny");
      assert.ok((decision?.message.length ?? 0) <= 350);
    }

    assert.deepEqual(
      decidePermission(
        makePermissionRequest({
          mcp: { server: "paseo", tool: "search_main_chat" },
        }),
        { mode: "ask", blocked: null, root, cwd },
      ),
      { type: "allow" },
    );

    assert.deepEqual(
      decidePermission(
        makePermissionRequest({ detail: { type: "read", filePath: "src/index.ts" } }),
        { mode: "ask", blocked: null, root, cwd },
      ),
      { type: "allow" },
    );

    assert.equal(
      decidePermission(
        makePermissionRequest({ detail: { type: "read", filePath: "../../etc/passwd" } }),
        { mode: "ask", blocked: null, root, cwd },
      ),
      undefined,
    );

    const askUnknown = decidePermission(
      makePermissionRequest({ name: "MysteryTool", detail: { type: "unknown", input: {}, output: {} } }),
      { mode: "ask", blocked: null, root, cwd },
    );
    assert.equal(askUnknown?.type, "deny");
    assert.ok((askUnknown?.message.length ?? 0) <= 350);

    const longReason = "x".repeat(500);
    const editBlocked = decidePermission(
      makePermissionRequest({ detail: { type: "edit", filePath: "src/a.ts" } }),
      { mode: "edit", blocked: longReason, root, cwd },
    );
    assert.deepEqual(editBlocked, { type: "deny", message: "x".repeat(350) });

    assert.deepEqual(
      decidePermission(
        makePermissionRequest({ detail: { type: "edit", filePath: "src/a.ts" } }),
        { mode: "edit", blocked: null, root, cwd },
      ),
      { type: "allow" },
    );

    assert.equal(
      decidePermission(
        makePermissionRequest({ detail: { type: "write", filePath: "../.git/config" } }),
        { mode: "edit", blocked: null, root, cwd },
      ),
      undefined,
    );

    assert.equal(
      decidePermission(
        makePermissionRequest({
          name: "CodexFileChange",
          detail: { type: "edit", filePath: "src/a.ts" },
        }),
        { mode: "edit", blocked: null, root, cwd },
      ),
      undefined,
    );

    assert.equal(
      decidePermission(
        makePermissionRequest({ detail: { type: "shell", command: "npm test" } }),
        { mode: "edit", blocked: null, root, cwd },
      ),
      undefined,
    );
  });

  it("allows in-root search tools and strict read-only git/rg shell commands in Ask mode", () => {
    const root = "/repo";
    const cwd = "/repo/pkg";
    const ask = { mode: "ask" as const, blocked: null, root, cwd };

    for (const toolName of ["grep", "glob", "search"] as const) {
      assert.deepEqual(
        decidePermission(
          makePermissionRequest({
            detail: { type: "search", query: "QrLoginPayloadParser", toolName },
            input: { path: "src" },
          }),
          ask,
        ),
        { type: "allow" },
      );
    }

    assert.equal(
      decidePermission(
        makePermissionRequest({
          detail: { type: "search", query: "secret", toolName: "grep" },
          input: { path: "../../etc" },
        }),
        ask,
      )?.type,
      "deny",
    );

    assert.equal(
      decidePermission(
        makePermissionRequest({
          detail: { type: "search", query: "paseo docs", toolName: "web_search" },
        }),
        ask,
      )?.type,
      "deny",
    );

    const allowedCommands = [
      "git status",
      "git status -s",
      "git diff",
      "git diff --stat",
      "git --no-pager diff HEAD~1 -- src/app.ts",
      "git show abc1234",
      "git log -5",
      "git log --oneline",
      "git log -n 5 --oneline",
      "git blame src/app.ts",
      "git blame -L 10,20 src/app.ts",
      "git -C . diff",
      "git branch --show-current",
      "git ls-files -o",
      "git grep -n foo",
      "git grep -o foo",
      'git grep -o "foo" src',
      'rg "foo|bar" src',
      "rg --files",
      "rg -n -e 'QrLoginPayloadParser' src",
      'rg -n -C 2 -g "*.ts" foo src',
      "grep -rn foo src",
      'find src -name "*.ts"',
      'find src -maxdepth 3 -type f -name "*.ts"',
      "ls -la src",
      "cat src/app.ts",
      "head -n 20 src/app.ts",
      "tail -n 20 src/app.ts",
      "tail -n20 src/app.ts",
      "wc -l src/app.ts",
      "fd PayloadParser src",
      "fd -H -e ts PayloadParser src",
    ];
    for (const command of allowedCommands) {
      assert.deepEqual(
        decidePermission(makePermissionRequest({ detail: { type: "shell", command } }), ask),
        { type: "allow" },
        `expected allow for: ${command}`,
      );
    }

    const deniedCommands = [
      "git -c core.pager=evil diff",
      "git diff --output=out.txt",
      "git diff --outpu=x",
      "git diff -o out.txt",
      "git diff -oout.txt",
      "git diff --no-index /etc/hosts src/app.ts",
      "git diff --ext-diff",
      "git diff --ext-dif",
      "git diff HEAD -- src/../../../etc/passwd",
      "git grep -Orm foo",
      "git grep --open-files-in-pager=rm foo",
      "git grep -O foo",
      "git grep -nOrm foo",
      "git grep -f ../../etc/passwd src",
      "git cat-file --textconv HEAD:src/app.ts",
      "git cat-file --filters HEAD:src/app.ts",
      "git blame --contents ../../etc/passwd src/app.ts",
      "git ls-files -X ../../etc/passwd",
      "git commit -m test",
      "git checkout .",
      "git branch new-branch",
      "git -C ../../etc status",
      "git diff && rm -rf .",
      "git diff | head",
      "git diff > out.txt",
      "rg $(whoami)",
      "rg `id`",
      'rg "foo" ../../etc',
      "rg --pre=evil foo",
      "rg --hostname-bin=evil foo",
      "rg -nf ../../etc/passwd foo",
      "grep -f ../../etc/passwd src/app.ts",
      "find . -delete",
      "find . -exec rm {} +",
      "find src -fprint out.txt",
      "fd -x rm",
      "fd -Hx rm",
      "fd -H --exec-batch=rm",
      "tail -f app.log",
      "tail -fn 5 app.log",
      "tail --follow=name app.log",
      "cat ~/secret",
      "cat ../../etc/passwd",
      "npm test",
      "git diff\nrm -rf .",
    ];
    for (const command of deniedCommands) {
      const decision = decidePermission(
        makePermissionRequest({ detail: { type: "shell", command } }),
        ask,
      );
      assert.equal(decision?.type, "deny", `expected deny for: ${command}`);
      assert.ok((decision?.message.length ?? 0) <= 350);
    }

    assert.equal(
      decidePermission(
        makePermissionRequest({ detail: { type: "shell", command: "git diff", cwd: "/etc" } }),
        ask,
      )?.type,
      "deny",
    );
  });
});

describe("context", () => {
  it("returns null attachment and sync for an empty chat", async () => {
    const paseo = makeFakePaseo({
      refetch: async () => makePage({ endCursor: null, startCursor: null }),
    });
    assert.deepEqual(await readContext(paseo, "main-1"), {
      attachment: null,
      sync: null,
    });
  });

  it("uses buildForkContext when history fits within 40,000 chars", async () => {
    const paseo = makeFakePaseo({
      refetch: async () => makePage({ endCursor: { epoch: "ep-1", seq: 12 } }),
      listPrompts: async () => ({
        epoch: "ep-1",
        prompts: [
          { seq: 1, timestamp: "t1", preview: "First" },
          { seq: 5, timestamp: "t2", preview: "Second" },
        ],
      }),
      buildForkContext: async () => ({
        attachment: {
          type: "text",
          mimeType: "text/plain",
          contextKind: "chat_history",
          title: "Forked history",
          text: "Short conversation history",
        },
        itemCount: 4,
        boundaryMessageId: null,
        boundaryCursor: null,
      }),
    });

    const result = await readContext(paseo, "main-1");
    assert.deepEqual(result.sync, { epoch: "ep-1", seq: 12, turns: 2 });
    assert.deepEqual(result.attachment, {
      type: "text",
      mimeType: "text/plain",
      contextKind: "chat_history",
      title: "Forked history",
      text: "Short conversation history",
    });
  });

  it("builds a compact brief <= 16,000 chars ending with search_main_chat when fork context exceeds 40,000 chars", async () => {
    const prompts = Array.from({ length: 25 }, (_, i) => ({
      seq: i + 1,
      timestamp: `t${i}`,
      preview: `Prompt ${i + 1}`,
    }));
    const entries: TimelineEntry[] = [
      makeEntry(100, { type: "user_message", text: "A".repeat(12_000) }),
      makeEntry(101, {
        type: "tool_call",
        callId: "c1",
        name: "Bash",
        status: "completed",
        error: null,
        detail: { type: "shell", command: "npm test\n--watch" },
      }),
      makeEntry(102, { type: "assistant_message", text: "Latest answer" }),
    ];

    const paseo = makeFakePaseo({
      refetch: async (options) => {
        if (options?.limit === 1) {
          return makePage({ endCursor: { epoch: "ep-1", seq: 102 } });
        }
        return makePage({ endCursor: { epoch: "ep-1", seq: 102 }, entries });
      },
      listPrompts: async () => ({ epoch: "ep-1", prompts }),
      buildForkContext: async () => ({
        attachment: {
          type: "text",
          mimeType: "text/plain",
          text: "X".repeat(40_001),
        },
        itemCount: 100,
        boundaryMessageId: null,
        boundaryCursor: null,
      }),
    });

    const result = await readContext(paseo, "main-1");
    assert.ok(result.attachment);
    assert.ok(result.attachment.text.length <= 16_000);
    assert.ok(result.attachment.text.endsWith("Use search_main_chat to look up earlier messages."));
    assert.ok(result.attachment.text.includes("Prompt 1"));
    assert.ok(result.attachment.text.includes("Prompt 25"));
    assert.ok(!result.attachment.text.includes("Prompt 6\n"));
    assert.ok(result.attachment.text.includes("[tool shell] npm test --watch"));
    assert.ok(result.attachment.text.includes("Latest answer"));
    assert.deepEqual(result.sync, { epoch: "ep-1", seq: 102, turns: 25 });
  });

  it("reads incremental updates and falls back to tail on epoch change or stale cursor", async () => {
    const normalPaseo = makeFakePaseo({
      refetch: async () =>
        makePage({
          epoch: "ep-1",
          endCursor: { epoch: "ep-1", seq: 20 },
          entries: [
            makeEntry(15, { type: "user_message", text: "Follow up" }),
            makeEntry(16, { type: "assistant_message", text: "Done" }),
          ],
        }),
      listPrompts: async () => ({
        epoch: "ep-1",
        prompts: [{ seq: 15, timestamp: "t1", preview: "Follow up" }],
      }),
    });

    const normal = await readUpdates(normalPaseo, "main-1", {
      epoch: "ep-1",
      seq: 10,
      turns: 0,
    });
    assert.deepEqual(normal.sync, { epoch: "ep-1", seq: 20, turns: 1 });
    assert.ok(normal.attachment?.text.includes("Follow up"));
    assert.ok(normal.attachment?.text.includes("Done"));

    const calls: Array<Parameters<TimelineHandle["refetch"]>[0]> = [];
    const stalePaseo = makeFakePaseo({
      refetch: async (options) => {
        calls.push(options);
        if (options?.direction === "after") {
          return makePage({
            epoch: "ep-2",
            staleCursor: true,
            endCursor: { epoch: "ep-2", seq: 50 },
          });
        }
        return makePage({
          epoch: "ep-2",
          endCursor: { epoch: "ep-2", seq: 50 },
          entries: [makeEntry(50, { type: "assistant_message", text: "Fresh tail" })],
        });
      },
      listPrompts: async () => ({
        epoch: "ep-2",
        prompts: [{ seq: 49, timestamp: "t2", preview: "New epoch" }],
      }),
    });

    const recovered = await readUpdates(stalePaseo, "main-1", {
      epoch: "ep-1",
      seq: 10,
      turns: 1,
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1], { direction: "tail", limit: 40, wholeTurns: true });
    assert.deepEqual(recovered.sync, { epoch: "ep-2", seq: 50, turns: 1 });
    assert.ok(recovered.attachment?.text.includes("Fresh tail"));
  });

  it("counts turns behind accurately across matching epoch, epoch change, and errors", async () => {
    const sameEpoch = makeFakePaseo({
      listPrompts: async () => ({
        epoch: "ep-1",
        prompts: [
          { seq: 5, timestamp: "t1", preview: "Old" },
          { seq: 11, timestamp: "t2", preview: "New 1" },
          { seq: 14, timestamp: "t3", preview: "New 2" },
        ],
      }),
    });
    assert.equal(
      await countTurnsBehind(sameEpoch, "main-1", { epoch: "ep-1", seq: 10, turns: 1 }),
      2,
    );

    const newEpoch = makeFakePaseo({
      listPrompts: async () => ({
        epoch: "ep-2",
        prompts: [{ seq: 1, timestamp: "t1", preview: "Reset" }],
      }),
    });
    assert.equal(
      await countTurnsBehind(newEpoch, "main-1", { epoch: "ep-1", seq: 10, turns: 1 }),
      1,
    );

    const failing = makeFakePaseo({
      listPrompts: async () => {
        throw new Error("boom");
      },
    });
    assert.equal(
      await countTurnsBehind(failing, "main-1", { epoch: "ep-1", seq: 10, turns: 1 }),
      0,
    );
  });

  it("searches main chat with hits, truncation, nextCursor, and no hits", async () => {
    const tool = createSearchTool((agentId) => (agentId === "thread-agent" ? "main-1" : null));

    const makeCtx = (agentId: string, paseo: PaseoApi): AgentToolContext =>
      ({
        agent: { id: agentId },
        paseo,
        notifications: {},
        signal: new AbortController().signal,
      }) as unknown as AgentToolContext;

    const unlinked = await tool.execute({ query: "foo" }, makeCtx("other-agent", makeFakePaseo({})));
    assert.ok(unlinked.text?.includes("No main chat is linked"));

    const empty = await tool.execute(
      { query: "missing" },
      makeCtx(
        "thread-agent",
        makeFakePaseo({
          search: async () => ({ epoch: "ep-1", locations: [], nextCursor: null }),
        }),
      ),
    );
    assert.ok(empty.text?.includes("No matches"));

    const receivedCursors: Array<number | undefined> = [];
    const fetchedHits: number[] = [];
    const withHits = await tool.execute(
      { query: "needle", cursor: 0 },
      makeCtx(
        "thread-agent",
        makeFakePaseo({
          search: async (_query, options) => {
            receivedCursors.push(options?.cursor);
            return {
              epoch: "ep-1",
              locations: [1, 2, 3, 4, 5, 6].map((n) => ({ seq: n * 10, role: "assistant" as const })),
              nextCursor: 42,
            };
          },
          refetch: async (options) => {
            const seq = options?.cursor?.seq ?? 0;
            fetchedHits.push(seq);
            return makePage({
              epoch: "ep-1",
              entries: [
                makeEntry(seq + 1, {
                  type: "assistant_message",
                  text: "Z".repeat(2_000),
                }),
              ],
            });
          },
        }),
      ),
    );

    assert.deepEqual(receivedCursors, [0]);
    assert.equal(fetchedHits.length, 5);
    assert.ok(withHits.text?.includes("cursor: 42"));
    assert.ok(withHits.text?.includes(`Assistant: ${"Z".repeat(1_186)}...`));
    assert.ok(!withHits.text?.includes("Z".repeat(1_187)));
  });
});
