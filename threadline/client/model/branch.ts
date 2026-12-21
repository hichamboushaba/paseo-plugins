import type { Workspace } from "./types.js";

const DEFAULT_BRANCH_NAMES = new Set(["main", "master", "trunk"]);

export function simplifyForBranchMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function visibleBranchName(
  workspace: Pick<Workspace, "branch" | "kind">,
  visibleTitle: string,
): string | null {
  if (workspace.branch === null) return null;
  const trimmed = workspace.branch.trim();
  if (trimmed.length === 0 || trimmed === "HEAD") return null;
  if (workspace.kind !== "worktree" && DEFAULT_BRANCH_NAMES.has(trimmed.toLowerCase())) {
    return null;
  }
  const simplifiedBranch = simplifyForBranchMatch(trimmed);
  if (simplifiedBranch.length > 0 && simplifiedBranch === simplifyForBranchMatch(visibleTitle)) {
    return null;
  }
  return trimmed;
}

export function splitBranchForMiddleTruncation(
  branch: string,
  tailLength = 12,
): { head: string; tail: string } | null {
  if (branch.length <= tailLength + 6) return null;
  return {
    head: branch.slice(0, branch.length - tailLength),
    tail: branch.slice(branch.length - tailLength),
  };
}
