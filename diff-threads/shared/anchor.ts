import type { Anchor, DiffFile, DiffHunk, DiffScope, LineSide } from "./contracts.js";

export type Placement =
  | { kind: "here"; startLine: number; endLine: number; movedFrom: string | null }
  | { kind: "other" }
  | { kind: "outdated" };

export function formatLines(start: number, end: number): string {
  return start === end ? `L${start}` : `L${start}\u2013L${end}`;
}

export function scopeLabel(scope: DiffScope): string {
  if (scope.kind === "uncommitted") return "Uncommitted";
  if (scope.kind === "base") return "Branch";
  return scope.sha.slice(0, 7);
}

export function sideLines(file: DiffFile, side: LineSide): { line: number; text: string }[] {
  const result: { line: number; text: string }[] = [];
  for (const hunk of file.hunks) {
    for (const entry of hunk.lines) {
      const line = side === "old" ? entry.oldLine : entry.newLine;
      if (line !== null) {
        result.push({ line, text: entry.text });
      }
    }
  }
  return result;
}

function collectTexts(
  entries: { line: number; text: string }[],
  from: number,
  to: number,
): string[] {
  const result: string[] = [];
  for (let i = from; i < to; i++) {
    result.push(entries[i].text);
  }
  return result;
}

function findOriginalHunk(
  file: DiffFile,
  side: LineSide,
  startLine: number,
  endLine: number,
): DiffHunk | null {
  let firstOverlap: DiffHunk | null = null;
  for (const hunk of file.hunks) {
    let hasOverlap = false;
    for (const entry of hunk.lines) {
      const line = side === "old" ? entry.oldLine : entry.newLine;
      if (line === null) continue;
      if (line === startLine) return hunk;
      if (line >= startLine && line <= endLine) {
        hasOverlap = true;
      }
    }
    if (hasOverlap && firstOverlap === null) {
      firstOverlap = hunk;
    }
  }
  return firstOverlap;
}

export function buildAnchor(
  file: DiffFile,
  scope: DiffScope,
  side: LineSide,
  start: number,
  end: number,
): Anchor | null {
  const startLine = Math.min(start, end);
  const endLine = Math.max(start, end);
  const all = sideLines(file, side);

  let firstIdx = -1;
  let lastIdx = -1;
  for (let i = 0; i < all.length; i++) {
    const line = all[i].line;
    if (line >= startLine && line <= endLine) {
      if (firstIdx === -1) firstIdx = i;
      lastIdx = i;
    }
  }
  if (firstIdx === -1) return null;

  const originalHunk = findOriginalHunk(file, side, startLine, endLine);
  if (originalHunk === null) return null;

  return {
    scope,
    path: file.path,
    side,
    startLine: all[firstIdx].line,
    endLine: all[lastIdx].line,
    lines: collectTexts(all, firstIdx, lastIdx + 1),
    contextBefore: collectTexts(all, Math.max(0, firstIdx - 3), firstIdx),
    contextAfter: collectTexts(all, lastIdx + 1, Math.min(all.length, lastIdx + 4)),
    originalHunk,
  };
}

function sameText(a: string, b: string, trimmed: boolean): boolean {
  return trimmed ? a.trim() === b.trim() : a === b;
}

function isSameScope(a: DiffScope, b: DiffScope): boolean {
  if (a.kind !== b.kind) return false;
  if (b.kind !== "commit") return true;
  return a.kind === "commit" && a.sha === b.sha;
}

function findMatchingFile(files: DiffFile[], anchorPath: string): DiffFile | null {
  for (const file of files) {
    if (file.path === anchorPath || file.oldPath === anchorPath) {
      return file;
    }
  }
  return null;
}

function countContextMatches(
  lines: { line: number; text: string }[],
  startIdx: number,
  targetLen: number,
  before: string[],
  after: string[],
  trimmed: boolean,
): number {
  let matches = 0;
  for (let k = 0; k < before.length; k++) {
    const idx = startIdx - before.length + k;
    if (idx >= 0 && sameText(lines[idx].text, before[k], trimmed)) {
      matches++;
    }
  }
  for (let k = 0; k < after.length; k++) {
    const idx = startIdx + targetLen + k;
    if (idx < lines.length && sameText(lines[idx].text, after[k], trimmed)) {
      matches++;
    }
  }
  return matches;
}

function matchPass(
  anchor: Anchor,
  lines: { line: number; text: string }[],
  sameScope: boolean,
  trimmed: boolean,
): Placement | null {
  const len = anchor.lines.length;
  let bestStart = 0;
  let bestEnd = 0;
  let bestContext = -1;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i <= lines.length - len; i++) {
    let matched = true;
    for (let j = 0; j < len; j++) {
      if (!sameText(lines[i + j].text, anchor.lines[j], trimmed)) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;

    const contextMatches = countContextMatches(
      lines,
      i,
      len,
      anchor.contextBefore,
      anchor.contextAfter,
      trimmed,
    );
    if (!sameScope && contextMatches < 1) continue;

    const candStart = lines[i].line;
    const candEnd = lines[i + len - 1].line;
    if (candStart === anchor.startLine && candEnd === anchor.endLine) {
      return { kind: "here", startLine: candStart, endLine: candEnd, movedFrom: null };
    }

    const distance = Math.abs(candStart - anchor.startLine);
    if (
      contextMatches > bestContext ||
      (contextMatches === bestContext && distance < bestDistance)
    ) {
      bestStart = candStart;
      bestEnd = candEnd;
      bestContext = contextMatches;
      bestDistance = distance;
    }
  }

  if (bestContext === -1) return null;
  return {
    kind: "here",
    startLine: bestStart,
    endLine: bestEnd,
    movedFrom: formatLines(anchor.startLine, anchor.endLine),
  };
}

export function placeThread(anchor: Anchor, scope: DiffScope, files: DiffFile[]): Placement {
  const sameScope = isSameScope(anchor.scope, scope);
  const file = findMatchingFile(files, anchor.path);
  if (file === null || file.content !== "text") {
    return sameScope ? { kind: "outdated" } : { kind: "other" };
  }

  const lines = sideLines(file, anchor.side);
  if (anchor.lines.length === 0 || lines.length < anchor.lines.length) {
    return sameScope ? { kind: "outdated" } : { kind: "other" };
  }

  const exact = matchPass(anchor, lines, sameScope, false);
  if (exact !== null) return exact;

  const trimmed = matchPass(anchor, lines, sameScope, true);
  if (trimmed !== null) return trimmed;

  return sameScope ? { kind: "outdated" } : { kind: "other" };
}
