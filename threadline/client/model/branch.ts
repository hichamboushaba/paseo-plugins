export function visibleBranchName(branch: string | null): string | null {
  const trimmed = branch?.trim() ?? "";
  return trimmed.length === 0 || trimmed === "HEAD" ? null : trimmed;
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
