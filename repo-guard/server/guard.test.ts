import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { assertLaunchAllowed, normalizeRepo, rulesSettings } from "./guard.js";

const root = mkdtempSync(join(tmpdir(), "repo-guard-"));
after(() => rmSync(root, { recursive: true, force: true }));

function git(directory: string, ...args: string[]) {
  execFileSync("git", ["-C", directory, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    stdio: "ignore",
  });
}

function folder(name: string, remote?: string) {
  const path = join(root, name);
  mkdirSync(path);
  if (remote !== undefined) {
    git(path, "init");
    git(path, "remote", "add", "origin", remote);
  }
  return path;
}

const listed = folder("listed", "git@github.com:acme/api.git");
const unlisted = folder("unlisted", "https://user:secret@github.com/acme/web.git");

const rules = {
  read: async () => ({
    status: "ready" as const,
    values: { allowedRepos: { local: ["https://github.com/Acme/api"] } },
    revision: "1",
  }),
};

type Request = Parameters<typeof assertLaunchAllowed>[0];
const launch = (cwd: string, changes: Partial<Request> = {}): Request => ({
  provider: "local",
  cwd,
  reason: "create",
  labels: { "paseo.parent-agent-id": "parent" },
  ...changes,
});

test("an agent can start a limited provider in a listed repository, its subfolders, and its worktrees", async () => {
  const subfolder = join(listed, "src");
  const worktree = join(root, "worktree");
  mkdirSync(subfolder);
  git(listed, "commit", "--allow-empty", "-m", "first");
  git(listed, "worktree", "add", worktree);
  for (const cwd of [listed, subfolder, worktree]) await assertLaunchAllowed(launch(cwd), rules);
});

test("a repository that is not listed is refused with the provider, the repository, and what to do instead", async () => {
  await assert.rejects(assertLaunchAllowed(launch(unlisted), rules), (error: Error) => {
    assert.match(error.message, /"local".*github\.com\/acme\/web is not on.*Do not retry.*different \(cloud\) provider/u);
    assert.doesNotMatch(error.message, /secret/u);
    return true;
  });
});

test("a folder whose origin remote cannot be read is refused with Git's reason", async () => {
  const noOrigin = folder("no-origin");
  git(noOrigin, "init");
  await assert.rejects(assertLaunchAllowed(launch(folder("plain")), rules), /could not be read.*not a git repository/u);
  await assert.rejects(assertLaunchAllowed(launch(noOrigin), rules), /could not be read.*No such remote/u);
  await assert.rejects(assertLaunchAllowed(launch(join(root, "missing")), rules), /could not be read/u);
});

test("agents nobody else started, reopened agents, and providers without a rule are not limited", async () => {
  await assertLaunchAllowed(launch(unlisted, { labels: {} }), rules);
  await assertLaunchAllowed(launch(unlisted, { reason: "resume" }), rules);
  await assertLaunchAllowed(launch(unlisted, { provider: "cloud" }), rules);
});

test("rules that cannot be read refuse agent launches instead of lifting the limits", async () => {
  const invalid = { read: async () => ({ status: "invalid" as const, error: "bad JSON", revision: "1" }) };
  await assert.rejects(assertLaunchAllowed(launch(listed), invalid), /cannot read its rules.*bad JSON/u);
});

test("the rules default to none, and a misspelled key is an error", () => {
  assert.deepEqual(rulesSettings.schema.parse({}), { allowedRepos: {} });
  assert.equal(rulesSettings.schema.safeParse({ allowedRepo: {} }).success, false);
});

test("the SSH, HTTPS, and short forms of one repository are equal", () => {
  const forms = [
    "git@github.com:Acme/api.git",
    "ssh://git@github.com:22/acme/api.git",
    "https://token@github.com/acme/api/",
    "github.com/acme/api",
  ];
  assert.deepEqual(new Set(forms.map(normalizeRepo)), new Set(["github.com/acme/api"]));
});
