import type { DiffFile, DiffLine, LineSide } from "../../shared/contracts.js";
import { type Span, splitSpansByRanges, type TokenKind } from "./highlight.js";
import { lastNewLine, sortedExpandedEntries } from "./rows.js";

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

export function diffLineAddress(line: DiffLine): { side: LineSide; line: number } | null {
  if (line.newLine !== null) return { side: "new", line: line.newLine };
  if (line.oldLine !== null) return { side: "old", line: line.oldLine };
  return null;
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
    const expanded = sortedExpandedEntries(expandedByPath[file.path]);
    let expIndex = 0;
    let prevEnd: number | null = null;

    for (const hunk of file.hunks) {
      const gapStart = prevEnd === null ? 1 : prevEnd + 1;
      const gapEnd = hunk.newStart - 1;
      while (expIndex < expanded.length && expanded[expIndex].line < gapStart) expIndex++;
      while (expIndex < expanded.length && expanded[expIndex].line <= gapEnd) {
        const entry = expanded[expIndex++];
        scanText(matches, file.path, "new", entry.line, entry.text, needle);
      }
      for (const line of hunk.lines) {
        const address = diffLineAddress(line);
        if (address !== null) {
          scanText(matches, file.path, address.side, address.line, line.text, needle);
        }
      }
      prevEnd = lastNewLine(hunk);
    }

    if (file.hunks.length > 0 && file.status !== "deleted" && prevEnd !== null) {
      while (expIndex < expanded.length && expanded[expIndex].line <= prevEnd) expIndex++;
      while (expIndex < expanded.length) {
        const entry = expanded[expIndex++];
        scanText(matches, file.path, "new", entry.line, entry.text, needle);
      }
    }
  }

  return matches;
}

export function findLineKey(path: string, side: LineSide, line: number): string {
  return `${path}\0${side}\0${line}`;
}

export interface FindLineLookup {
  get(key: string): LineFindRange[] | undefined;
}

export function groupMatchesByLine(matches: FindMatch[]): Map<string, LineFindRange[]> {
  const byLine = new Map<string, LineFindRange[]>();
  for (const match of matches) {
    const key = findLineKey(match.path, match.side, match.line);
    const list = byLine.get(key);
    const range: LineFindRange = { start: match.start, end: match.end, active: false };
    if (list === undefined) byLine.set(key, [range]);
    else list.push(range);
  }
  return byLine;
}

function markActiveRange(ranges: LineFindRange[], active: FindMatch): LineFindRange[] {
  return ranges.map((range) =>
    range.start === active.start && range.end === active.end ? { ...range, active: true } : range,
  );
}

export function withActiveFindMatch(
  base: ReadonlyMap<string, LineFindRange[]>,
  active: FindMatch | undefined,
): FindLineLookup {
  if (active === undefined) return base;
  const activeKey = findLineKey(active.path, active.side, active.line);
  const ranges = base.get(activeKey);
  if (ranges === undefined) return base;
  const activeRanges = markActiveRange(ranges, active);
  return {
    get(key: string) {
      return key === activeKey ? activeRanges : base.get(key);
    },
  };
}

export function indexMatchesByLine(matches: FindMatch[], activeIndex: number): Map<string, LineFindRange[]> {
  const byLine = groupMatchesByLine(matches);
  const active = matches[activeIndex];
  if (active !== undefined) {
    const key = findLineKey(active.path, active.side, active.line);
    const ranges = byLine.get(key);
    if (ranges !== undefined) byLine.set(key, markActiveRange(ranges, active));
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
  return splitSpansByRanges(spans, ranges ?? [], (span, text, range) => ({
    text,
    kind: span.kind,
    changed: span.changed,
    find: range === null ? "none" : range.active ? "active" : "match",
  }));
}
