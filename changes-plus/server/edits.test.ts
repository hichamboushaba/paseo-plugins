import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import { captureBaseline, finishEdit, undoBlocked, undoEdit } from "./edits.js";
import { findRepo } from "./git.js";

const run = promisify(execFile);
const tempDirs: string[] = [];

after(async () => {
  for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function sh(cwd: string, ...args: string[]): Promise<void> {
  await run("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd });
}

async function fixture(): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dt-edits-")));
  tempDirs.push(dir);
  await sh(dir, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(dir, "a.txt"), "one\n");
  await sh(dir, "add", "-A");
  await sh(dir, "commit", "-q", "-m", "first");
  return dir;
}

async function baselineOf(dir: string) {
  const repo = await findRepo(dir);
  assert.ok(repo);
  return captureBaseline(repo);
}

async function read(dir: string, rel: string): Promise<string> {
  return fs.readFile(path.join(dir, rel), "utf8");
}

describe("edit undo", () => {
  test("undoes an edit to a clean tracked file", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    await fs.writeFile(path.join(dir, "a.txt"), "two\n");
    const record = await finishEdit(baseline, false);
    assert.ok(record);
    assert.deepEqual(
      record.files.map((file) => [file.path, file.additions, file.deletions]),
      [["a.txt", 1, 1]],
    );
    assert.equal(await undoBlocked(record), null);
    assert.deepEqual(await undoEdit(record), ["a.txt"]);
    assert.equal(await read(dir, "a.txt"), "one\n");
    assert.equal(record.undone, true);
    assert.equal(await undoBlocked(record), "This edit was already undone.");
  });

  test("undoes an edit to a file that was already dirty", async () => {
    const dir = await fixture();
    await fs.writeFile(path.join(dir, "a.txt"), "dirty\n");
    const baseline = await baselineOf(dir);
    await fs.writeFile(path.join(dir, "a.txt"), "edited\n");
    const record = await finishEdit(baseline, false);
    assert.ok(record);
    await undoEdit(record);
    assert.equal(await read(dir, "a.txt"), "dirty\n");
  });

  test("deletes a file the edit created", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    await fs.writeFile(path.join(dir, "new.txt"), "fresh\n");
    const record = await finishEdit(baseline, false);
    assert.ok(record);
    assert.equal(record.files[0].before.content, null);
    await undoEdit(record);
    await assert.rejects(fs.access(path.join(dir, "new.txt")));
  });

  test("restores a tracked file the edit deleted", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    await fs.rm(path.join(dir, "a.txt"));
    const record = await finishEdit(baseline, false);
    assert.ok(record);
    await undoEdit(record);
    assert.equal(await read(dir, "a.txt"), "one\n");
  });

  test("blocks undo when the file changed after the edit", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    await fs.writeFile(path.join(dir, "a.txt"), "two\n");
    const record = await finishEdit(baseline, false);
    assert.ok(record);
    await fs.writeFile(path.join(dir, "a.txt"), "later\n");
    assert.equal(await undoBlocked(record), "a.txt changed after this edit.");
    await assert.rejects(undoEdit(record), { message: "a.txt changed after this edit." });
    assert.equal(await read(dir, "a.txt"), "later\n");
  });

  test("blocks undo when a commit was made during the edit", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    await fs.writeFile(path.join(dir, "a.txt"), "two\n");
    const record = await finishEdit(baseline, false);
    assert.ok(record);
    await sh(dir, "commit", "-q", "-am", "during turn");
    assert.equal(await undoBlocked(record), "A commit was made after this edit started.");
  });

  test("blocks undo of a mixed edit", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    await fs.writeFile(path.join(dir, "a.txt"), "two\n");
    const record = await finishEdit(baseline, true);
    assert.ok(record);
    assert.equal(await undoBlocked(record), "Another agent was working during this edit.");
  });

  test("returns null when nothing changed", async () => {
    const dir = await fixture();
    const baseline = await baselineOf(dir);
    assert.equal(await finishEdit(baseline, false), null);
  });
});
