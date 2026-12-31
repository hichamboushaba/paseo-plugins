import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import type { Rules } from "../shared/rules.js";
import { assertLaunchAllowed } from "./guard.js";
import { listRepos } from "./repos.js";

// Real Git repositories in a temporary folder.
const root = mkdtempSync(join(tmpdir(), "provider-guard-"));
after(() => rmSync(root, { recursive: true, force: true }));

const git = (directory: string, ...args: string[]) =>
  execFileSync("git", ["-C", directory, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
    stdio: "ignore",
  });
const folder = (name: string) => {
  const directory = join(root, name);
  mkdirSync(directory);
  return directory;
};
const repository = (name: string, remote?: string) => {
  const directory = folder(name);
  git(directory, "init");
  git(directory, "commit", "--allow-empty", "-m", "first");
  if (remote !== undefined) git(directory, "remote", "add", "origin", remote);
  return directory;
};
const worktree = (of: string, name: string) => {
  const directory = join(root, name);
  git(of, "worktree", "add", directory);
  return directory;
};

const api = repository("api", "git@github.com:acme/api.git");
const web = repository("web", "https://user:secret@github.com/acme/web.git");
const noOrigin = repository("no-origin");
const plain = folder("plain");
const missing = join(root, "missing");

const reader = (values: Partial<Rules>) => ({
  read: async () => ({
    status: "ready" as const,
    values: { appliesTo: "agent-started" as const, providers: {}, ...values },
    revision: "1",
  }),
});
const only = reader({ providers: { local: { mode: "only", repos: ["github.com/acme/api"] } } });
const except = reader({ providers: { local: { mode: "except", repos: ["github.com/acme/web"] } } });

type Request = Parameters<typeof assertLaunchAllowed>[0];
const launch = (cwd: string, changes: Partial<Request> = {}): Request => ({
  provider: "local",
  cwd,
  reason: "create",
  labels: { "paseo.parent-agent-id": "parent" },
  ...changes,
});

test("only: allowed in a listed repository, its subfolders, and its worktrees", async () => {
  for (const cwd of [api, folder("api/src"), worktree(api, "api-worktree")]) {
    await assertLaunchAllowed(launch(cwd), only);
  }
});

test("only: refused elsewhere, naming the provider, the repository, and what to do, but no credentials", async () => {
  await assert.rejects(assertLaunchAllowed(launch(web), only), (error: Error) => {
    assert.match(error.message, /"local" is not allowed in github\.com\/acme\/web\. Do not retry\. Use a different provider/u);
    assert.doesNotMatch(error.message, /secret/u);
    return true;
  });
  await assert.rejects(assertLaunchAllowed(launch(plain), only), /has no Git remote/u);
  await assert.rejects(assertLaunchAllowed(launch(noOrigin), only), /has no Git remote/u);
});

test("except: refused in a listed repository and allowed everywhere else, with or without a remote", async () => {
  await assert.rejects(assertLaunchAllowed(launch(web), except), /not allowed in github\.com\/acme\/web/u);
  for (const cwd of [api, plain, noOrigin]) await assertLaunchAllowed(launch(cwd), except);
});

test("a Git failure refuses the launch in both modes", async () => {
  for (const rules of [only, except]) {
    await assert.rejects(assertLaunchAllowed(launch(missing), rules), /could not be read/u);
  }
});

test("by default only agents started by another agent are limited; every-new-agent limits the rest too", async () => {
  const mine = launch(web, { labels: {} });
  await assertLaunchAllowed(mine, except);
  await assert.rejects(assertLaunchAllowed(mine, except, "caller"), /not allowed/u, "a detached agent has no label");
  const everyone = reader({ ...(await except.read()).values, appliesTo: "every-new-agent" });
  await assert.rejects(assertLaunchAllowed(mine, everyone), /not allowed/u);
});

test("reopened agents and providers without a rule are not limited", async () => {
  await assertLaunchAllowed(launch(web, { reason: "resume" }), except);
  await assertLaunchAllowed(launch(web, { provider: "cloud" }), except);
});

test("unreadable rules refuse agents started by another agent and nothing else", async () => {
  const invalid = { read: async () => ({ status: "invalid" as const, error: "bad JSON", revision: "1" }) };
  await assert.rejects(assertLaunchAllowed(launch(api), invalid), /cannot read its rules.*bad JSON/u);
  await assertLaunchAllowed(launch(api, { labels: {} }), invalid);
});

test("the repository list covers projects with a remote, once each, and skips the rest", async () => {
  const projects = [web, api, worktree(api, "api-second"), plain, missing].map((projectRootPath) => ({ projectRootPath }));
  const paseo = { projects: { list: async () => ({ projects }) } } as unknown as Parameters<typeof listRepos>[0];
  assert.deepEqual(await listRepos(paseo), { repos: ["github.com/acme/api", "github.com/acme/web"] });
});
