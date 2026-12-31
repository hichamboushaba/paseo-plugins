import { test } from "node:test";
import assert from "node:assert/strict";
import type { DiffFile } from "../../shared/contracts.js";
import { buildTree, flattenTree, sortFilesLikeTree } from "./tree.js";
import type { FolderNode, TreeNode } from "./tree.js";

function makeFile(path: string, additions = 1, deletions = 2): DiffFile {
  return {
    path,
    oldPath: null,
    status: "modified",
    additions,
    deletions,
    content: "text",
    hunks: [],
  };
}

function folder(node: TreeNode): FolderNode {
  assert.equal(node.kind, "folder");
  return node as FolderNode;
}

test("flat sorts by path and uses full path as name", () => {
  const result = buildTree([makeFile("b.ts"), makeFile("a/c.ts"), makeFile("a.ts")], { "a.ts": 3 }, "", true);
  assert.deepEqual(result.map((node) => node.path), ["a.ts", "a/c.ts", "b.ts"]);
  assert.equal(result[0].kind, "file");
  if (result[0].kind === "file") {
    assert.equal(result[0].name, "a.ts");
    assert.equal(result[0].threads, 3);
  }
});

test("filter is case-insensitive substring on path and trimmed", () => {
  const files = [makeFile("src/Foo.ts"), makeFile("src/bar.ts"), makeFile("test/foo.test.ts")];
  assert.deepEqual(buildTree(files, {}, "  FOO ", true).map((node) => node.path), ["src/Foo.ts", "test/foo.test.ts"]);
  assert.equal(buildTree(files, {}, "   ", true).length, 3);
  assert.equal(buildTree(files, {}, "zzz", true).length, 0);
});

test("compacts single-child folder chains", () => {
  const result = buildTree([makeFile("a/b/c/file.ts")], {}, "", false);
  assert.equal(result.length, 1);
  const root = folder(result[0]);
  assert.equal(root.name, "a/b/c");
  assert.equal(root.path, "a/b/c");
  assert.equal(root.children.length, 1);
  assert.equal(root.children[0].kind, "file");
});

test("does not compact when folder has two children or a file child", () => {
  const result = buildTree([makeFile("a/x.ts"), makeFile("a/y.ts"), makeFile("b/z.ts")], {}, "", false);
  assert.equal(result.length, 2);
  const a = folder(result[0]);
  assert.equal(a.name, "a");
  assert.equal(a.children.length, 2);
});

test("aggregates additions deletions and threads upward", () => {
  const files = [makeFile("src/a.ts", 10, 1), makeFile("src/nested/b.ts", 5, 2)];
  const result = buildTree(files, { "src/a.ts": 2, "src/nested/b.ts": 3 }, "", false);
  const src = folder(result[0]);
  assert.equal(src.additions, 15);
  assert.equal(src.deletions, 3);
  assert.equal(src.threads, 5);
  const nested = folder(src.children[0]);
  assert.equal(nested.name, "nested");
  assert.equal(nested.path, "src/nested");
  assert.equal(nested.additions, 5);
  assert.equal(nested.threads, 3);
});

test("sorts folders before files alphabetically", () => {
  const files = [makeFile("z.ts"), makeFile("m/inner.ts"), makeFile("a.ts")];
  const result = buildTree(files, {}, "", false);
  assert.deepEqual(result.map((node) => `${node.kind}:${node.name}`), ["folder:m", "file:a.ts", "file:z.ts"]);
});

test("root-level files stay files in nested view", () => {
  const result = buildTree([makeFile("top.ts")], {}, "", false);
  assert.equal(result[0].kind, "file");
});

test("flattenTree skips the children of collapsed folders", () => {
  const nodes = buildTree([makeFile("a/x.ts"), makeFile("a/b/y.ts"), makeFile("z.ts")], {}, "", false);
  assert.deepEqual(
    flattenTree(nodes, new Set()).map((row) => `${row.depth}:${row.key}`),
    ["0:folder:a", "1:folder:a/b", "2:file:a/b/y.ts", "1:file:a/x.ts", "0:file:z.ts"],
  );
  assert.deepEqual(flattenTree(nodes, new Set(["a"])).map((row) => row.key), ["folder:a", "file:z.ts"]);
});

test("sortFilesLikeTree lists folders before files", () => {
  const sorted = sortFilesLikeTree([makeFile("a.ts"), makeFile("b/c.ts"), makeFile("b/d/e.ts")]);
  assert.deepEqual(sorted.map((file) => file.path), ["b/d/e.ts", "b/c.ts", "a.ts"]);
});
