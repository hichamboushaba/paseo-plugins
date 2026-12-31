import type { DiffFile, DiffHunk, DiffLine, LineSide } from "../../shared/contracts.js";
import type { Selection } from "./selection.js";
import { changedRanges } from "./highlight.js";

export type ViewerRow =
  | { kind: "hunk"; key: string; label: string }
  | { kind: "expand"; key: string; direction: "up" | "down"; startLine: number; endLine: number }
  | { kind: "line"; key: string; line: DiffLine; changed: [number, number][] }
  | { kind: "split"; key: string; left: DiffLine | null; right: DiffLine | null; leftChanged: [number, number][]; rightChanged: [number, number][] }
  | { kind: "composer"; key: string }
  | { kind: "thread"; key: string; threadId: string };

interface ThreadRef { id: string; side: LineSide; endLine: number }

function lastNewLine(hunk: DiffHunk): number {
  let last = hunk.newStart + hunk.newCount - 1;
  for (const line of hunk.lines) {
    if (line.newLine !== null && line.newLine > last) last = line.newLine;
  }
  return last;
}

function pairWordHighlights(lines: DiffLine[]): [number, number][][] {
  const changedByIndex: [number, number][][] = lines.map(() => []);
  let i = 0;
  while (i < lines.length) {
    if (lines[i].type !== "remove") {
      i++;
      continue;
    }
    let removeEnd = i;
    while (removeEnd < lines.length && lines[removeEnd].type === "remove") removeEnd++;
    let addEnd = removeEnd;
    while (addEnd < lines.length && lines[addEnd].type === "add") addEnd++;
    const pairs = Math.min(removeEnd - i, addEnd - removeEnd, 24);
    for (let p = 0; p < pairs; p++) {
      const removal = lines[i + p];
      const addition = lines[removeEnd + p];
      if (removal.text.length > 400 || addition.text.length > 400) continue;
      const ranges = changedRanges(removal.text, addition.text);
      changedByIndex[i + p] = ranges.before;
      changedByIndex[removeEnd + p] = ranges.after;
    }
    i = addEnd;
  }
  return changedByIndex;
}

function pushUnifiedHunk(rows: ViewerRow[], hunk: DiffHunk, hunkIndex: number): void {
  const changedByIndex = pairWordHighlights(hunk.lines);
  hunk.lines.forEach((line, index) => {
    rows.push({ kind: "line", key: `line:${hunkIndex}:${index}`, line, changed: changedByIndex[index] });
  });
}

function pushSplitHunk(rows: ViewerRow[], hunk: DiffHunk, hunkIndex: number): void {
  let seq = 0;
  const pushSplit = (left: DiffLine | null, right: DiffLine | null, leftChanged: [number, number][], rightChanged: [number, number][]): void => {
    rows.push({ kind: "split", key: `split:${hunkIndex}:${seq}`, left, right, leftChanged, rightChanged });
    seq++;
  };
  let i = 0;
  while (i < hunk.lines.length) {
    const line = hunk.lines[i];
    if (line.type === "context") {
      pushSplit(line, line, [], []);
      i++;
      continue;
    }
    if (line.type === "remove") {
      let removeEnd = i;
      while (removeEnd < hunk.lines.length && hunk.lines[removeEnd].type === "remove") removeEnd++;
      let addEnd = removeEnd;
      while (addEnd < hunk.lines.length && hunk.lines[addEnd].type === "add") addEnd++;
      const pairs = Math.min(removeEnd - i, addEnd - removeEnd, 24);
      for (let p = 0; p < pairs; p++) {
        const removal = hunk.lines[i + p];
        const addition = hunk.lines[removeEnd + p];
        let leftChanged: [number, number][] = [];
        let rightChanged: [number, number][] = [];
        if (removal.text.length <= 400 && addition.text.length <= 400) {
          const ranges = changedRanges(removal.text, addition.text);
          leftChanged = ranges.before;
          rightChanged = ranges.after;
        }
        pushSplit(removal, addition, leftChanged, rightChanged);
      }
      for (let r = i + pairs; r < removeEnd; r++) pushSplit(hunk.lines[r], null, [], []);
      for (let a = removeEnd + pairs; a < addEnd; a++) pushSplit(null, hunk.lines[a], [], []);
      i = addEnd;
      continue;
    }
    let addEnd = i;
    while (addEnd < hunk.lines.length && hunk.lines[addEnd].type === "add") addEnd++;
    for (let a = i; a < addEnd; a++) pushSplit(null, hunk.lines[a], [], []);
    i = addEnd;
  }
}

interface ExpandedEntry { line: number; text: string }

function expandedInRange(expanded: Record<number, string>, start: number, end: number): ExpandedEntry[] {
  const entries: ExpandedEntry[] = [];
  for (const [key, text] of Object.entries(expanded)) {
    const line = Number(key);
    if (Number.isInteger(line) && line >= start && line <= end) entries.push({ line, text });
  }
  entries.sort((a, b) => a.line - b.line);
  return entries;
}

function expandedAfter(expanded: Record<number, string>, after: number): ExpandedEntry[] {
  const entries: ExpandedEntry[] = [];
  for (const [key, text] of Object.entries(expanded)) {
    const line = Number(key);
    if (Number.isInteger(line) && line > after) entries.push({ line, text });
  }
  entries.sort((a, b) => a.line - b.line);
  return entries;
}

function syntheticRow(key: string, entry: ExpandedEntry, offset: number, view: "unified" | "split"): ViewerRow {
  const diffLine: DiffLine = { type: "context", oldLine: entry.line + offset, newLine: entry.line, text: entry.text };
  if (view === "split") {
    return { kind: "split", key, left: diffLine, right: diffLine, leftChanged: [], rightChanged: [] };
  }
  return {
    kind: "line",
    key,
    line: diffLine,
    changed: [],
  };
}

function emitPreHunkGap(
  rows: ViewerRow[],
  expanded: Record<number, string>,
  gapStart: number,
  gapEnd: number,
  hunk: DiffHunk,
  hunkIndex: number,
  view: "unified" | "split",
): void {
  if (gapStart > gapEnd) return;
  const entries = expandedInRange(expanded, gapStart, gapEnd);
  const expandedLines = new Set(entries.map((entry) => entry.line));
  const offset = hunk.oldStart - hunk.newStart;
  entries.forEach((entry) => {
    rows.push(syntheticRow(`expanded:${hunkIndex}:${entry.line}`, entry, offset, view));
  });
  const hidden: number[] = [];
  for (let n = gapStart; n <= gapEnd; n++) {
    if (!expandedLines.has(n)) hidden.push(n);
  }
  if (hidden.length === 0) return;
  const taken = hidden.slice(Math.max(0, hidden.length - 30));
  rows.push({
    kind: "expand",
    key: `expand:up:${hunkIndex}:${taken[0]}`,
    direction: "up",
    startLine: taken[0],
    endLine: taken[taken.length - 1],
  });
}

function emitTrailing(
  rows: ViewerRow[],
  file: DiffFile,
  expanded: Record<number, string>,
  view: "unified" | "split",
): void {
  if (file.hunks.length === 0 || file.status === "deleted") return;
  const lastHunk = file.hunks[file.hunks.length - 1];
  const lastNew = lastNewLine(lastHunk);
  const offset = lastHunk.oldStart - lastHunk.newStart;
  const entries = expandedAfter(expanded, lastNew);
  entries.forEach((entry) => {
    rows.push(syntheticRow(`expanded:trailing:${entry.line}`, entry, offset, view));
  });
  const start = entries.length > 0 ? entries[entries.length - 1].line + 1 : lastNew + 1;
  rows.push({
    kind: "expand",
    key: `expand:down:trailing:${start}`,
    direction: "down",
    startLine: start,
    endLine: start + 29,
  });
}

function rowLineNumber(row: ViewerRow, side: LineSide): number | null {
  if (row.kind === "line") {
    const value = side === "old" ? row.line.oldLine : row.line.newLine;
    return value;
  }
  if (row.kind === "split") {
    const value = side === "old" ? row.left?.oldLine ?? null : row.right?.newLine ?? null;
    return value;
  }
  return null;
}

export function buildRows(input: {
  file: DiffFile;
  view: "unified" | "split";
  expanded: Record<number, string>;
  threads: { id: string; side: LineSide; endLine: number }[];
  selection: Selection | null;
  showComposer?: boolean;
}): ViewerRow[] {
  const { file, view, expanded, threads, selection, showComposer = true } = input;
  const base: ViewerRow[] = [];
  let prevEnd: number | null = null;
  file.hunks.forEach((hunk, hunkIndex) => {
    const gapStart = prevEnd === null ? 1 : prevEnd + 1;
    emitPreHunkGap(base, expanded, gapStart, hunk.newStart - 1, hunk, hunkIndex, view);
    base.push({
      kind: "hunk",
      key: `hunk:${hunkIndex}`,
      label: `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`,
    });
    if (view === "unified") pushUnifiedHunk(base, hunk, hunkIndex);
    else pushSplitHunk(base, hunk, hunkIndex);
    prevEnd = lastNewLine(hunk);
  });
  emitTrailing(base, file, expanded, view);

  const composerTarget =
    showComposer && selection !== null && selection.path === file.path
      ? { side: selection.side, line: Math.max(selection.from, selection.to) }
      : null;
  const result: ViewerRow[] = [];
  let composerInserted = false;
  base.forEach((row) => {
    result.push(row);
    if (composerTarget !== null && !composerInserted && rowLineNumber(row, composerTarget.side) === composerTarget.line) {
      result.push({ kind: "composer", key: "composer" });
      composerInserted = true;
    }
    threads.forEach((thread) => {
      if (rowLineNumber(row, thread.side) === thread.endLine) {
        result.push({ kind: "thread", key: `thread:${thread.id}`, threadId: thread.id });
      }
    });
  });
  return result;
}
