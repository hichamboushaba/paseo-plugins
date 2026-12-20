import assert from "node:assert/strict";
import test from "node:test";
import { createGitRemoteLookup } from "./git-remote.js";

function lookupWith(outcomes: Array<{ exitCode: number; stdout: string; stderr: string } | Error>) {
  const calls: string[][] = [];
  let now = 0;
  const lookup = createGitRemoteLookup({
    env: {},
    now: () => now,
    runCommand: async (_file, args) => {
      calls.push([...args]);
      const next = outcomes.shift();
      if (next === undefined) throw new Error("no outcome left");
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { lookup, calls, advance: (ms: number) => (now += ms) };
}

test("a repository with an origin remote reports its URL", async () => {
  const { lookup } = lookupWith([{ exitCode: 0, stdout: "git@github.com:acme/api.git\n", stderr: "" }]);
  assert.deepEqual(await lookup("/repos/api"), { kind: "ok", url: "git@github.com:acme/api.git" });
});

test("a folder that is not a repository, or has no origin, reports none rather than an error", async () => {
  const notRepo = lookupWith([{ exitCode: 128, stdout: "", stderr: "fatal: not a git repository\n" }]);
  assert.deepEqual(await notRepo.lookup("/tmp/plain"), { kind: "none" });
  const noOrigin = lookupWith([{ exitCode: 2, stdout: "", stderr: "error: No such remote 'origin'\n" }]);
  assert.deepEqual(await noOrigin.lookup("/repos/local"), { kind: "none" });
});

test("a spawn failure or timeout reports an error, and the failure is not cached", async () => {
  const failing = lookupWith([new Error("spawn git ENOENT"), { exitCode: 0, stdout: "https://x/y.git\n", stderr: "" }]);
  assert.deepEqual(await failing.lookup("/repos/api"), { kind: "error", message: "spawn git ENOENT" });
  assert.deepEqual(await failing.lookup("/repos/api"), { kind: "ok", url: "https://x/y.git" });
});

test("a successful lookup is cached for a minute and then read again", async () => {
  const { lookup, calls, advance } = lookupWith([
    { exitCode: 0, stdout: "https://x/a.git\n", stderr: "" },
    { exitCode: 0, stdout: "https://x/b.git\n", stderr: "" },
  ]);
  assert.equal((await lookup("/repos/api")).kind === "ok" && (await lookup("/repos/api")).kind === "ok", true);
  assert.equal(calls.length, 1);
  advance(60_001);
  assert.deepEqual(await lookup("/repos/api"), { kind: "ok", url: "https://x/b.git" });
  assert.equal(calls.length, 2);
});
