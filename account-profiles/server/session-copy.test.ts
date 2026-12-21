import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ResolvedProfilePaths } from "../shared/types.js";
import { copyProviderSession } from "./session-copy.js";

async function tempPaths(): Promise<{ source: ResolvedProfilePaths; target: ResolvedProfilePaths; root: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "ap-session-copy-"));
  const make = (name: string): ResolvedProfilePaths => ({
    claudeDir: path.join(root, name, "claude"),
    codexDir: path.join(root, name, "codex"),
    agyHomeDir: path.join(root, name, "antigravity-home"),
    agyGeminiDir: path.join(root, name, "antigravity-home", ".gemini"),
    agyDataDir: path.join(root, name, "antigravity-home", ".gemini", "antigravity-cli"),
  });
  return { source: make("source"), target: make("target"), root };
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

test("codex copy moves the matching rollout to the same relative path and keeps the source", async () => {
  const { source, target } = await tempPaths();
  const rel = path.join("sessions", "2026", "12", "20", "rollout-2026-12-20T10-00-00-thread-1.jsonl");
  await mkdir(path.join(source.codexDir, path.dirname(rel)), { recursive: true });
  await writeFile(path.join(source.codexDir, rel), "rollout-body");
  // A different thread's rollout must not be copied.
  await writeFile(path.join(source.codexDir, "sessions", "2026", "12", "20", "rollout-2026-12-20T11-00-00-other.jsonl"), "other");

  const result = await copyProviderSession({
    provider: "codex",
    sourcePaths: source,
    targetPaths: target,
    cwd: "/repos/app",
    sessionId: "thread-1",
  });

  assert.equal(result.found, true);
  assert.equal(await readFile(path.join(target.codexDir, rel), "utf8"), "rollout-body");
  assert.equal(await exists(path.join(source.codexDir, rel)), true);
  assert.equal(
    await exists(path.join(target.codexDir, "sessions", "2026", "12", "20", "rollout-2026-12-20T11-00-00-other.jsonl")),
    false,
  );
});

test("codex copy reports not found when no rollout matches", async () => {
  const { source, target } = await tempPaths();
  const result = await copyProviderSession({
    provider: "codex",
    sourcePaths: source,
    targetPaths: target,
    cwd: "/repos/app",
    sessionId: "missing",
  });
  assert.equal(result.found, false);
});

test("antigravity copy carries the conversation database and WAL (not the rebuildable -shm)", async () => {
  const { source, target } = await tempPaths();
  const dir = path.join(source.agyDataDir, "conversations");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "conv-1.db"), "db-body");
  await writeFile(path.join(dir, "conv-1.db-wal"), "wal-body");
  await writeFile(path.join(dir, "conv-1.db-shm"), "shm-body");

  const result = await copyProviderSession({
    provider: "antigravity",
    sourcePaths: source,
    targetPaths: target,
    cwd: "/repos/app",
    sessionId: "conv-1",
  });

  assert.equal(result.found, true);
  const targetDir = path.join(target.agyDataDir, "conversations");
  assert.equal(await readFile(path.join(targetDir, "conv-1.db"), "utf8"), "db-body");
  // The WAL may legitimately be empty after the best-effort checkpoint folds it into the database.
  assert.equal(await exists(path.join(targetDir, "conv-1.db-wal")), true);
  assert.equal(await exists(path.join(targetDir, "conv-1.db-shm")), false);
});

test("antigravity copy never leaves a stale target WAL beside the new database", async () => {
  const { source, target } = await tempPaths();
  const sourceDir = path.join(source.agyDataDir, "conversations");
  const targetDir = path.join(target.agyDataDir, "conversations");
  await mkdir(sourceDir, { recursive: true });
  await mkdir(targetDir, { recursive: true });
  await writeFile(path.join(sourceDir, "conv-1.db"), "fresh-db");
  await writeFile(path.join(targetDir, "conv-1.db"), "stale-db");
  await writeFile(path.join(targetDir, "conv-1.db-wal"), "stale-wal");

  const result = await copyProviderSession({
    provider: "antigravity",
    sourcePaths: source,
    targetPaths: target,
    cwd: "/repos/app",
    sessionId: "conv-1",
  });

  assert.equal(result.found, true);
  assert.equal(await readFile(path.join(targetDir, "conv-1.db"), "utf8"), "fresh-db");
  const wal = await exists(path.join(targetDir, "conv-1.db-wal"))
    ? await readFile(path.join(targetDir, "conv-1.db-wal"), "utf8")
    : null;
  assert.notEqual(wal, "stale-wal");
});

test("antigravity copy unwraps plugin-wrapped session ids to the conversation file", async () => {
  const { source, target } = await tempPaths();
  const dir = path.join(source.agyDataDir, "conversations");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "conv-9.db"), "wrapped-db");

  const wrapped = `plugin:${JSON.stringify({ version: 1, data: { sessionId: "conv-9" } })}`;
  const result = await copyProviderSession({
    provider: "antigravity",
    sourcePaths: source,
    targetPaths: target,
    cwd: "/repos/app",
    sessionId: wrapped,
  });

  assert.equal(result.found, true);
  assert.equal(
    await readFile(path.join(target.agyDataDir, "conversations", "conv-9.db"), "utf8").catch(() => ""),
    "wrapped-db",
  );
});

test("antigravity copy reports not found without a conversation database", async () => {
  const { source, target } = await tempPaths();
  const result = await copyProviderSession({
    provider: "antigravity",
    sourcePaths: source,
    targetPaths: target,
    cwd: "/repos/app",
    sessionId: "missing",
  });
  assert.equal(result.found, false);
});

test("copy rejects unsafe session ids", async () => {
  const { source, target } = await tempPaths();
  await assert.rejects(
    copyProviderSession({
      provider: "codex",
      sourcePaths: source,
      targetPaths: target,
      cwd: "/repos/app",
      sessionId: "../escape",
    }),
    /Invalid session id/u,
  );
});
