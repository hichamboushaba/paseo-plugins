import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { LinkedPr, ProjectGitInfo } from "../shared/types.js";

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 5000;
const LS_REMOTE_TIMEOUT_MS = 4000;

/** Runs git with argv (never a shell). Returns trimmed stdout, or null when git fails. */
async function git(cwd: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      timeout,
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

export function parseGitHubRepoFromRemote(remoteUrl: string): string | null {
  const match =
    /^(?:git@github\.com:|(?:https?|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/)([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(
      remoteUrl.trim(),
    );
  if (!match) return null;
  return `${match[1]}/${match[2]}`.toLowerCase();
}

function pickLinkedPr(linkedPrs: readonly LinkedPr[], originRepo: string | null): LinkedPr | null {
  if (!originRepo) return null;
  const candidates = linkedPrs.filter((pr) => pr.repo?.toLowerCase() === originRepo);
  const isClosed = (pr: LinkedPr) => ["merged", "closed"].includes(pr.status?.toLowerCase() ?? "");
  return candidates.find((pr) => !isClosed(pr)) ?? candidates[0] ?? null;
}

export async function inspectProjectGit(input: {
  rootPath: string;
  branchName: string;
  linkedPrs: readonly LinkedPr[];
}): Promise<ProjectGitInfo> {
  const { rootPath, branchName, linkedPrs } = input;
  const notRepo: ProjectGitInfo = {
    isGitRepo: false,
    defaultBranch: null,
    branches: [],
    originRepo: null,
    issueBranchLocal: false,
    issueBranchOrigin: false,
    matchedPr: null,
  };

  const insideWorkTree = await git(rootPath, ["rev-parse", "--is-inside-work-tree"]);
  if (insideWorkTree !== "true") return notRepo;

  const originUrl = await git(rootPath, ["remote", "get-url", "origin"]);
  const originRepo = originUrl ? parseGitHubRepoFromRemote(originUrl) : null;

  const refNames = await git(rootPath, [
    "for-each-ref",
    "--format=%(refname:short)",
    "refs/heads",
    "refs/remotes/origin",
  ]);
  const localBranches = new Set<string>();
  const remoteBranches = new Set<string>();
  for (const line of (refNames ?? "").split("\n")) {
    const name = line.trim();
    if (!name || name === "origin" || name === "origin/HEAD") continue;
    if (name.startsWith("origin/")) remoteBranches.add(name.slice("origin/".length));
    else localBranches.add(name);
  }

  const originHead = await git(rootPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const defaultBranch =
    (originHead?.startsWith("origin/") ? originHead.slice("origin/".length) : null) ||
    (localBranches.has("main") ? "main" : localBranches.has("master") ? "master" : null);

  const issueBranchLocal = branchName !== "" && localBranches.has(branchName);
  let issueBranchOrigin = branchName !== "" && remoteBranches.has(branchName);
  if (branchName !== "" && !issueBranchOrigin) {
    const remoteHeads = await git(rootPath, ["ls-remote", "--heads", "origin", branchName], LS_REMOTE_TIMEOUT_MS);
    issueBranchOrigin = (remoteHeads ?? "").split("\n").some((line) => line.endsWith(`refs/heads/${branchName}`));
  }

  return {
    isGitRepo: true,
    defaultBranch,
    branches: [...new Set([...localBranches, ...remoteBranches])].sort(),
    originRepo,
    issueBranchLocal,
    issueBranchOrigin,
    matchedPr: pickLinkedPr(linkedPrs, originRepo),
  };
}

export async function matchProjectsToPrs(input: {
  prRepos: readonly string[];
  projects: readonly { id: string; rootPath: string }[];
}): Promise<{ matchedProjectIds: string[] }> {
  const wanted = new Set(input.prRepos.map((repo) => repo.trim().toLowerCase()).filter(Boolean));
  const matches = await Promise.all(
    input.projects.map(async (project) => {
      const originUrl = await git(project.rootPath, ["remote", "get-url", "origin"]);
      const repo = originUrl ? parseGitHubRepoFromRemote(originUrl) : null;
      return repo !== null && wanted.has(repo) ? project.id : null;
    }),
  );
  return { matchedProjectIds: matches.filter((id): id is string => id !== null) };
}
