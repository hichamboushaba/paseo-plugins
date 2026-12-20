import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { claudeProjectDir, copyClaudeSession, encodeClaudeProjectDir } from "./claude-session.js";

function tempRoot(t: TestContext): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ap-claude-session-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function paseoReferenceEncode(input: string): string {
  const replaced = input.replace(/[^a-zA-Z0-9]/g, "-");
  if (replaced.length <= 200) return replaced;
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash + input.charCodeAt(i)) | 0;
  }
  return `${replaced.slice(0, 200)}-${Math.abs(hash).toString(36)}`;
}

test("encodeClaudeProjectDir matches Paseo's encoding including long paths", () => {
  const paths = [
    "/Users/alice/DevProjects/my-app",
    "/tmp/repo.with_special chars@1",
    `/Users/alice/${"very-long-segment/".repeat(15)}project`,
  ];
  for (const p of paths) {
    assert.equal(encodeClaudeProjectDir(p), paseoReferenceEncode(p));
  }
  assert.ok(encodeClaudeProjectDir(paths[2]!).length > 200);
});

test("copyClaudeSession copies transcript and companions with private modes and skips secrets", async (t) => {
  const root = tempRoot(t);
  const src = path.join(root, "src-claude");
  const dst = path.join(root, "dst-claude");
  const cwd = path.join(root, "repo");
  const sessionId = "sess-abc-123";
  mkdirSync(cwd, { recursive: true });

  const srcProjectDir = await claudeProjectDir(cwd, src, "linux");
  mkdirSync(srcProjectDir, { recursive: true });
  writeFileSync(path.join(srcProjectDir, `${sessionId}.jsonl`), '{"type":"user"}\n', { mode: 0o644 });
  writeFileSync(path.join(srcProjectDir, "other-session.jsonl"), '{"type":"other"}\n', { mode: 0o644 });

  const toolResult = path.join(sessionId, "tool-results", "out.txt");
  mkdirSync(path.dirname(path.join(srcProjectDir, toolResult)), { recursive: true });
  writeFileSync(path.join(srcProjectDir, toolResult), "output", { mode: 0o644 });

  const historyDir = path.join(src, "file-history", sessionId, "nested");
  mkdirSync(historyDir, { recursive: true });
  writeFileSync(path.join(historyDir, "snapshot.txt"), "snap", { mode: 0o644 });

  mkdirSync(path.join(src, "todos"), { recursive: true });
  writeFileSync(path.join(src, "todos", `${sessionId}-agent-1.json`), "[]", { mode: 0o644 });
  writeFileSync(path.join(src, "todos", "other.json"), "[]", { mode: 0o644 });

  mkdirSync(path.join(src, "session-env", sessionId), { recursive: true });
  writeFileSync(path.join(src, "session-env", sessionId, "env.sh"), "FOO=1", { mode: 0o644 });

  // Files that must never be copied.
  writeFileSync(path.join(src, ".credentials.json"), '{"token":"secret"}');
  writeFileSync(path.join(src, "settings.json"), '{"theme":"dark"}');
  writeFileSync(path.join(src, ".claude.json"), '{"oauth":"secret"}');
  symlinkSync(path.join(src, ".credentials.json"), path.join(src, "todos", `${sessionId}-link.json`));

  const result = await copyClaudeSession({
    sourceConfigDir: src,
    targetConfigDir: dst,
    cwd,
    sessionId,
    platform: "linux",
  });

  const dstProjectDir = await claudeProjectDir(cwd, dst, "linux");
  const dstTranscript = path.join(dstProjectDir, `${sessionId}.jsonl`);
  const dstHistory = path.join(dst, "file-history", sessionId, "nested", "snapshot.txt");
  const dstTodo = path.join(dst, "todos", `${sessionId}-agent-1.json`);
  const dstEnv = path.join(dst, "session-env", sessionId, "env.sh");

  assert.equal(readFileSync(dstTranscript, "utf8"), '{"type":"user"}\n');
  assert.equal(readFileSync(path.join(dstProjectDir, toolResult), "utf8"), "output");
  assert.equal(readFileSync(dstHistory, "utf8"), "snap");
  assert.equal(readFileSync(dstTodo, "utf8"), "[]");
  assert.equal(readFileSync(dstEnv, "utf8"), "FOO=1");

  // Private modes on copied files and created dirs.
  assert.equal(statSync(dstTranscript).mode & 0o777, 0o600);
  assert.equal(statSync(dstHistory).mode & 0o777, 0o600);
  assert.equal(statSync(dstProjectDir).mode & 0o777, 0o700);
  assert.equal(statSync(path.join(dst, "file-history", sessionId)).mode & 0o777, 0o700);
  assert.equal(lstatSync(dstTranscript).isSymbolicLink(), false);

  // Source untouched, unrelated files and secrets skipped.
  assert.equal(existsSync(path.join(srcProjectDir, `${sessionId}.jsonl`)), true);
  assert.equal(existsSync(path.join(dstProjectDir, "other-session.jsonl")), false);
  assert.equal(existsSync(path.join(dst, "todos", "other.json")), false);
  assert.equal(existsSync(path.join(dst, "todos", `${sessionId}-link.json`)), false);
  assert.equal(existsSync(path.join(dst, ".credentials.json")), false);
  assert.equal(existsSync(path.join(dst, "settings.json")), false);
  assert.equal(existsSync(path.join(dst, ".claude.json")), false);
  assert.equal(result.copied.length, 5);
  assert.equal(result.skipped.length, 0);
});

test("copyClaudeSession does not overwrite a newer target file and updates when source is >= target", async (t) => {
  const root = tempRoot(t);
  const src = path.join(root, "src");
  const dst = path.join(root, "dst");
  const cwd = path.join(root, "repo");
  const sessionId = "sess-mtime";
  mkdirSync(cwd, { recursive: true });

  const srcFile = path.join(await claudeProjectDir(cwd, src, "linux"), `${sessionId}.jsonl`);
  const dstFile = path.join(await claudeProjectDir(cwd, dst, "linux"), `${sessionId}.jsonl`);
  mkdirSync(path.dirname(srcFile), { recursive: true });
  mkdirSync(path.dirname(dstFile), { recursive: true });

  writeFileSync(srcFile, "old-source");
  writeFileSync(dstFile, "newer-target");
  utimesSync(srcFile, new Date(10_000), new Date(10_000));
  utimesSync(dstFile, new Date(20_000), new Date(20_000));

  const skipped = await copyClaudeSession({ sourceConfigDir: src, targetConfigDir: dst, cwd, sessionId, platform: "linux" });
  assert.equal(readFileSync(dstFile, "utf8"), "newer-target");
  assert.equal(skipped.skipped.length, 1);
  assert.equal(skipped.copied.length, 0);

  writeFileSync(srcFile, "equal-source");
  utimesSync(srcFile, new Date(20_000), new Date(20_000));
  const updated = await copyClaudeSession({ sourceConfigDir: src, targetConfigDir: dst, cwd, sessionId, platform: "linux" });
  assert.equal(readFileSync(dstFile, "utf8"), "equal-source");
  assert.equal(updated.copied.length, 1);
});

test("copyClaudeSession finds a transcript kept in another project folder and reports a missing one", async (t) => {
  const root = tempRoot(t);
  const src = path.join(root, "src");
  const dst = path.join(root, "dst");
  const moved = path.join("projects", "-old-location", "sess-moved.jsonl");
  mkdirSync(path.dirname(path.join(src, moved)), { recursive: true });
  writeFileSync(path.join(src, moved), "history");

  const input = { sourceConfigDir: src, targetConfigDir: dst, cwd: path.join(root, "repo"), platform: "linux" as const };
  const found = await copyClaudeSession({ ...input, sessionId: "sess-moved" });
  assert.equal(found.transcriptFound, true);
  assert.equal(readFileSync(path.join(dst, moved), "utf8"), "history");

  assert.equal((await copyClaudeSession({ ...input, sessionId: "sess-gone" })).transcriptFound, false);
});

test("copyClaudeSession leaves the permissions of existing target folders alone", async (t) => {
  const root = tempRoot(t);
  const src = path.join(root, "src");
  const dst = path.join(root, "dst");
  for (const dir of [src, dst]) mkdirSync(path.join(dir, "projects", "-repo"), { recursive: true });
  chmodSync(path.join(dst, "projects", "-repo"), 0o755);
  writeFileSync(path.join(src, "projects", "-repo", "sess.jsonl"), "history");

  await copyClaudeSession({ sourceConfigDir: src, targetConfigDir: dst, cwd: "/repo", sessionId: "sess", platform: "linux" });
  assert.equal(statSync(path.join(dst, "projects", "-repo")).mode & 0o777, 0o755);
});

test("copyClaudeSession rejects unsafe session IDs", async (t) => {
  const root = tempRoot(t);
  await assert.rejects(
    copyClaudeSession({
      sourceConfigDir: path.join(root, "a"),
      targetConfigDir: path.join(root, "b"),
      cwd: root,
      sessionId: "../escape",
      platform: "linux",
    }),
    /Invalid Claude session id/u,
  );
});
