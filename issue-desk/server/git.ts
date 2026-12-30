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

  // Full ref names, so a local branch called origin/x or a tag with the same name cannot be mistaken for another ref.
  const refNames = await git(rootPath, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]);
  const localBranches = new Set<string>();
  const remoteBranches = new Set<string>();
  for (const line of (refNames ?? "").split("\n")) {
    const ref = line.trim();
    if (ref.startsWith("refs/heads/")) localBranches.add(ref.slice("refs/heads/".length));
    else if (ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD") {
      remoteBranches.add(ref.slice("refs/remotes/origin/".length));
    }
  }

  const originHead = await git(rootPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]);
  const defaultBranch =
    (originHead?.startsWith("origin/") ? originHead.slice("origin/".length) : null) ||
    (localBranches.has("main") ? "main" : localBranches.has("master") ? "master" : null);

  const issueBranchLocal = branchName !== "" && localBranches.has(branchName);
  let issueBranchOrigin = branchName !== "" && remoteBranches.has(branchName);
  // ls-remote needs a remote to ask. Without origin it would only fail after the timeout.
  if (branchName !== "" && !issueBranchOrigin && originUrl !== null) {
    const ref = `refs/heads/${branchName}`;
    const remoteHeads = await git(rootPath, ["ls-remote", "--heads", "--", "origin", ref], LS_REMOTE_TIMEOUT_MS);
    issueBranchOrigin = (remoteHeads ?? "").split("\n").some((line) => line.split("\t")[1] === ref);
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
