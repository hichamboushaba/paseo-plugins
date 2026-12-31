import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { DiffFile } from "../../shared/contracts.js";
import {
  applyFindHighlights,
  findDiffMatches,
  findLineKey,
  groupMatchesByLine,
  indexMatchesByLine,
  sameFindRanges,
  withActiveFindMatch,
} from "./find.js";
import { highlightLine } from "./highlight.js";

function sampleFile(overrides: Partial<DiffFile> = {}): DiffFile {
  return {
    path: "src/app.ts",
    oldPath: null,
    status: "modified",
    additions: 2,
    deletions: 1,
    content: "text",
    hunks: [
      {
        oldStart: 10,
        oldCount: 3,
        newStart: 10,
        newCount: 4,
        lines: [
          { type: "context", oldLine: 10, newLine: 10, text: "const token = getToken();" },
          { type: "remove", oldLine: 11, newLine: null, text: "return oldToken;" },
          { type: "add", oldLine: null, newLine: 11, text: "const next = token + token;" },
          { type: "add", oldLine: null, newLine: 12, text: "return next;" },
          { type: "context", oldLine: 12, newLine: 13, text: "}" },
        ],
      },
    ],
    ...overrides,
  };
}

describe("findDiffMatches", () => {
  it("returns empty for an empty query", () => {
    assert.deepEqual(findDiffMatches([sampleFile()], {}, ""), []);
  });

  it("matches case-insensitively across context, removed, and added lines in order", () => {
    const matches = findDiffMatches([sampleFile()], {}, "TOKEN");
    assert.deepEqual(matches, [
      { index: 0, path: "src/app.ts", side: "new", line: 10, start: 6, end: 11 },
      { index: 1, path: "src/app.ts", side: "new", line: 10, start: 17, end: 22 },
      { index: 2, path: "src/app.ts", side: "old", line: 11, start: 10, end: 15 },
      { index: 3, path: "src/app.ts", side: "new", line: 11, start: 13, end: 18 },
      { index: 4, path: "src/app.ts", side: "new", line: 11, start: 21, end: 26 },
    ]);
  });

  it("includes expanded pre-hunk and trailing context lines in document order", () => {
    const expanded = {
      "src/app.ts": {
        4: "function tokenHelper() {",
        20: "// trailing token note",
      },
    };
    const matches = findDiffMatches([sampleFile()], expanded, "token");
    assert.deepEqual(
      matches.map((m) => `${m.side}:${m.line}`),
      ["new:4", "new:10", "new:10", "old:11", "new:11", "new:11", "new:20"],
    );
  });

  it("skips binary, too_large, and truncated files", () => {
    const files: DiffFile[] = [
      sampleFile({ path: "a.png", content: "binary" }),
      sampleFile({ path: "b.lock", content: "too_large" }),
      sampleFile({ path: "c.ts", content: "truncated" }),
      sampleFile({ path: "d.ts" }),
    ];
    const matches = findDiffMatches(files, {}, "next");
    assert.equal(matches.length, 2);
    assert.ok(matches.every((m) => m.path === "d.ts"));
  });

  it("indexes matches by line and flags only the active match", () => {
    const matches = findDiffMatches([sampleFile()], {}, "token");
    const byLine = indexMatchesByLine(matches, 3);
    const line11 = byLine.get(findLineKey("src/app.ts", "new", 11));
    assert.deepEqual(line11, [
      { start: 13, end: 18, active: true },
      { start: 21, end: 26, active: false },
    ]);
    assert.equal(sameFindRanges(line11, [{ start: 13, end: 18, active: true }, { start: 21, end: 26, active: false }]), true);
    assert.equal(sameFindRanges(line11, [{ start: 13, end: 18, active: false }, { start: 21, end: 26, active: false }]), false);
  });

  it("withActiveFindMatch updates only the active line while keeping unchanged line arrays identical", () => {
    const matches = findDiffMatches([sampleFile()], {}, "token");
    const base = groupMatchesByLine(matches);
    const lookup = withActiveFindMatch(base, matches[3]);
    assert.equal(lookup.get(findLineKey("src/app.ts", "new", 10)), base.get(findLineKey("src/app.ts", "new", 10)));
    assert.deepEqual(lookup.get(findLineKey("src/app.ts", "new", 11)), [
      { start: 13, end: 18, active: true },
      { start: 21, end: 26, active: false },
    ]);
  });
});

describe("applyFindHighlights", () => {
  it("splits syntax-highlighted spans around match boundaries without losing text", () => {
    const text = "const next = token + token;";
    const spans = highlightLine(text, "src/app.ts", [[13, 18]]);
    const highlighted = applyFindHighlights(spans, [
      { start: 13, end: 18, active: true },
      { start: 21, end: 26, active: false },
    ]);
    assert.equal(highlighted.map((s) => s.text).join(""), text);
    assert.deepEqual(
      highlighted.filter((s) => s.find !== "none").map((s) => ({ text: s.text, find: s.find, changed: s.changed })),
      [
        { text: "token", find: "active", changed: true },
        { text: "token", find: "match", changed: false },
      ],
    );
  });
});
