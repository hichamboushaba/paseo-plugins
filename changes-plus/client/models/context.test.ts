import { test } from "node:test";
import assert from "node:assert/strict";
import type { Anchor, DiffFile, DiffLine } from "../../shared/contracts.js";
import { contextRangesForAnchor, reachesEndOfFile, reuseUnchangedFiles } from "./context.js";

function hunk(start: number, trailing: number) {
  const lines: DiffLine[] = [{ type: "add", oldLine: null, newLine: start, text: "new" }];
  for (let i = 1; i <= trailing; i++) {
    lines.push({ type: "context", oldLine: start + i - 1, newLine: start + i, text: `c${i}` });
  }
  return { oldStart: start, oldCount: trailing, newStart: start, newCount: trailing + 1, lines };
}

function makeFile(overrides: Partial<DiffFile> = {}): DiffFile {
  return {
    path: "a.ts",
    oldPath: null,
    status: "modified",
    additions: 2,
    deletions: 0,
    content: "text",
    hunks: [hunk(50, 3), hunk(100, 3)],
    ...overrides,
  };
}

function anchorAt(startLine: number, endLine: number, side: Anchor["side"] = "new"): Anchor {
  return {
    scope: { kind: "uncommitted" },
    path: "a.ts",
    side,
    startLine,
    endLine,
    lines: ["x"],
    contextBefore: [],
    contextAfter: [],
    originalHunk: hunk(startLine, 0),
  };
}

test("reachesEndOfFile reads short trailing context as the end", () => {
  assert.equal(reachesEndOfFile(makeFile()), false);
  assert.equal(reachesEndOfFile(makeFile({ hunks: [hunk(50, 2)] })), true);
  assert.equal(reachesEndOfFile(makeFile({ status: "added" })), true);
});

test("contextRangesForAnchor reaches the hunk below, or starts at the last hunk", () => {
  assert.deepEqual(contextRangesForAnchor(makeFile(), anchorAt(80, 82)), [{ startLine: 77, endLine: 99 }]);
  assert.deepEqual(contextRangesForAnchor(makeFile(), anchorAt(110, 111)), [{ startLine: 104, endLine: 114 }]);
  assert.deepEqual(contextRangesForAnchor(makeFile(), anchorAt(53, 55)), [{ startLine: 54, endLine: 99 }]);
});

test("contextRangesForAnchor has nothing to load inside a hunk, on the old side, or too far away", () => {
  assert.deepEqual(contextRangesForAnchor(makeFile(), anchorAt(50, 51)), []);
  assert.deepEqual(contextRangesForAnchor(makeFile(), anchorAt(80, 82, "old")), []);
  assert.deepEqual(contextRangesForAnchor(makeFile(), anchorAt(900, 900)), []);
});

test("reuseUnchangedFiles keeps identity by path even when files shift", () => {
  const a = makeFile();
  const changed = makeFile({ hunks: [hunk(50, 3), hunk(101, 3)] });
  const result = reuseUnchangedFiles([a], [makeFile({ path: "0.ts" }), structuredClone(a)]);
  assert.equal(result[1], a);
  assert.equal(reuseUnchangedFiles([a], [changed])[0], changed);
  const list = [a];
  assert.equal(reuseUnchangedFiles(list, [structuredClone(a)]), list);
});
