import assert from "node:assert/strict";
import { test } from "node:test";
import type { DiffFile } from "../../shared/contracts.js";
import {
  defaultCollapsedFiles,
  filterFilesByFolder,
  formatRelativeDate,
  isAutoCollapsedFile,
  unwrapCommitBody,
} from "./format.js";

function makeFile(overrides: Partial<DiffFile> = {}): DiffFile {
  return {
    path: "src/index.ts",
    oldPath: null,
    status: "modified",
    additions: 10,
    deletions: 5,
    content: "text",
    hunks: [],
    ...overrides,
  };
}

test("formatRelativeDate formats relative and calendar dates", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  assert.equal(formatRelativeDate("2026-12-31T11:59:30Z", now), "just now");
  assert.equal(formatRelativeDate("2026-12-31T11:55:00Z", now), "5m ago");
  assert.equal(formatRelativeDate("2026-12-31T10:00:00Z", now), "2h ago");
  assert.equal(formatRelativeDate("2026-12-30T08:00:00Z", now), "Yesterday");
  assert.equal(formatRelativeDate("2026-12-28T12:00:00Z", now), "3d ago");
  assert.equal(formatRelativeDate("2026-12-14T12:00:00Z", now), "Dec 14");
  assert.equal(formatRelativeDate("2025-12-14T12:00:00Z", now), "Dec 14, 2025");
  assert.equal(formatRelativeDate("not-a-date", now), "not-a-date");
});

test("isAutoCollapsedFile flags deleted, non-text, lockfiles, generated, and huge files", () => {
  assert.equal(isAutoCollapsedFile(makeFile()), false);
  assert.equal(isAutoCollapsedFile(makeFile({ status: "deleted" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ content: "binary" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ content: "too_large" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ content: "truncated" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "package-lock.json" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "web/pnpm-lock.yaml" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "ios/Podfile.lock" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "assets/app.min.js" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "assets/app.min.css" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "__snapshots__/a.snap" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "out/a.js.map" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "dist/bundle.js" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ path: "pkg/build/output.js" })), true);
  assert.equal(isAutoCollapsedFile(makeFile({ additions: 250, deletions: 150 })), false);
  assert.equal(isAutoCollapsedFile(makeFile({ additions: 250, deletions: 151 })), true);
});

test("defaultCollapsedFiles collapses auto-collapsed files or all files on huge diffs", () => {
  const small = [
    makeFile({ path: "src/a.ts" }),
    makeFile({ path: "yarn.lock" }),
    makeFile({ path: "src/gone.ts", status: "deleted" }),
  ];
  assert.deepEqual(defaultCollapsedFiles(small), new Set(["yarn.lock", "src/gone.ts"]));

  const manyFiles = Array.from({ length: 51 }, (_, i) => makeFile({ path: `src/f${i}.ts` }));
  assert.equal(defaultCollapsedFiles(manyFiles).size, 51);

  const hugeChanges = [
    makeFile({ path: "src/a.ts", additions: 6000, deletions: 0 }),
    makeFile({ path: "src/b.ts", additions: 4001, deletions: 0 }),
  ];
  assert.deepEqual(defaultCollapsedFiles(hugeChanges), new Set(["src/a.ts", "src/b.ts"]));
});

test("filterFilesByFolder matches nested files and ignores null or empty folder", () => {
  const files = [
    makeFile({ path: "src/a.ts" }),
    makeFile({ path: "src/sub/b.ts" }),
    makeFile({ path: "src2/c.ts" }),
    makeFile({ path: "README.md" }),
  ];
  assert.equal(filterFilesByFolder(files, null), files);
  assert.equal(filterFilesByFolder(files, ""), files);
  assert.deepEqual(
    filterFilesByFolder(files, "src").map((f) => f.path),
    ["src/a.ts", "src/sub/b.ts"],
  );
  assert.deepEqual(
    filterFilesByFolder(files, "src/").map((f) => f.path),
    ["src/a.ts", "src/sub/b.ts"],
  );
});

test("unwrapCommitBody joins wrapped prose and list items but keeps intended line breaks", () => {
  const full = "a line that runs up to the usual limit of seventy-two columns or so,";
  assert.equal(unwrapCommitBody(`${full}\nthen goes on.\n\nNext one.`), `${full} then goes on.\n\nNext one.`);
  assert.equal(unwrapCommitBody(`- ${full}\n  then goes on.\n- second`), `- ${full} then goes on.\n- second`);
  for (const kept of [
    "short line\nanother short line",
    `${full}\n- first item`,
    `${full}\n    indented code`,
    `Co-authored-by: ${full}\nRefs: #5`,
  ]) {
    assert.equal(unwrapCommitBody(kept), kept);
  }
});
