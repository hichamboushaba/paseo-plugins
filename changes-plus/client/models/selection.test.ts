import { test } from "node:test";
import assert from "node:assert/strict";
import type { DiffLine } from "../../shared/contracts.js";
import { selectDiffLine, type Selection } from "./selection.js";

const context: DiffLine = { type: "context", oldLine: 10, newLine: 12, text: "c" };
const removed: DiffLine = { type: "remove", oldLine: 11, newLine: null, text: "r" };
const added: DiffLine = { type: "add", oldLine: null, newLine: 14, text: "a" };

function range(selection: Selection | null) {
  return selection === null ? null : `${selection.side}:${selection.from}-${selection.to}`;
}

test("dragging stays on the side it started on and skips lines that side lacks", () => {
  const start = selectDiffLine(null, { path: "a.ts", line: context, side: "new" }, "click");
  assert.equal(selectDiffLine(start, { path: "a.ts", line: removed, side: "old" }, "drag"), start);
  assert.equal(range(selectDiffLine(start, { path: "a.ts", line: added, side: "new" }, "drag")), "new:12-14");
});

test("extending an old-side selection over a context line uses its old number", () => {
  const start = selectDiffLine(null, { path: "a.ts", line: removed, side: "old" }, "click");
  assert.equal(range(selectDiffLine(start, { path: "a.ts", line: context, side: "new" }, "extend")), "old:10-11");
});

test("dragging into another file leaves the selection alone", () => {
  const start = selectDiffLine(null, { path: "a.ts", line: context, side: "new" }, "click");
  assert.equal(selectDiffLine(start, { path: "b.ts", line: added, side: "new" }, "drag"), start);
});

test("tapping a line the selected side lacks starts over there", () => {
  const start = selectDiffLine(null, { path: "a.ts", line: context, side: "new" }, "click");
  assert.equal(range(selectDiffLine(start, { path: "a.ts", line: removed, side: "old" }, "tap")), "old:11-11");
});
