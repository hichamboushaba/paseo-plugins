import type { Anchor, DiffFile, DiffLine } from "../../shared/contracts.js";

const MAX_CONTEXT_LINES = 200;
const PATCH_CONTEXT_LINES = 3;

/** Whether the last hunk already reaches the end of the file, so there is nothing below to expand. */
export function reachesEndOfFile(file: DiffFile): boolean {
  if (file.status !== "modified" && file.status !== "renamed") return true;
  const last = file.hunks[file.hunks.length - 1];
  if (last === undefined) return true;
  let trailing = 0;
  for (let i = last.lines.length - 1; i >= 0 && last.lines[i].type === "context"; i--) trailing++;
  return trailing < PATCH_CONTEXT_LINES;
}

/**
 * The hidden lines to load so a thread anchored on expanded context can be placed again. Each range
 * reaches the hunk next to it, because the viewer only offers to expand from a hunk's edge.
 */
export function contextRangesForAnchor(
  file: DiffFile,
  anchor: Anchor,
): { startLine: number; endLine: number }[] {
  if (anchor.side !== "new" || file.content !== "text") return [];
  const from = Math.max(1, anchor.startLine - PATCH_CONTEXT_LINES);
  const to = anchor.endLine + PATCH_CONTEXT_LINES;
  const ranges: { startLine: number; endLine: number }[] = [];
  let gapStart = 1;
  for (const hunk of file.hunks) {
    const gapEnd = hunk.newStart - 1;
    if (anchor.startLine <= gapEnd && anchor.endLine >= gapStart) {
      ranges.push({ startLine: Math.max(gapStart, from), endLine: gapEnd });
    }
    gapStart = Math.max(gapStart, hunk.newStart + hunk.newCount);
  }
  if (file.hunks.length > 0 && anchor.endLine >= gapStart && !reachesEndOfFile(file)) {
    ranges.push({ startLine: gapStart, endLine: to });
  }
  return ranges.filter((range) => range.endLine - range.startLine < MAX_CONTEXT_LINES);
}

function sameLine(a: DiffLine, b: DiffLine): boolean {
  return a.type === b.type && a.oldLine === b.oldLine && a.newLine === b.newLine && a.text === b.text;
}

function sameFile(a: DiffFile, b: DiffFile): boolean {
  return (
    a.oldPath === b.oldPath &&
    a.status === b.status &&
    a.content === b.content &&
    a.additions === b.additions &&
    a.deletions === b.deletions &&
    a.hunks.length === b.hunks.length &&
    a.hunks.every((hunk, index) => {
      const other = b.hunks[index];
      return (
        hunk.lines.length === other.lines.length &&
        hunk.lines.every((line, lineIndex) => sameLine(line, other.lines[lineIndex]))
      );
    })
  );
}

/** Keeps the object of every unchanged file across a refetch, so its expansions stay valid. */
export function reuseUnchangedFiles(previous: DiffFile[], next: DiffFile[]): DiffFile[] {
  const byPath = new Map(previous.map((file) => [file.path, file]));
  const merged = next.map((file) => {
    const old = byPath.get(file.path);
    return old !== undefined && sameFile(old, file) ? old : file;
  });
  const unchanged = merged.length === previous.length && merged.every((file, index) => file === previous[index]);
  return unchanged ? previous : merged;
}
