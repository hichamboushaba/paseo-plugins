import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildFileMenuItems, resolveDiffFilePaths } from "./file-actions.js";

describe("resolveDiffFilePaths", () => {
  test("resolves paths when workspace matches repository root", () => {
    assert.deepEqual(
      resolveDiffFilePaths({
        filePath: "src/app.ts",
        repoRoot: "/Users/me/project/",
        workspaceDirectory: "/Users/me/project",
      }),
      {
        openPath: "src/app.ts",
        revealPath: "src/app.ts",
        absolutePath: "/Users/me/project/src/app.ts",
        relativePath: "src/app.ts",
      },
    );
  });

  test("strips subfolder prefix when workspace is inside the repository", () => {
    assert.deepEqual(
      resolveDiffFilePaths({
        filePath: "packages/app/src/index.ts",
        repoRoot: "/Users/me/monorepo",
        workspaceDirectory: "/Users/me/monorepo/packages/app",
      }),
      {
        openPath: "src/index.ts",
        revealPath: "src/index.ts",
        absolutePath: "/Users/me/monorepo/packages/app/src/index.ts",
        relativePath: "src/index.ts",
      },
    );
  });

  test("uses absolute openPath and disables reveal when diff file is outside a subfolder workspace", () => {
    assert.deepEqual(
      resolveDiffFilePaths({
        filePath: "packages/other/util.ts",
        repoRoot: "/Users/me/monorepo",
        workspaceDirectory: "/Users/me/monorepo/packages/app",
      }),
      {
        openPath: "/Users/me/monorepo/packages/other/util.ts",
        revealPath: null,
        absolutePath: "/Users/me/monorepo/packages/other/util.ts",
        relativePath: "packages/other/util.ts",
      },
    );
  });

  test("handles Windows paths and case-insensitive subfolder matching", () => {
    assert.deepEqual(
      resolveDiffFilePaths({
        filePath: "Packages/App/src/index.ts",
        repoRoot: "C:\\Work\\Monorepo\\",
        workspaceDirectory: "C:\\work\\monorepo\\packages\\app",
      }),
      {
        openPath: "src/index.ts",
        revealPath: "src/index.ts",
        absolutePath: "C:\\Work\\Monorepo\\Packages\\App\\src\\index.ts",
        relativePath: "src/index.ts",
      },
    );
  });

  test("falls back cleanly when repoRoot is missing", () => {
    assert.deepEqual(
      resolveDiffFilePaths({
        filePath: "README.md",
        repoRoot: null,
        workspaceDirectory: "/Users/me/project",
      }),
      {
        openPath: "README.md",
        revealPath: "README.md",
        absolutePath: "/Users/me/project/README.md",
        relativePath: "README.md",
      },
    );
  });
});

describe("buildFileMenuItems", () => {
  const paths = resolveDiffFilePaths({
    filePath: "src/app.ts",
    repoRoot: "/repo",
    workspaceDirectory: "/repo",
  });

  test("includes open and reference actions with a group separator on desktop", () => {
    const items = buildFileMenuItems({
      file: { status: "modified" },
      paths,
      canOpenToSide: true,
    });
    assert.deepEqual(
      items.map((item) => [item.id, item.separatorBefore]),
      [
        ["open-file", false],
        ["open-to-side", false],
        ["reveal-in-files", false],
        ["copy-path", true],
        ["copy-relative-path", false],
      ],
    );
  });

  test("omits Open to the side on compact layouts", () => {
    const items = buildFileMenuItems({
      file: { status: "added" },
      paths,
      canOpenToSide: false,
    });
    assert.deepEqual(
      items.map((item) => item.id),
      ["open-file", "reveal-in-files", "copy-path", "copy-relative-path"],
    );
  });

  test("omits open actions for deleted files and adds no leading separator", () => {
    const items = buildFileMenuItems({
      file: { status: "deleted" },
      paths,
      canOpenToSide: true,
    });
    assert.deepEqual(
      items.map((item) => [item.id, item.separatorBefore]),
      [
        ["copy-path", false],
        ["copy-relative-path", false],
      ],
    );
  });

  test("omits Reveal in Files when revealPath is null and Copy path when absolutePath is null", () => {
    const items = buildFileMenuItems({
      file: { status: "modified" },
      paths: {
        openPath: "src/app.ts",
        revealPath: null,
        absolutePath: null,
        relativePath: "src/app.ts",
      },
      canOpenToSide: true,
    });
    assert.deepEqual(
      items.map((item) => [item.id, item.separatorBefore]),
      [
        ["open-file", false],
        ["open-to-side", false],
        ["copy-relative-path", true],
      ],
    );
  });
});
