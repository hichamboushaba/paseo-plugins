import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import { expandContext, findRepo, fingerprint, getDiff, limitFiles, safePath } from "./git.js";
import type { DiffFile } from "../shared/contracts.js";

const run = promisify(execFile);
const tempDirs: string[] = [];

after(async () => {
  for (const dir of tempDirs) await fs.rm(dir, { recursive: true, force: true });
});

async function sh(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await run(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd },
  );
  return stdout;
}

async function tempDir(): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "dt-git-")));
  tempDirs.push(dir);
  return dir;
}

async function tempRepo(branch = "main"): Promise<string> {
  const dir = await tempDir();
  await sh(dir, "init", "-q", "-b", branch);
  return dir;
}

async function write(dir: string, rel: string, content: string | Buffer): Promise<void> {
  await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
  await fs.writeFile(path.join(dir, rel), content);
}

async function commitAll(dir: string, message: string): Promise<string> {
  await sh(dir, "add", "-A");
  await sh(dir, "commit", "-q", "-m", message);
  return (await sh(dir, "rev-parse", "HEAD")).trim();
}

describe("getDiff notices", () => {
  test("reports a folder that is not a repository", async () => {
    const dir = await tempDir();
    const result = await getDiff(dir, null, { kind: "uncommitted" });
    assert.equal(result.notice, "This workspace is not a Git repository.");
    assert.equal(await findRepo(dir), null);
  });

  test("reports a new repository with no commits", async () => {
    const dir = await tempRepo();
    await write(dir, "notes.txt", "hello\n");
    const uncommitted = await getDiff(dir, null, { kind: "uncommitted" });
    assert.equal(uncommitted.notice, null);
    assert.deepEqual(uncommitted.commits, []);
    assert.deepEqual(uncommitted.files.map((file) => [file.path, file.status]), [["notes.txt", "untracked"]]);
    const base = await getDiff(dir, null, { kind: "base" });
    assert.equal(base.notice, "This repository has no commits yet.");
  });

  test("reports no branch when HEAD is detached", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    const sha = await commitAll(dir, "first");
    await sh(dir, "checkout", "-q", "--detach", sha);
    const repo = await findRepo(dir);
    assert.equal(repo?.branch, null);
    assert.equal(repo?.head, sha);
  });

  test("reports a missing base branch", async () => {
    const dir = await tempRepo("trunk");
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    const result = await getDiff(dir, "nope", { kind: "base" });
    assert.equal(result.notice, "Could not find the base branch.");
  });

  test("reports a branch that shares no history with the base", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await sh(dir, "checkout", "-q", "--orphan", "other");
    await write(dir, "b.txt", "two\n");
    await commitAll(dir, "unrelated");
    const result = await getDiff(dir, "main", { kind: "base" });
    assert.equal(result.notice, "This branch shares no history with main.");
  });

  test("reports a commit that no longer exists", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    const result = await getDiff(dir, null, { kind: "commit", sha: "deadbeef1234" });
    assert.equal(result.notice, "This commit no longer exists.");
  });
});

describe("getDiff files", () => {
  test("diffs a clean merge commit against its first parent", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await sh(dir, "checkout", "-q", "-b", "side");
    await write(dir, "b.txt", "side\n");
    await commitAll(dir, "side");
    await sh(dir, "checkout", "-q", "main");
    await write(dir, "c.txt", "main\n");
    await commitAll(dir, "main");
    await sh(dir, "merge", "-q", "--no-ff", "side", "-m", "merge");
    const merge = (await sh(dir, "rev-parse", "HEAD")).trim();
    const result = await getDiff(dir, null, { kind: "commit", sha: merge });
    assert.deepEqual(result.files.map((file) => file.path), ["b.txt"]);
  });

  test("diffs a root commit against the empty tree", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    const sha = await commitAll(dir, "first");
    const result = await getDiff(dir, null, { kind: "commit", sha });
    assert.equal(result.baseLabel, "root");
    assert.deepEqual(
      result.files.map((file) => [file.path, file.status, file.additions]),
      [["a.txt", "added", 1]],
    );
  });

  test("reports a rename with its old path", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "same content\n");
    await commitAll(dir, "first");
    await sh(dir, "mv", "a.txt", "b.txt");
    const sha = await commitAll(dir, "rename");
    const result = await getDiff(dir, null, { kind: "commit", sha });
    assert.deepEqual(
      result.files.map((file) => [file.status, file.oldPath, file.path]),
      [["renamed", "a.txt", "b.txt"]],
    );
  });

  test("marks a binary file without hunks", async () => {
    const dir = await tempRepo();
    await write(dir, "data.bin", Buffer.from([0, 1, 2, 3]));
    await commitAll(dir, "first");
    await write(dir, "data.bin", Buffer.from([0, 9, 9]));
    const result = await getDiff(dir, null, { kind: "uncommitted" });
    assert.deepEqual(
      result.files.map((file) => [file.path, file.content, file.hunks.length]),
      [["data.bin", "binary", 0]],
    );
  });

  test("reports a mode-only change with no hunks", async () => {
    const dir = await tempRepo();
    await write(dir, "run.sh", "echo hi\n");
    await commitAll(dir, "first");
    await fs.chmod(path.join(dir, "run.sh"), 0o755);
    const sha = await commitAll(dir, "chmod");
    const result = await getDiff(dir, null, { kind: "commit", sha });
    assert.deepEqual(
      result.files.map((file) => [file.path, file.status, file.hunks.length]),
      [["run.sh", "modified", 0]],
    );
  });

  test("lists an untracked file as all added lines", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await write(dir, "new.txt", "alpha\nbeta\n");
    const result = await getDiff(dir, null, { kind: "uncommitted" });
    const file = result.files.find((entry) => entry.path === "new.txt");
    assert.equal(file?.status, "untracked");
    assert.equal(file?.additions, 2);
    assert.deepEqual(file?.hunks, [
      {
        oldStart: 0,
        oldCount: 0,
        newStart: 1,
        newCount: 2,
        lines: [
          { type: "add", oldLine: null, newLine: 1, text: "alpha" },
          { type: "add", oldLine: null, newLine: 2, text: "beta" },
        ],
      },
    ]);
  });

  test("unquotes a path with spaces and quotes", async () => {
    const dir = await tempRepo();
    const name = 'we"ird\tn file.txt';
    await write(dir, name, "one\n");
    await commitAll(dir, "first");
    await write(dir, name, "two\n");
    const result = await getDiff(dir, null, { kind: "uncommitted" });
    assert.deepEqual(result.files.map((file) => file.path), [name]);
  });

  test("keeps paths right when diff.noprefix is true", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await sh(dir, "config", "diff.noprefix", "true");
    await write(dir, "a.txt", "two\n");
    const result = await getDiff(dir, null, { kind: "uncommitted" });
    assert.deepEqual(
      result.files.map((file) => [file.path, file.additions, file.deletions]),
      [["a.txt", 1, 1]],
    );
  });

  test("finds the repository root from a subfolder", async () => {
    const dir = await tempRepo();
    await write(dir, "app/src.txt", "one\n");
    await commitAll(dir, "first");
    await write(dir, "app/src.txt", "two\n");
    const app = path.join(dir, "app");
    assert.equal((await findRepo(app))?.root, dir);
    const result = await getDiff(app, null, { kind: "uncommitted" });
    assert.equal(result.repoRoot, dir);
    assert.deepEqual(result.files.map((file) => file.path), ["app/src.txt"]);
  });

  test("uses a base branch named like a git option without treating it as one", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await sh(dir, "update-ref", "refs/heads/--output=x", "HEAD");
    await write(dir, "a.txt", "two\n");
    const result = await getDiff(dir, "--output=x", { kind: "base" });
    assert.equal(result.notice, null);
    assert.equal(result.baseLabel, "--output=x");
    assert.deepEqual(result.files.map((file) => file.path), ["a.txt"]);
    await assert.rejects(fs.access(path.join(dir, "x")));
  });

  test("shortens refs/remotes/ and refs/heads/ in baseBranch and baseLabel", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await sh(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    const remoteResult = await getDiff(dir, "refs/remotes/origin/main", { kind: "base" });
    assert.equal(remoteResult.baseBranch, "origin/main");
    assert.equal(remoteResult.baseLabel, "origin/main");
    const headResult = await getDiff(dir, "refs/heads/main", { kind: "base" });
    assert.equal(headResult.baseBranch, "main");
    assert.equal(headResult.baseLabel, "main");
  });

  test("lists only branch commits ahead of the base branch across all scopes", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "base\n");
    await commitAll(dir, "on master");
    await sh(dir, "update-ref", "refs/remotes/origin/master", "HEAD");
    await sh(dir, "checkout", "-b", "feature");

    const cleanUncommitted = await getDiff(dir, "refs/remotes/origin/master", { kind: "uncommitted" });
    assert.deepEqual(cleanUncommitted.commits, []);
    const cleanBase = await getDiff(dir, "refs/remotes/origin/master", { kind: "base" });
    assert.deepEqual(cleanBase.commits, []);

    await write(dir, "a.txt", "branch change\n");
    const branchSha = await commitAll(dir, "feature commit");
    const withCommitUncommitted = await getDiff(dir, "refs/remotes/origin/master", { kind: "uncommitted" });
    assert.deepEqual(
      withCommitUncommitted.commits.map((c) => c.subject),
      ["feature commit"],
    );
    const withCommitSingle = await getDiff(dir, "refs/remotes/origin/master", { kind: "commit", sha: branchSha });
    assert.deepEqual(
      withCommitSingle.commits.map((c) => c.subject),
      ["feature commit"],
    );
    assert.equal(withCommitSingle.commits[0].body, "");

    await write(dir, "a.txt", "more detail\n");
    await sh(dir, "add", "-A");
    await sh(dir, "commit", "-m", "subject line", "-m", "First paragraph.\n\nSecond paragraph.");
    const withBody = await getDiff(dir, "refs/remotes/origin/master", { kind: "base" });
    assert.equal(withBody.commits[0].subject, "subject line");
    assert.equal(withBody.commits[0].body, "First paragraph.\n\nSecond paragraph.");
  });
});

describe("safePath", () => {
  test("accepts a new file inside the repository", async () => {
    const dir = await tempRepo();
    const resolved = await safePath(dir, "new/dir/file.txt");
    assert.equal(resolved, path.join(dir, "new/dir/file.txt"));
  });

  test("rejects parent traversal, absolute paths and .git", async () => {
    const dir = await tempRepo();
    await assert.rejects(safePath(dir, "../outside.txt"));
    await assert.rejects(safePath(dir, path.join(dir, "a.txt")));
    await assert.rejects(safePath(dir, ".git/config"));
  });

  test("rejects a symlinked file and a symlinked folder that leave the repository", async () => {
    const dir = await tempRepo();
    const outside = await tempDir();
    await write(outside, "secret.txt", "secret\n");
    await fs.symlink(path.join(outside, "secret.txt"), path.join(dir, "link.txt"));
    await fs.symlink(outside, path.join(dir, "escape"));
    await assert.rejects(safePath(dir, "link.txt"));
    await assert.rejects(safePath(dir, "escape/secret.txt"));
  });
});

describe("expandContext", () => {
  test("reads working-tree lines in the uncommitted scope", async () => {
    const dir = await tempRepo();
    await write(dir, "lines.txt", "1\n2\n3\n4\n5\n");
    await commitAll(dir, "first");
    const middle = await expandContext(dir, { kind: "uncommitted" }, "lines.txt", 2, 4);
    assert.deepEqual(middle, { lines: ["2", "3", "4"], endOfFile: false });
    const tail = await expandContext(dir, { kind: "uncommitted" }, "lines.txt", 4, 500);
    assert.deepEqual(tail, { lines: ["4", "5"], endOfFile: true });
  });

  test("caps a single call at 200 lines", async () => {
    const dir = await tempRepo();
    const text = Array.from({ length: 250 }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
    await write(dir, "long.txt", text);
    await commitAll(dir, "first");
    const result = await expandContext(dir, { kind: "uncommitted" }, "long.txt", 1, 1000);
    assert.equal(result.lines.length, 200);
    assert.equal(result.endOfFile, false);
  });

  test("reads committed lines in the commit scope", async () => {
    const dir = await tempRepo();
    await write(dir, "lines.txt", "1\n2\n3\n");
    const sha = await commitAll(dir, "first");
    await write(dir, "lines.txt", "changed\n");
    const result = await expandContext(dir, { kind: "commit", sha }, "lines.txt", 1, 2);
    assert.deepEqual(result, { lines: ["1", "2"], endOfFile: false });
  });
});

describe("fingerprint", () => {
  test("changes when a file is edited and stays the same otherwise", async () => {
    const dir = await tempRepo();
    await write(dir, "a.txt", "one\n");
    await commitAll(dir, "first");
    await write(dir, "a.txt", "changed longer\n");
    const before = await fingerprint(dir);
    await write(dir, "a.txt", "edited again, longer still\n");
    const after = await fingerprint(dir);
    assert.notEqual(before, after);
    assert.equal(await fingerprint(dir), after);
  });
});

describe("limitFiles", () => {
  function syntheticFile(path: string, lineCount: number): DiffFile {
    return {
      path,
      oldPath: null,
      status: "modified",
      additions: lineCount,
      deletions: 0,
      content: "text",
      hunks: [
        {
          oldStart: 1,
          oldCount: 0,
          newStart: 1,
          newCount: lineCount,
          lines: Array.from({ length: lineCount }, (_, index) => ({
            type: "add" as const,
            oldLine: null,
            newLine: index + 1,
            text: `line ${index + 1}`,
          })),
        },
      ],
    };
  }

  test("marks oversized files too_large and overflow files truncated", () => {
    const files = [
      syntheticFile("huge.txt", 5001),
      syntheticFile("chunk-1.txt", 5000),
      syntheticFile("chunk-2.txt", 5000),
      syntheticFile("chunk-3.txt", 5000),
      syntheticFile("chunk-4.txt", 5000),
      syntheticFile("chunk-5.txt", 5000),
      syntheticFile("overflow.txt", 10),
    ];

    const truncated = limitFiles(files);
    assert.equal(truncated, true);
    assert.equal(files[0].content, "too_large");
    assert.equal(files[0].hunks.length, 0);
    for (let i = 1; i <= 5; i++) {
      assert.equal(files[i].content, "text");
      assert.equal(files[i].hunks.length, 1);
    }
    assert.equal(files[6].content, "truncated");
    assert.equal(files[6].hunks.length, 0);
  });

  test("returns false when no file is truncated even if one is too_large", () => {
    const files = [syntheticFile("huge.txt", 5001), syntheticFile("ok.txt", 10)];
    assert.equal(limitFiles(files), false);
    assert.equal(files[0].content, "too_large");
    assert.equal(files[1].content, "text");
  });
});
