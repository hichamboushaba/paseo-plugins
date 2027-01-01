import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { LinkedPr } from "../shared/types.js";
import {
  discoverProjectGitHubRepos,
  inspectProjectGit,
  matchProjectsToRepos,
  parseGitHubRepoFromRemote,
} from "./git.js";

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

/** Creates a repo with one commit on `main`. */
async function makeRepo(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  git(dir, "init", "-q");
  git(dir, "symbolic-ref", "HEAD", "refs/heads/main");
  await writeFile(path.join(dir, "README.md"), "hello\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "init");
}

function pr(overrides: Partial<LinkedPr>): LinkedPr {
  return {
    id: "att",
    title: "Fix coupons",
    url: "https://github.com/acme/web/pull/1",
    number: 1,
    repo: "acme/web",
    status: "open",
    ...overrides,
  };
}

describe("parseGitHubRepoFromRemote", () => {
  it("reads owner and repo from SSH, HTTPS, and ssh:// remotes, with or without .git", () => {
    assert.equal(parseGitHubRepoFromRemote("git@github.com:Acme/Web.git"), "acme/web");
    assert.equal(parseGitHubRepoFromRemote("https://github.com/acme/web.git"), "acme/web");
    assert.equal(parseGitHubRepoFromRemote("https://github.com/acme/web"), "acme/web");
    assert.equal(parseGitHubRepoFromRemote("ssh://git@github.com/acme/web"), "acme/web");
  });

  it("returns null for non-GitHub remotes", () => {
    assert.equal(parseGitHubRepoFromRemote("https://gitlab.com/acme/web.git"), null);
    assert.equal(parseGitHubRepoFromRemote("/local/path/to/repo.git"), null);
  });
});

describe("inspectProjectGit", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "issue-desk-git-"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("reports a non-git folder as not a repository", async () => {
    const plain = path.join(root, "plain");
    await mkdir(plain);

    assert.deepEqual(
      await inspectProjectGit({ rootPath: plain, branchName: "eng-1-fix", linkedPrs: [pr({})] }),
      {
        isGitRepo: false,
        defaultBranch: null,
        branches: [],
        originRepo: null,
        issueBranchLocal: false,
        issueBranchOrigin: false,
        matchedPr: null,
      },
    );
  });

  it("reads the GitHub origin, prefers an open linked PR, and lists branches", async () => {
    const repo = path.join(root, "web");
    await makeRepo(repo);
    git(repo, "remote", "add", "origin", "git@github.com:Acme/Web.git");
    git(repo, "branch", "eng-1-fix");

    const info = await inspectProjectGit({
      rootPath: repo,
      branchName: "",
      linkedPrs: [
        pr({ id: "merged", number: 9, status: "merged" }),
        pr({ id: "open", number: 10, status: "open", repo: "Acme/Web" }),
        pr({ id: "other", number: 11, repo: "acme/api" }),
      ],
    });

    assert.equal(info.isGitRepo, true);
    assert.equal(info.originRepo, "acme/web");
    assert.equal(info.matchedPr?.number, 10);
    assert.equal(info.defaultBranch, "main");
    assert.deepEqual(info.branches, ["eng-1-fix", "main"]);
  });

  it("detects an issue branch that exists only on origin through ls-remote", async () => {
    const remote = path.join(root, "remote.git");
    const repo = path.join(root, "local");
    git(root, "init", "-q", "--bare", remote);
    await makeRepo(repo);
    git(repo, "remote", "add", "origin", remote);
    // Push a branch to the bare repo by URL, so no remote-tracking ref exists locally.
    git(repo, "push", "-q", remote, "HEAD:refs/heads/eng-1-fix");

    const info = await inspectProjectGit({ rootPath: repo, branchName: "eng-1-fix", linkedPrs: [] });

    assert.equal(info.issueBranchLocal, false);
    assert.equal(info.issueBranchOrigin, true);
    assert.equal(info.originRepo, null);
    assert.equal(info.matchedPr, null);
  });

  it("does not treat a longer remote branch name as the issue branch", async () => {
    const remote = path.join(root, "prefix-remote.git");
    const repo = path.join(root, "prefix-local");
    git(root, "init", "-q", "--bare", remote);
    await makeRepo(repo);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-q", remote, "HEAD:refs/heads/eng-1-fix-2");

    const info = await inspectProjectGit({ rootPath: repo, branchName: "eng-1-fix", linkedPrs: [] });

    assert.equal(info.issueBranchOrigin, false);
  });

  it("lists a local branch named origin/... as local, not as a remote branch", async () => {
    const repo = path.join(root, "slash-local");
    await makeRepo(repo);
    git(repo, "branch", "origin/eng-1-fix");

    const info = await inspectProjectGit({ rootPath: repo, branchName: "eng-1-fix", linkedPrs: [] });

    assert.deepEqual(info.branches, ["main", "origin/eng-1-fix"]);
    assert.equal(info.issueBranchOrigin, false);
  });

  it("ignores a tag that has the issue branch name when no branch exists", async () => {
    const repo = path.join(root, "tag-local");
    await makeRepo(repo);
    git(repo, "tag", "eng-1-fix");

    const info = await inspectProjectGit({ rootPath: repo, branchName: "eng-1-fix", linkedPrs: [] });

    assert.equal(info.issueBranchLocal, false);
    assert.equal(info.issueBranchOrigin, false);
    assert.deepEqual(info.branches, ["main"]);
  });

  it("matches a linked PR against the resolved canonical repo when origin is renamed or forked", async () => {
    const repo = path.join(root, "forked");
    await makeRepo(repo);
    git(repo, "remote", "add", "origin", "git@github.com:facebook/react.git");

    const info = await inspectProjectGit({
      rootPath: repo,
      branchName: "",
      canonicalRepo: "react/react",
      linkedPrs: [pr({ id: "pr-canonical", number: 77, repo: "react/react", status: "open" })],
    });

    assert.equal(info.originRepo, "facebook/react");
    assert.equal(info.matchedPr?.number, 77);
  });
});

describe("discoverProjectGitHubRepos & matchProjectsToRepos", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "issue-desk-match-"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("matches projects whose origin is one of the PR repos, ignoring case and URL style", async () => {
    const web = path.join(root, "web");
    const api = path.join(root, "api");
    const plain = path.join(root, "plain");
    await makeRepo(web);
    await makeRepo(api);
    await mkdir(plain);
    git(web, "remote", "add", "origin", "git@github.com:Acme/Web.git");
    git(api, "remote", "add", "origin", "https://github.com/acme/api.git");

    const projects = [
      { id: "p-web", rootPath: web },
      { id: "p-api", rootPath: api },
      { id: "p-plain", rootPath: plain },
    ];

    assert.deepEqual(await discoverProjectGitHubRepos(projects, { useCache: false }), [
      { projectId: "p-web", repo: "acme/web" },
      { projectId: "p-api", repo: "acme/api" },
    ]);

    const prOnly = await matchProjectsToRepos({
      prRepos: ["acme/web", "ACME/API", "acme/unrelated"],
      issueRepo: null,
      projects,
    });
    assert.deepEqual(prOnly, { prMatchedProjectIds: ["p-web", "p-api"], issueRepoMatchedProjectIds: [] });

    // Matches a forked/renamed local remote to its canonical upstream repo.
    const forkMatch = await matchProjectsToRepos({
      prRepos: ["acme/web"],
      issueRepo: "upstream/api",
      projects,
      originToCanonical: { "acme/api": "upstream/api" },
    });
    assert.deepEqual(forkMatch, {
      prMatchedProjectIds: ["p-web"],
      issueRepoMatchedProjectIds: ["p-api"],
    });
  });
});
