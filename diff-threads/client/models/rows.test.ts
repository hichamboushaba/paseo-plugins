import { test } from "node:test";
import assert from "node:assert/strict";
import type { DiffFile, DiffLine } from "../../shared/contracts.js";
import { buildRows } from "./rows.js";
import type { ViewerRow } from "./rows.js";
import { adjustSelection, selectLine } from "./selection.js";

function line(type: DiffLine["type"], oldLine: number | null, newLine: number | null, text: string): DiffLine {
  return { type, oldLine, newLine, text };
}

function makeFile(overrides: Partial<DiffFile> = {}): DiffFile {
  return {
    path: "src/a.ts",
    oldPath: null,
    status: "modified",
    additions: 1,
    deletions: 1,
    content: "text",
    hunks: [
      {
        oldStart: 10,
        oldCount: 2,
        newStart: 10,
        newCount: 2,
        lines: [
          line("context", 10, 10, "before"),
          line("remove", 11, null, "const x = 1;"),
          line("add", null, 11, "const x = 2;"),
          line("context", 12, 12, "after"),
        ],
      },
    ],
    ...overrides,
  };
}

function rowsOfKind<T extends ViewerRow["kind"]>(rows: ViewerRow[], kind: T): Extract<ViewerRow, { kind: T }>[] {
  return rows.filter((row): row is Extract<ViewerRow, { kind: T }> => row.kind === kind);
}

function assertUniqueKeys(rows: ViewerRow[]): void {
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
}

test("unified emits hunk and line rows with word highlights", () => {
  const rows = buildRows({ file: makeFile(), view: "unified", expanded: {}, threads: [], selection: null });
  assertUniqueKeys(rows);
  assert.equal(rowsOfKind(rows, "hunk").length, 1);
  assert.equal(rowsOfKind(rows, "hunk")[0].label, "@@ -10,2 +10,2 @@");
  const lines = rowsOfKind(rows, "line");
  assert.equal(lines.length, 4);
  assert.deepEqual(lines[1].changed, [[10, 11]]);
  assert.deepEqual(lines[2].changed, [[10, 11]]);
  assert.deepEqual(lines[0].changed, []);
});

test("split pairs removes and adds and highlights words", () => {
  const rows = buildRows({ file: makeFile(), view: "split", expanded: {}, threads: [], selection: null });
  assertUniqueKeys(rows);
  const split = rowsOfKind(rows, "split");
  assert.equal(split.length, 3);
  assert.equal(split[0].left?.text, "before");
  assert.equal(split[0].right?.text, "before");
  assert.equal(split[1].left?.text, "const x = 1;");
  assert.equal(split[1].right?.text, "const x = 2;");
  assert.deepEqual(split[1].leftChanged, [[10, 11]]);
  assert.deepEqual(split[1].rightChanged, [[10, 11]]);
  assert.equal(split[2].left?.text, "after");
  assert.equal(split[2].right?.text, "after");
});

test("split emits unpaired removes and adds as single-sided rows", () => {
  const file = makeFile({
    hunks: [
      {
        oldStart: 1,
        oldCount: 2,
        newStart: 1,
        newCount: 1,
        lines: [
          line("remove", 1, null, "old one"),
          line("remove", 2, null, "old two"),
          line("add", null, 1, "new one"),
        ],
      },
    ],
  });
  const split = rowsOfKind(buildRows({ file, view: "split", expanded: {}, threads: [], selection: null }), "split");
  assert.equal(split.length, 2);
  assert.equal(split[0].left?.text, "old one");
  assert.equal(split[0].right?.text, "new one");
  assert.equal(split[1].left?.text, "old two");
  assert.equal(split[1].right, null);
});

test("expand up before first hunk and down after last", () => {
  const rows = buildRows({ file: makeFile(), view: "unified", expanded: {}, threads: [], selection: null });
  const expands = rowsOfKind(rows, "expand");
  assert.equal(expands.length, 2);
  assert.equal(expands[0].direction, "up");
  assert.equal(expands[0].startLine, 1);
  assert.equal(expands[0].endLine, 9);
  assert.equal(expands[1].direction, "down");
  assert.equal(expands[1].startLine, 13);
  assert.equal(expands[1].endLine, 42);
  assertUniqueKeys(rows);
});

test("expand up clamps to 30 lines closest to the hunk", () => {
  const file = makeFile({
    hunks: [
      {
        oldStart: 40,
        oldCount: 1,
        newStart: 40,
        newCount: 1,
        lines: [line("context", 40, 40, "x")],
      },
    ],
  });
  const expands = rowsOfKind(buildRows({ file, view: "unified", expanded: {}, threads: [], selection: null }), "expand");
  assert.equal(expands[0].startLine, 10);
  assert.equal(expands[0].endLine, 39);
});

test("expand up between hunks uses previous hunk end", () => {
  const file = makeFile({
    hunks: [
      { oldStart: 1, oldCount: 1, newStart: 1, newCount: 1, lines: [line("context", 1, 1, "a")] },
      { oldStart: 6, oldCount: 1, newStart: 6, newCount: 1, lines: [line("context", 6, 6, "b")] },
    ],
  });
  const expands = rowsOfKind(buildRows({ file, view: "unified", expanded: {}, threads: [], selection: null }), "expand");
  assert.equal(expands.length, 2);
  assert.equal(expands[0].startLine, 2);
  assert.equal(expands[0].endLine, 5);
});

test("deleted files get no trailing expand row", () => {
  const rows = buildRows({ file: makeFile({ status: "deleted" }), view: "unified", expanded: {}, threads: [], selection: null });
  const expands = rowsOfKind(rows, "expand");
  assert.equal(expands.length, 1);
  assert.equal(expands[0].direction, "up");
});

test("expanded lines become synthetic context rows and shrink the gap", () => {
  const file = makeFile({
    hunks: [
      { oldStart: 40, oldCount: 1, newStart: 40, newCount: 1, lines: [line("context", 40, 40, "x")] },
    ],
  });
  const expanded: Record<number, string> = { 39: "near", 38: "nearer" };
  const rows = buildRows({ file, view: "unified", expanded, threads: [], selection: null });
  const synthetic = rowsOfKind(rows, "line").filter((row) => row.key.startsWith("expanded:"));
  assert.equal(synthetic.length, 2);
  assert.equal(synthetic[0].line.newLine, 38);
  assert.equal(synthetic[0].line.oldLine, 38);
  assert.equal(synthetic[0].line.type, "context");
  const expands = rowsOfKind(rows, "expand");
  assert.equal(expands[0].startLine, 8);
  assert.equal(expands[0].endLine, 37);
});

test("expanded lines in split view become split context rows for pre-hunk and trailing gaps", () => {
  const file = makeFile({
    hunks: [
      { oldStart: 12, oldCount: 1, newStart: 10, newCount: 1, lines: [line("context", 12, 10, "x")] },
    ],
  });
  const expanded: Record<number, string> = { 8: "before one", 9: "before two", 11: "after one" };
  const rows = buildRows({ file, view: "split", expanded, threads: [], selection: null });
  assertUniqueKeys(rows);
  assert.equal(rowsOfKind(rows, "line").length, 0);
  const synthetic = rowsOfKind(rows, "split").filter((row) => row.key.startsWith("expanded:"));
  assert.equal(synthetic.length, 3);
  assert.deepEqual(synthetic[0].left, { type: "context", oldLine: 10, newLine: 8, text: "before one" });
  assert.deepEqual(synthetic[0].right, synthetic[0].left);
  assert.deepEqual(synthetic[0].leftChanged, []);
  assert.deepEqual(synthetic[0].rightChanged, []);
  assert.deepEqual(synthetic[1].left, { type: "context", oldLine: 11, newLine: 9, text: "before two" });
  assert.deepEqual(synthetic[1].right, synthetic[1].left);
  assert.deepEqual(synthetic[2].left, { type: "context", oldLine: 13, newLine: 11, text: "after one" });
  assert.deepEqual(synthetic[2].right, synthetic[2].left);
});

test("composer is omitted when showComposer is false and included by default", () => {
  const selection = selectLine(null, { path: "src/a.ts", side: "new", line: 11 }, "click");
  const hidden = buildRows({ file: makeFile(), view: "unified", expanded: {}, threads: [], selection, showComposer: false });
  assert.equal(rowsOfKind(hidden, "composer").length, 0);
  const shown = buildRows({ file: makeFile(), view: "unified", expanded: {}, threads: [], selection });
  assert.equal(rowsOfKind(shown, "composer").length, 1);
});

test("composer is inserted after the selection max line", () => {
  const selection = selectLine(null, { path: "src/a.ts", side: "new", line: 11 }, "click");
  const rows = buildRows({ file: makeFile(), view: "unified", expanded: {}, threads: [], selection });
  const index = rows.findIndex((row) => row.kind === "composer");
  assert.notEqual(index, -1);
  const previous = rows[index - 1];
  assert.equal(previous.kind, "line");
  if (previous.kind === "line") assert.equal(previous.line.newLine, 11);
});

test("composer ignores selections for other files", () => {
  const selection = selectLine(null, { path: "other.ts", side: "new", line: 11 }, "click");
  const rows = buildRows({ file: makeFile(), view: "unified", expanded: {}, threads: [], selection });
  assert.equal(rowsOfKind(rows, "composer").length, 0);
});

test("thread rows are inserted after endLine in unified and split views", () => {
  const threads = [{ id: "t1", side: "new" as const, endLine: 11 }];
  for (const view of ["unified", "split"] as const) {
    const rows = buildRows({ file: makeFile(), view, expanded: {}, threads, selection: null });
    const index = rows.findIndex((row) => row.kind === "thread");
    assert.notEqual(index, -1);
    assert.equal(rows[index].kind, "thread");
    if (rows[index].kind === "thread") assert.equal(rows[index].key, "thread:t1");
    assertUniqueKeys(rows);
  }
});

test("word highlights skip lines over 400 characters", () => {
  const long = "x".repeat(401);
  const file = makeFile({
    hunks: [
      {
        oldStart: 1,
        oldCount: 1,
        newStart: 1,
        newCount: 1,
        lines: [line("remove", 1, null, long), line("add", null, 1, `${long}y`)],
      },
    ],
  });
  const lines = rowsOfKind(buildRows({ file, view: "unified", expanded: {}, threads: [], selection: null }), "line");
  assert.deepEqual(lines[0].changed, []);
  assert.deepEqual(lines[1].changed, []);
});

test("word highlight pairing caps at 24 pairs", () => {
  const linesInput: DiffLine[] = [];
  for (let i = 0; i < 26; i++) linesInput.push(line("remove", i + 1, null, `old ${i}`));
  for (let i = 0; i < 26; i++) linesInput.push(line("add", null, i + 1, `new ${i}`));
  const file = makeFile({
    hunks: [{ oldStart: 1, oldCount: 26, newStart: 1, newCount: 26, lines: linesInput }],
  });
  const rows = rowsOfKind(buildRows({ file, view: "unified", expanded: {}, threads: [], selection: null }), "line");
  assert.deepEqual(rows[24].changed, []);
  assert.deepEqual(rows[50].changed, []);
  assert.deepEqual(rows[0].changed, [[0, 3]]);
});

test("selection click, extend and tap", () => {
  const first = selectLine(null, { path: "a.ts", side: "new", line: 5 }, "click");
  assert.deepEqual(first, { path: "a.ts", side: "new", from: 5, to: 5, anchor: 5 });
  const extended = selectLine(first, { path: "a.ts", side: "new", line: 3 }, "extend");
  assert.deepEqual(extended, { path: "a.ts", side: "new", from: 3, to: 5, anchor: 5 });
  const reset = selectLine(extended, { path: "a.ts", side: "new", line: 9 }, "extend");
  assert.deepEqual(reset, { path: "a.ts", side: "new", from: 5, to: 9, anchor: 5 });
  const wrongSide = selectLine(extended, { path: "a.ts", side: "old", line: 2 }, "extend");
  assert.deepEqual(wrongSide, { path: "a.ts", side: "old", from: 2, to: 2, anchor: 2 });
  const tapped = selectLine(first, { path: "a.ts", side: "new", line: 8 }, "tap");
  assert.deepEqual(tapped, { path: "a.ts", side: "new", from: 5, to: 8, anchor: 5 });
  const thirdTap = selectLine(tapped, { path: "a.ts", side: "new", line: 20 }, "tap");
  assert.deepEqual(thirdTap, { path: "a.ts", side: "new", from: 20, to: 20, anchor: 20 });
  const tapNewFile = selectLine(tapped, { path: "b.ts", side: "new", line: 1 }, "tap");
  assert.deepEqual(tapNewFile, { path: "b.ts", side: "new", from: 1, to: 1, anchor: 1 });
});

test("selection drag retains anchor when shrinking back up or down", () => {
  let sel = selectLine(null, { path: "a.ts", side: "new", line: 8 }, "click");
  sel = selectLine(sel, { path: "a.ts", side: "new", line: 14 }, "extend");
  assert.deepEqual(sel, { path: "a.ts", side: "new", from: 8, to: 14, anchor: 8 });
  sel = selectLine(sel, { path: "a.ts", side: "new", line: 11 }, "extend");
  assert.deepEqual(sel, { path: "a.ts", side: "new", from: 8, to: 11, anchor: 8 });
  sel = selectLine(sel, { path: "a.ts", side: "new", line: 6 }, "extend");
  assert.deepEqual(sel, { path: "a.ts", side: "new", from: 6, to: 8, anchor: 8 });
  sel = selectLine(sel, { path: "a.ts", side: "new", line: 7 }, "extend");
  assert.deepEqual(sel, { path: "a.ts", side: "new", from: 7, to: 8, anchor: 8 });
});

test("adjustSelection expands and shrinks start and end across available lines", () => {
  const lines = [12, 10, 11, 15, 10];
  let sel = selectLine(null, { path: "a.ts", side: "new", line: 11 }, "click");
  sel = adjustSelection(sel, lines, "start", -1);
  assert.equal(sel.from, 10);
  assert.equal(sel.to, 11);
  assert.deepEqual(adjustSelection(sel, lines, "start", -1), sel);

  sel = adjustSelection(sel, lines, "end", 1);
  assert.equal(sel.from, 10);
  assert.equal(sel.to, 12);
  sel = adjustSelection(sel, lines, "end", 1);
  assert.equal(sel.from, 10);
  assert.equal(sel.to, 15);
  assert.deepEqual(adjustSelection(sel, lines, "end", 1), sel);

  sel = adjustSelection(sel, lines, "start", 1);
  assert.equal(sel.from, 11);
  assert.equal(sel.to, 15);
  sel = adjustSelection(sel, lines, "end", -1);
  assert.equal(sel.from, 11);
  assert.equal(sel.to, 12);
  sel = adjustSelection(sel, lines, "end", -1);
  assert.equal(sel.from, 11);
  assert.equal(sel.to, 11);

  assert.deepEqual(adjustSelection(sel, lines, "start", 1), sel);
  assert.deepEqual(adjustSelection(sel, lines, "end", -1), sel);
  assert.deepEqual(adjustSelection(sel, [], "end", 1), sel);
});
