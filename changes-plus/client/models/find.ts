import type { DiffFile, DiffHunk, LineSide } from "../../shared/contracts.js";
import type { Span, TokenKind } from "./highlight.js";

export interface FindMatch {
  index: number;
  path: string;
  side: LineSide;
  line: number;
  start: number;
  end: number;
}

export interface LineFindRange {
  start: number;
  end: number;
  active: boolean;
}

export interface FindSpan {
  text: string;
  kind: TokenKind;
  changed: boolean;
  find: "none" | "match" | "active";
}

function lastNewLine(hunk: DiffHunk): number {
  let last = hunk.newStart + hunk.newCount - 1;
  for (const line of hunk.lines) {
    if (line.newLine !== null && line.newLine > last) last = line.newLine;
  }
  return last;
}

function expandedLinesInRange(expanded: Record<number, string>, start: number, end: number): { line: number; text: string }[] {
  if (start > end) return [];
  const entries: { line: number; text: string }[] = [];
  for (const [key, text] of Object.entries(expanded)) {
    const line = Number(key);
    if (Number.isInteger(line) && line >= start && line <= end) entries.push({ line, text });
  }
  entries.sort((a, b) => a.line - b.line);
  return entries;
}

function expandedLinesAfter(expanded: Record<number, string>, after: number): { line: number; text: string }[] {
  const entries: { line: number; text: string }[] = [];
  for (const [key, text] of Object.entries(expanded)) {
    const line = Number(key);
    if (Number.isInteger(line) && line > after) entries.push({ line, text });
  }
  entries.sort((a, b) => a.line - b.line);
  return entries;
}

function scanText(
  matches: FindMatch[],
  path: string,
  side: LineSide,
  line: number,
  text: string,
  needle: string,
): void {
  const haystack = text.toLowerCase();
  let from = 0;
  let found = haystack.indexOf(needle, from);
  while (found !== -1) {
    matches.push({
      index: matches.length,
      path,
      side,
      line,
      start: found,
      end: found + needle.length,
    });
    from = found + needle.length;
    found = haystack.indexOf(needle, from);
  }
}

export function findDiffMatches(
  files: DiffFile[],
  expandedByPath: Record<string, Record<number, string>>,
  query: string,
): FindMatch[] {
  if (query.length === 0) return [];
  const needle = query.toLowerCase();
  const matches: FindMatch[] = [];

  for (const file of files) {
    if (file.content !== "text") continue;
    const expanded = expandedByPath[file.path] ?? {};
    let prevEnd: number | null = null;

    for (const hunk of file.hunks) {
      const gapStart = prevEnd === null ? 1 : prevEnd + 1;
      for (const entry of expandedLinesInRange(expanded, gapStart, hunk.newStart - 1)) {
        scanText(matches, file.path, "new", entry.line, entry.text, needle);
      }
      for (const line of hunk.lines) {
        const side: LineSide = line.newLine === null ? "old" : "new";
        const lineNumber = side === "old" ? line.oldLine : line.newLine;
        if (lineNumber !== null) {
          scanText(matches, file.path, side, lineNumber, line.text, needle);
        }
      }
      prevEnd = lastNewLine(hunk);
    }

    if (file.hunks.length > 0 && file.status !== "deleted" && prevEnd !== null) {
      for (const entry of expandedLinesAfter(expanded, prevEnd)) {
        scanText(matches, file.path, "new", entry.line, entry.text, needle);
      }
    }
  }

  return matches;
}

export function findLineKey(path: string, side: LineSide, line: number): string {
  return `${path}\0${side}\0${line}`;
}

export function indexMatchesByLine(matches: FindMatch[], activeIndex: number): Map<string, LineFindRange[]> {
  const byLine = new Map<string, LineFindRange[]>();
  for (const match of matches) {
    const key = findLineKey(match.path, match.side, match.line);
    const list = byLine.get(key);
    const range: LineFindRange = { start: match.start, end: match.end, active: match.index === activeIndex };
    if (list === undefined) byLine.set(key, [range]);
    else list.push(range);
  }
  return byLine;
}

export function sameFindRanges(a: LineFindRange[] | undefined, b: LineFindRange[] | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].start !== b[i].start || a[i].end !== b[i].end || a[i].active !== b[i].active) return false;
  }
  return true;
}

export function applyFindHighlights(spans: Span[], ranges: LineFindRange[] | undefined): FindSpan[] {
  if (ranges === undefined || ranges.length === 0) {
    return spans.map((span) => ({ text: span.text, kind: span.kind, changed: span.changed, find: "none" }));
  }
  const result: FindSpan[] = [];
  let offset = 0;
  for (const span of spans) {
    let cursor = 0;
    for (const range of ranges) {
      const localStart = Math.max(0, range.start - offset);
      const localEnd = Math.min(span.text.length, range.end - offset);
      if (localEnd <= cursor || localStart >= span.text.length) continue;
      if (localStart > cursor) {
        result.push({ text: span.text.slice(cursor, localStart), kind: span.kind, changed: span.changed, find: "none" });
      }
      const matchStart = Math.max(cursor, localStart);
      if (matchStart < localEnd) {
        result.push({
          text: span.text.slice(matchStart, localEnd),
          kind: span.kind,
          changed: span.changed,
          find: range.active ? "active" : "match",
        });
        cursor = localEnd;
      }
    }
    if (cursor < span.text.length) {
      result.push({ text: span.text.slice(cursor), kind: span.kind, changed: span.changed, find: "none" });
    }
    offset += span.text.length;
  }
  return result;
}
