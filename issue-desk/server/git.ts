import { execCommand } from "@getpaseo/plugin/server";
import type { LinkedPr, ProjectGitInfo } from "../shared/types.js";

const GIT_TIMEOUT_MS = 5000;
const LS_REMOTE_TIMEOUT_MS = 4000;
const ORIGIN_CACHE_TTL_MS = 60_000;

const originCache = new Map<string, { repo: string | null; expiresAt: number }>();
const originInFlight = new Map<string, Promise<string | null>>();

/** Runs git with argv (never a shell). Returns trimmed stdout, or null when git fails. */
async function git(cwd: string, args: string[], timeout = GIT_TIMEOUT_MS): Promise<string | null> {
  try {
    const { stdout } = await execCommand("git", args, {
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

async function readOriginRepo(rootPath: string, useCache = true): Promise<string | null> {
  if (useCache) {
    const cached = originCache.get(rootPath);
    if (cached && cached.expiresAt > Date.now()) return cached.repo;
    const pending = originInFlight.get(rootPath);
    if (pending) return pending;
  }
  const load = (async () => {
    const originUrl = await git(rootPath, ["remote", "get-url", "origin"]);
    const repo = originUrl ? parseGitHubRepoFromRemote(originUrl) : null;
    if (useCache) {
      originCache.set(rootPath, { repo, expiresAt: Date.now() + ORIGIN_CACHE_TTL_MS });
    }
    return repo;
  })();
  if (!useCache) return load;
  const tracked = load.finally(() => {
    if (originInFlight.get(rootPath) === tracked) originInFlight.delete(rootPath);
  });
  originInFlight.set(rootPath, tracked);
  return tracked;
}

export async function discoverProjectGitHubRepos(
  projects: readonly { id: string; rootPath: string }[],
  options: { useCache?: boolean } = {},
): Promise<{ projectId: string; repo: string }[]> {
  const entries = await Promise.all(
    projects.map(async (project) => {
      const repo = await readOriginRepo(project.rootPath, options.useCache ?? true);
      return repo ? { projectId: project.id, repo } : null;
    }),
  );
  return entries.filter((entry): entry is { projectId: string; repo: string } => entry !== null);
}

function pickLinkedPr(
  linkedPrs: readonly LinkedPr[],
  originRepo: string | null,
  canonicalRepo?: string | null,
): LinkedPr | null {
  const accepted = new Set(
    [originRepo, canonicalRepo].map((r) => r?.trim().toLowerCase()).filter((r): r is string => Boolean(r)),
  );
  if (accepted.size === 0) return null;
  const candidates = linkedPrs.filter((pr) => pr.repo !== null && accepted.has(pr.repo.toLowerCase()));
  const isClosed = (pr: LinkedPr) => ["merged", "closed"].includes(pr.status?.toLowerCase() ?? "");
  return candidates.find((pr) => !isClosed(pr)) ?? candidates[0] ?? null;
}

export async function inspectProjectGit(input: {
  rootPath: string;
  branchName: string;
  linkedPrs: readonly LinkedPr[];
  canonicalRepo?: string | null;
}): Promise<ProjectGitInfo> {
  const { rootPath, branchName, linkedPrs, canonicalRepo } = input;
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

  // Full ref names, so a local branch called origin/x or a tag with the same name cannot be mistaken for another ref.
  const [originUrl, refNames, originHead] = await Promise.all([
    git(rootPath, ["remote", "get-url", "origin"]),
    git(rootPath, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]),
    git(rootPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
  ]);
  const originRepo = originUrl ? parseGitHubRepoFromRemote(originUrl) : null;

  const localBranches = new Set<string>();
  const remoteBranches = new Set<string>();
  for (const line of (refNames ?? "").split("\n")) {
    const ref = line.trim();
    if (ref.startsWith("refs/heads/")) localBranches.add(ref.slice("refs/heads/".length));
    else if (ref.startsWith("refs/remotes/origin/") && ref !== "refs/remotes/origin/HEAD") {
      remoteBranches.add(ref.slice("refs/remotes/origin/".length));
    }
  }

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
    matchedPr: pickLinkedPr(linkedPrs, originRepo, canonicalRepo),
  };
}

export async function matchProjectsToRepos(input: {
  prRepos: readonly string[];
  issueRepo: string | null;
  projects: readonly { id: string; rootPath: string }[];
  /** Optional map of lowercased local origin -> canonical owner/repo (handles renames and forks). */
  originToCanonical?: Readonly<Record<string, string>>;
}): Promise<{ prMatchedProjectIds: string[]; issueRepoMatchedProjectIds: string[] }> {
  const wantedPrs = new Set(input.prRepos.map((repo) => repo.trim().toLowerCase()).filter(Boolean));
  const wantedIssue = input.issueRepo?.trim().toLowerCase() || null;
  const canonicalMap = input.originToCanonical ?? {};

  const discovered = await discoverProjectGitHubRepos(input.projects);
  const prMatchedProjectIds: string[] = [];
  const issueRepoMatchedProjectIds: string[] = [];

  for (const entry of discovered) {
    const origin = entry.repo.toLowerCase();
    const canonical = canonicalMap[origin]?.toLowerCase() ?? origin;
    if (wantedPrs.has(origin) || wantedPrs.has(canonical)) {
      prMatchedProjectIds.push(entry.projectId);
    }
    if (wantedIssue && (origin === wantedIssue || canonical === wantedIssue)) {
      issueRepoMatchedProjectIds.push(entry.projectId);
    }
  }

  return { prMatchedProjectIds, issueRepoMatchedProjectIds };
}
