import { test } from "node:test";
import assert from "node:assert/strict";
import type { DocumentRow } from "./rows.js";
import { createHeightIndex, estimateRowHeight, type RowMetrics } from "./layout.js";

const metrics: RowMetrics = {
  unifiedColumns: 10,
  splitColumns: 5,
  codeLineHeight: 18,
  codePadding: 2,
  headerHeight: 36,
  barHeight: 28,
};

function line(key: string, text: string): DocumentRow {
  return { kind: "line", key, path: "a.ts", line: { type: "add", oldLine: null, newLine: 1, text }, changed: [] };
}

test("estimateRowHeight counts wrapped lines and the taller split side", () => {
  assert.equal(estimateRowHeight(line("a", ""), metrics), 20);
  assert.equal(estimateRowHeight(line("a", "x".repeat(21)), metrics), 56);
  const split: DocumentRow = {
    kind: "split",
    key: "s",
    path: "a.ts",
    left: { type: "remove", oldLine: 1, newLine: null, text: "x" },
    right: { type: "add", oldLine: null, newLine: 1, text: "x".repeat(11) },
    leftChanged: [],
    rightChanged: [],
  };
  assert.equal(estimateRowHeight(split, metrics), 56);
});

test("height index replaces estimates with measured heights and shifts later offsets", () => {
  const index = createHeightIndex();
  index.sync([line("a", ""), line("b", ""), line("c", "")], metrics);
  assert.deepEqual(index.layoutOf(2), { length: 20, offset: 40, index: 2 });
  index.report("a", 50);
  assert.deepEqual(index.layoutOf(2), { length: 20, offset: 70, index: 2 });
});

test("height index keeps measurements across rebuilt rows but drops them when metrics change", () => {
  const index = createHeightIndex();
  index.sync([line("a", ""), line("b", "")], metrics);
  index.report("b", 50);
  index.sync([line("b", ""), line("c", "")], metrics);
  assert.equal(index.layoutOf(1).offset, 50);
  index.sync([line("b", ""), line("c", "")], { ...metrics });
  assert.equal(index.layoutOf(1).offset, 20);
});
