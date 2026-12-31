import assert from "node:assert/strict";
import { test } from "node:test";
import { buildAnchor, formatLines, placeThread, scopeLabel } from "./anchor.js";
import type { DiffFile, DiffHunk, DiffLine, DiffScope } from "./contracts.js";

const uncommitted: DiffScope = { kind: "uncommitted" };
const base: DiffScope = { kind: "base" };
const commitA: DiffScope = { kind: "commit", sha: "abcdef1234567890" };
const commitB: DiffScope = { kind: "commit", sha: "1234567890abcdef" };

function makeNewHunk(startLine: number, texts: string[]): DiffHunk {
  const lines: DiffLine[] = texts.map((text, index) => ({
    type: "context",
    oldLine: startLine + index,
    newLine: startLine + index,
    text,
  }));
  return {
    oldStart: startLine,
    oldCount: texts.length,
    newStart: startLine,
    newCount: texts.length,
    lines,
  };
}

function makeFile(
  path: string,
  hunks: DiffHunk[],
  options: { oldPath?: string | null; status?: DiffFile["status"]; content?: DiffFile["content"] } = {},
): DiffFile {
  return {
    path,
    oldPath: options.oldPath ?? null,
    status: options.status ?? "modified",
    additions: 0,
    deletions: 0,
    content: options.content ?? "text",
    hunks,
  };
}

test("formatLines formats single line and en-dash range", () => {
  assert.equal(formatLines(42, 42), "L42");
  assert.equal(formatLines(42, 48), "L42\u2013L48");
});

test("scopeLabel formats uncommitted, all changes, and short commit sha", () => {
  assert.equal(scopeLabel(uncommitted), "Uncommitted");
  assert.equal(scopeLabel(base), "All changes");
  assert.equal(scopeLabel(commitA), "abcdef1");
});

test("buildAnchor captures context and normalizes reversed start/end", () => {
  const hunk = makeNewHunk(1, [
    "line 1",
    "line 2",
    "line 3",
    "line 4",
    "target a",
    "target b",
    "after 1",
    "after 2",
    "after 3",
    "after 4",
  ]);
  const file = makeFile("src/app.ts", [hunk]);

  const anchor = buildAnchor(file, uncommitted, "new", 6, 5);
  assert.ok(anchor);
  assert.equal(anchor.startLine, 5);
  assert.equal(anchor.endLine, 6);
  assert.deepEqual(anchor.lines, ["target a", "target b"]);
  assert.deepEqual(anchor.contextBefore, ["line 2", "line 3", "line 4"]);
  assert.deepEqual(anchor.contextAfter, ["after 1", "after 2", "after 3"]);
  assert.deepEqual(anchor.originalHunk, hunk);

  assert.equal(buildAnchor(file, uncommitted, "new", 50, 55), null);
});

test("placeThread matches exact position with movedFrom null", () => {
  const file = makeFile("src/app.ts", [
    makeNewHunk(1, ["a", "b", "c", "target", "d", "e"]),
  ]);
  const anchor = buildAnchor(file, uncommitted, "new", 4, 4);
  assert.ok(anchor);

  assert.deepEqual(placeThread(anchor, uncommitted, [file]), {
    kind: "here",
    startLine: 4,
    endLine: 4,
    movedFrom: null,
  });
});

test("placeThread tracks moved lines and reports movedFrom", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(1, ["before 1", "before 2", "target 1", "target 2", "after 1"]),
  ]);
  const anchor = buildAnchor(original, uncommitted, "new", 3, 4);
  assert.ok(anchor);

  const shifted = makeFile("src/app.ts", [
    makeNewHunk(10, ["before 1", "before 2", "target 1", "target 2", "after 1"]),
  ]);
  assert.deepEqual(placeThread(anchor, uncommitted, [shifted]), {
    kind: "here",
    startLine: 12,
    endLine: 13,
    movedFrom: "L3\u2013L4",
  });
});

test("placeThread falls back to whitespace-trimmed match", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(1, ["function f() {", "  return 1;", "}"]),
  ]);
  const anchor = buildAnchor(original, uncommitted, "new", 2, 2);
  assert.ok(anchor);

  const reindented = makeFile("src/app.ts", [
    makeNewHunk(1, ["function f() {", "    return 1;  ", "}"]),
  ]);
  assert.deepEqual(placeThread(anchor, uncommitted, [reindented]), {
    kind: "here",
    startLine: 2,
    endLine: 2,
    movedFrom: null,
  });
});

test("placeThread disambiguates duplicate matches using context", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(10, ["fn alpha()", "dup", "end alpha"]),
  ]);
  const anchor = buildAnchor(original, uncommitted, "new", 11, 11);
  assert.ok(anchor);

  const updated = makeFile("src/app.ts", [
    makeNewHunk(1, [
      "fn beta()",
      "dup",
      "end beta",
      "gap",
      "fn alpha()",
      "dup",
      "end alpha",
    ]),
  ]);
  assert.deepEqual(placeThread(anchor, uncommitted, [updated]), {
    kind: "here",
    startLine: 6,
    endLine: 6,
    movedFrom: "L11",
  });
});

test("placeThread breaks equal context ties by nearest line", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(10, ["x", "dup", "y"]),
  ]);
  const anchor = buildAnchor(original, uncommitted, "new", 11, 11);
  assert.ok(anchor);

  const updated = makeFile("src/app.ts", [
    makeNewHunk(1, [
      "x",
      "dup",
      "y",
      "a",
      "b",
      "c",
      "d",
      "e",
      "x",
      "dup",
      "y",
    ]),
  ]);
  assert.deepEqual(placeThread(anchor, uncommitted, [updated]), {
    kind: "here",
    startLine: 10,
    endLine: 10,
    movedFrom: "L11",
  });
});

test("placeThread returns outdated in same scope when code or file is missing", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(1, ["const x = 1;"]),
  ]);
  const anchor = buildAnchor(original, commitA, "new", 1, 1);
  assert.ok(anchor);

  assert.deepEqual(placeThread(anchor, commitA, []), { kind: "outdated" });

  const changed = makeFile("src/app.ts", [makeNewHunk(1, ["const y = 2;"])]);
  assert.deepEqual(placeThread(anchor, commitA, [changed]), { kind: "outdated" });

  const binary = makeFile("src/app.ts", [], { content: "binary" });
  assert.deepEqual(placeThread(anchor, commitA, [binary]), { kind: "outdated" });
});

test("placeThread returns other in a different scope when file is missing", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(1, ["const x = 1;"]),
  ]);
  const anchor = buildAnchor(original, uncommitted, "new", 1, 1);
  assert.ok(anchor);

  assert.deepEqual(placeThread(anchor, base, []), { kind: "other" });
});

test("placeThread rejects lone brace in another scope without matching context", () => {
  const original = makeFile("src/app.ts", [
    makeNewHunk(1, ["if (a) {", "  run();", "}"]),
  ]);
  const anchor = buildAnchor(original, commitA, "new", 3, 3);
  assert.ok(anchor);

  const otherFile = makeFile("src/app.ts", [
    makeNewHunk(1, ["while (b) {", "  stop();", "}"]),
  ]);
  assert.deepEqual(placeThread(anchor, commitB, [otherFile]), { kind: "other" });
});

test("placeThread matches renamed file via oldPath", () => {
  const original = makeFile("src/old-name.ts", [
    makeNewHunk(1, ["before", "kept line", "after"]),
  ]);
  const anchor = buildAnchor(original, uncommitted, "new", 2, 2);
  assert.ok(anchor);

  const renamed = makeFile(
    "src/new-name.ts",
    [makeNewHunk(1, ["before", "kept line", "after"])],
    { oldPath: "src/old-name.ts", status: "renamed" },
  );
  assert.deepEqual(placeThread(anchor, uncommitted, [renamed]), {
    kind: "here",
    startLine: 2,
    endLine: 2,
    movedFrom: null,
  });
});

test("buildAnchor on only expanded lines synthesizes originalHunk", () => {
  const file = makeFile("src/app.ts", [makeNewHunk(20, ["hunk line"])]);
  const expanded: Record<number, string> = {
    10: "ctx 10",
    11: "ctx 11",
    12: "ctx 12",
    13: "target 13",
    14: "target 14",
    15: "ctx 15",
    16: "ctx 16",
    17: "ctx 17",
  };
  const anchor = buildAnchor(file, uncommitted, "new", 13, 14, expanded);
  assert.ok(anchor);
  assert.equal(anchor.startLine, 13);
  assert.equal(anchor.endLine, 14);
  assert.deepEqual(anchor.lines, ["target 13", "target 14"]);
  assert.deepEqual(anchor.contextBefore, ["ctx 10", "ctx 11", "ctx 12"]);
  assert.deepEqual(anchor.contextAfter, ["ctx 15", "ctx 16", "ctx 17"]);
  assert.equal(anchor.originalHunk.oldStart, 10);
  assert.equal(anchor.originalHunk.oldCount, 8);
  assert.equal(anchor.originalHunk.newStart, 10);
  assert.equal(anchor.originalHunk.newCount, 8);
  assert.equal(anchor.originalHunk.lines.length, 8);
  assert.ok(anchor.originalHunk.lines.every((l) => l.type === "context"));

  const oldFile = makeFile("src/shifted.ts", [
    {
      oldStart: 22,
      oldCount: 1,
      newStart: 20,
      newCount: 1,
      lines: [{ type: "context", oldLine: 22, newLine: 20, text: "hunk line" }],
    },
  ]);
  const oldExpanded: Record<number, string> = {
    15: "expanded old 17",
    16: "expanded old 18",
  };
  const oldAnchor = buildAnchor(oldFile, uncommitted, "old", 17, 18, oldExpanded);
  assert.ok(oldAnchor);
  assert.equal(oldAnchor.startLine, 17);
  assert.equal(oldAnchor.endLine, 18);
  assert.deepEqual(oldAnchor.lines, ["expanded old 17", "expanded old 18"]);
  assert.equal(oldAnchor.originalHunk.oldStart, 17);
  assert.equal(oldAnchor.originalHunk.oldCount, 3);
  assert.equal(oldAnchor.originalHunk.newStart, 15);
  assert.equal(oldAnchor.originalHunk.newCount, 3);
});

test("buildAnchor on range mixing expanded and hunk lines captures all lines", () => {
  const hunk = makeNewHunk(10, ["hunk 10", "hunk 11", "hunk 12"]);
  const file = makeFile("src/app.ts", [hunk]);
  const expanded: Record<number, string> = {
    8: "expanded 8",
    9: "expanded 9",
    10: "should not duplicate",
  };

  const anchor = buildAnchor(file, uncommitted, "new", 8, 11, expanded);
  assert.ok(anchor);
  assert.equal(anchor.startLine, 8);
  assert.equal(anchor.endLine, 11);
  assert.deepEqual(anchor.lines, ["expanded 8", "expanded 9", "hunk 10", "hunk 11"]);
  assert.deepEqual(anchor.originalHunk, hunk);
});

test("placeThread places anchor created on expanded lines when expandedByPath includes them", () => {
  const file = makeFile("src/app.ts", [makeNewHunk(20, ["hunk line"])]);
  const expanded: Record<number, string> = {
    5: "before",
    6: "commented line",
    7: "after",
  };
  const anchor = buildAnchor(file, uncommitted, "new", 6, 6, expanded);
  assert.ok(anchor);

  assert.deepEqual(placeThread(anchor, uncommitted, [file]), { kind: "outdated" });
  assert.deepEqual(placeThread(anchor, uncommitted, [file], { "src/app.ts": expanded }), {
    kind: "here",
    startLine: 6,
    endLine: 6,
    movedFrom: null,
  });
});
