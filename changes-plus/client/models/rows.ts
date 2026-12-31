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

export type DocumentRow =
  | { kind: "file-header"; key: string; path: string; file: DiffFile; collapsed: boolean; threadCount: number; outdatedCount: number }
  | { kind: "file-notice"; key: string; path: string; content: "binary" | "too_large" | "truncated" }
  | { kind: "outdated-thread"; key: string; path: string; threadId: string }
  | { kind: "hunk"; key: string; path: string; label: string; expandUp?: { direction: "up"; startLine: number; endLine: number } }
  | { kind: "expand"; key: string; path: string; direction: "up" | "down"; startLine: number; endLine: number }
  | { kind: "line"; key: string; path: string; line: DiffLine; changed: [number, number][] }
  | { kind: "split"; key: string; path: string; left: DiffLine | null; right: DiffLine | null; leftChanged: [number, number][]; rightChanged: [number, number][] }
  | { kind: "composer"; key: string; path: string }
  | { kind: "thread"; key: string; path: string; threadId: string };

interface ThreadRef { id: string; side: LineSide; endLine: number }

function isFullWidthSplitFile(file: DiffFile, view: "unified" | "split"): boolean {
  return (
    view === "split" &&
    (file.status === "added" || file.status === "untracked" || file.status === "deleted")
  );
}

export function lastNewLine(hunk: DiffHunk): number {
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

export interface ExpandedEntry { line: number; text: string }

export function sortedExpandedEntries(expanded: Record<number, string> | undefined): ExpandedEntry[] {
  if (expanded === undefined) return [];
  const entries: ExpandedEntry[] = [];
  for (const [key, text] of Object.entries(expanded)) {
    const line = Number(key);
    if (Number.isInteger(line)) entries.push({ line, text });
  }
  entries.sort((a, b) => a.line - b.line);
  return entries;
}

function expandedInRange(expanded: Record<number, string>, start: number, end: number): ExpandedEntry[] {
  return sortedExpandedEntries(expanded).filter((entry) => entry.line >= start && entry.line <= end);
}

function expandedAfter(expanded: Record<number, string>, after: number): ExpandedEntry[] {
  return expandedInRange(expanded, after + 1, Infinity);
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

interface PreHunkGap {
  before: ViewerRow[];
  expand: Extract<ViewerRow, { kind: "expand" }> | null;
  after: ViewerRow[];
}

function computePreHunkGap(
  expanded: Record<number, string>,
  gapStart: number,
  gapEnd: number,
  hunk: DiffHunk,
  hunkIndex: number,
  view: "unified" | "split",
): PreHunkGap {
  if (gapStart > gapEnd) return { before: [], expand: null, after: [] };
  const entries = expandedInRange(expanded, gapStart, gapEnd);
  const expandedLines = new Set(entries.map((entry) => entry.line));
  const offset = hunk.oldStart - hunk.newStart;
  const hidden: number[] = [];
  for (let n = gapStart; n <= gapEnd; n++) {
    if (!expandedLines.has(n)) hidden.push(n);
  }
  if (hidden.length === 0) {
    return {
      before: entries.map((entry) => syntheticRow(`expanded:${hunkIndex}:${entry.line}`, entry, offset, view)),
      expand: null,
      after: [],
    };
  }
  const taken = hidden.slice(Math.max(0, hidden.length - 30));
  const splitPoint = taken[0];
  const before: ViewerRow[] = [];
  const after: ViewerRow[] = [];
  entries.forEach((entry) => {
    const row = syntheticRow(`expanded:${hunkIndex}:${entry.line}`, entry, offset, view);
    if (entry.line < splitPoint) before.push(row);
    else after.push(row);
  });
  return {
    before,
    expand: {
      kind: "expand",
      key: `expand:up:${hunkIndex}:${taken[0]}`,
      direction: "up",
      startLine: taken[0],
      endLine: taken[taken.length - 1],
    },
    after,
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
  const gap = computePreHunkGap(expanded, gapStart, gapEnd, hunk, hunkIndex, view);
  rows.push(...gap.before);
  if (gap.expand !== null) rows.push(gap.expand);
  rows.push(...gap.after);
}

function emitTrailing(
  rows: ViewerRow[],
  file: DiffFile,
  expanded: Record<number, string>,
  view: "unified" | "split",
  endOfFile?: boolean,
): void {
  if (file.hunks.length === 0 || file.status === "deleted") return;
  const lastHunk = file.hunks[file.hunks.length - 1];
  const lastNew = lastNewLine(lastHunk);
  const offset = lastHunk.oldStart - lastHunk.newStart;
  const entries = expandedAfter(expanded, lastNew);
  entries.forEach((entry) => {
    rows.push(syntheticRow(`expanded:trailing:${entry.line}`, entry, offset, view));
  });
  if (endOfFile) return;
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
  threads: ThreadRef[];
  selection: Selection | null;
  showComposer?: boolean;
  endOfFile?: boolean;
}): ViewerRow[] {
  const { file, view, expanded, threads, selection, showComposer = true, endOfFile } = input;
  const effectiveView: "unified" | "split" = isFullWidthSplitFile(file, view) ? "unified" : view;
  const base: ViewerRow[] = [];
  let prevEnd: number | null = null;
  file.hunks.forEach((hunk, hunkIndex) => {
    const gapStart = prevEnd === null ? 1 : prevEnd + 1;
    emitPreHunkGap(base, expanded, gapStart, hunk.newStart - 1, hunk, hunkIndex, effectiveView);
    base.push({
      kind: "hunk",
      key: `hunk:${hunkIndex}`,
      label: `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`,
    });
    if (effectiveView === "unified") pushUnifiedHunk(base, hunk, hunkIndex);
    else pushSplitHunk(base, hunk, hunkIndex);
    prevEnd = lastNewLine(hunk);
  });
  emitTrailing(base, file, expanded, effectiveView, endOfFile);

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

function prefixRow(path: string, row: ViewerRow): DocumentRow {
  const key = `${path}:${row.key}`;
  switch (row.kind) {
    case "hunk":
      return { kind: "hunk", key, path, label: row.label };
    case "expand":
      return { kind: "expand", key, path, direction: row.direction, startLine: row.startLine, endLine: row.endLine };
    case "line":
      return { kind: "line", key, path, line: row.line, changed: row.changed };
    case "split":
      return { kind: "split", key, path, left: row.left, right: row.right, leftChanged: row.leftChanged, rightChanged: row.rightChanged };
    case "composer":
      return { kind: "composer", key, path };
    case "thread":
      return { kind: "thread", key, path, threadId: row.threadId };
  }
}

export function buildDocumentRows(input: {
  files: DiffFile[];
  collapsedFiles: ReadonlySet<string>;
  view: "unified" | "split";
  expandedByPath: Record<string, Record<number, string>>;
  eofByPath: Record<string, boolean>;
  placedThreadsByPath: Record<string, ThreadRef[]>;
  outdatedThreadsByPath: Record<string, string[]>;
  openThreadCountsByPath: Record<string, number>;
  selection: Selection | null;
  showComposer?: boolean;
}): DocumentRow[] {
  const {
    files,
    collapsedFiles,
    view,
    expandedByPath,
    eofByPath,
    placedThreadsByPath,
    outdatedThreadsByPath,
    openThreadCountsByPath,
    selection,
    showComposer = true,
  } = input;

  const rows: DocumentRow[] = [];
  for (const file of files) {
    const collapsed = collapsedFiles.has(file.path);
    const outdatedIds = outdatedThreadsByPath[file.path] ?? [];
    rows.push({
      kind: "file-header",
      key: `file:${file.path}`,
      path: file.path,
      file,
      collapsed,
      threadCount: openThreadCountsByPath[file.path] ?? 0,
      outdatedCount: outdatedIds.length,
    });
    if (collapsed) continue;

    for (const threadId of outdatedIds) {
      rows.push({
        kind: "outdated-thread",
        key: `${file.path}:outdated:${threadId}`,
        path: file.path,
        threadId,
      });
    }

    if (file.content !== "text") {
      rows.push({
        kind: "file-notice",
        key: `${file.path}:notice`,
        path: file.path,
        content: file.content,
      });
      continue;
    }

    const effectiveView: "unified" | "split" = isFullWidthSplitFile(file, view) ? "unified" : view;
    const expanded = expandedByPath[file.path] ?? {};
    const threads = placedThreadsByPath[file.path] ?? [];
    const endOfFile = eofByPath[file.path] ?? false;

    const base: DocumentRow[] = [];
    let prevEnd: number | null = null;
    file.hunks.forEach((hunk, hunkIndex) => {
      const gapStart = prevEnd === null ? 1 : prevEnd + 1;
      const gap = computePreHunkGap(expanded, gapStart, hunk.newStart - 1, hunk, hunkIndex, effectiveView);
      const hunkLabel = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`;
      for (const item of gap.before) base.push(prefixRow(file.path, item));

      let expandUp: { direction: "up"; startLine: number; endLine: number } | undefined;
      if (gap.expand !== null) {
        if (gap.after.length > 0) {
          base.push(prefixRow(file.path, gap.expand));
          for (const item of gap.after) base.push(prefixRow(file.path, item));
        } else {
          expandUp = {
            direction: "up",
            startLine: gap.expand.startLine,
            endLine: gap.expand.endLine,
          };
        }
      }

      base.push({
        kind: "hunk",
        key: `${file.path}:hunk:${hunkIndex}`,
        path: file.path,
        label: hunkLabel,
        ...(expandUp ? { expandUp } : {}),
      });

      const hunkBody: ViewerRow[] = [];
      if (effectiveView === "unified") pushUnifiedHunk(hunkBody, hunk, hunkIndex);
      else pushSplitHunk(hunkBody, hunk, hunkIndex);
      for (const item of hunkBody) base.push(prefixRow(file.path, item));
      prevEnd = lastNewLine(hunk);
    });

    const trailing: ViewerRow[] = [];
    emitTrailing(trailing, file, expanded, effectiveView, endOfFile);
    for (const item of trailing) base.push(prefixRow(file.path, item));

    const composerTarget =
      showComposer && selection !== null && selection.path === file.path
        ? { side: selection.side, line: Math.max(selection.from, selection.to) }
        : null;
    let composerInserted = false;
    for (const row of base) {
      rows.push(row);
      const lineNum =
        row.kind === "line" || row.kind === "split"
          ? rowLineNumber(row, composerTarget?.side ?? "new")
          : null;
      if (composerTarget !== null && !composerInserted && lineNum === composerTarget.line) {
        rows.push({ kind: "composer", key: `${file.path}:composer`, path: file.path });
        composerInserted = true;
      }
      for (const thread of threads) {
        const threadLineNum =
          row.kind === "line" || row.kind === "split"
            ? rowLineNumber(row, thread.side)
            : null;
        if (threadLineNum === thread.endLine) {
          rows.push({ kind: "thread", key: `${file.path}:thread:${thread.id}`, path: file.path, threadId: thread.id });
        }
      }
    }
  }
  return rows;
}

export function fileHeaderIndices(rows: DocumentRow[]): number[] {
  const indices: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind === "file-header") indices.push(i);
  }
  return indices;
}

function sameLine(a: DiffLine | null, b: DiffLine | null): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.type === b.type && a.oldLine === b.oldLine && a.newLine === b.newLine && a.text === b.text;
}

function sameRanges(a: [number, number][], b: [number, number][]): boolean {
  return a.length === b.length && a.every((range, index) => range[0] === b[index][0] && range[1] === b[index][1]);
}

/** Whether two builds of a row draw the same thing, so a memoized row can skip rendering. */
export function sameCodeRow(a: DocumentRow, b: DocumentRow): boolean {
  if (a === b) return true;
  if (a.key !== b.key) return false;
  if (a.kind === "line" && b.kind === "line") {
    return sameLine(a.line, b.line) && sameRanges(a.changed, b.changed);
  }
  if (a.kind === "split" && b.kind === "split") {
    return (
      sameLine(a.left, b.left) &&
      sameLine(a.right, b.right) &&
      sameRanges(a.leftChanged, b.leftChanged) &&
      sameRanges(a.rightChanged, b.rightChanged)
    );
  }
  if (a.kind === "hunk" && b.kind === "hunk") {
    return (
      a.label === b.label &&
      a.expandUp?.startLine === b.expandUp?.startLine &&
      a.expandUp?.endLine === b.expandUp?.endLine
    );
  }
  if (a.kind === "expand" && b.kind === "expand") {
    return a.startLine === b.startLine && a.endLine === b.endLine;
  }
  return false;
}
