import { test } from "node:test";
import assert from "node:assert/strict";
import { changedRanges, highlightLine } from "./highlight.js";
import type { Span } from "./highlight.js";

function joined(spans: Span[]): string {
  return spans.map((span) => span.text).join("");
}

function hasKind(spans: Span[], kind: Span["kind"], text: string): boolean {
  return spans.some((span) => span.kind === kind && span.text === text);
}

test("invariant holds for every supported language", () => {
  const samples: [string, string][] = [
    ["const x: number = 42; // count", "src/index.ts"],
    ["const x = `hi ${name}`;", "src/index.tsx"],
    ["export function f() { return 'x'; }", "src/index.js"],
    ["const x = 'a';", "src/index.jsx"],
    ["const x = 1;", "src/index.mjs"],
    ["const x = 1;", "src/index.cjs"],
    ['{ "key": 42, "ok": true, "none": null }', "data.json"],
    ["def f(x):  # greet\n    return 'hi'", "src/main.py"],
    ["fun main() { val x = 42 } // start", "src/Main.kt"],
    ["fun main() { val x = 42 }", "src/Main.kts"],
    ["public static void main(String[] args) { int x = 1; }", "src/Main.java"],
    ["func main() { let x = 42 } // go", "src/main.swift"],
    ["package main\nfunc main() { x := 42 }", "src/main.go"],
    ["fn main() { let x: i32 = 42; }", "src/main.rs"],
    ["@media (min-width: 10px) { .a { color: red; } }", "src/app.css"],
    ["@mixin foo { width: 10px; }", "src/app.scss"],
    ["# Title\nSome `code` here", "README.md"],
    ["## Section with `inline`", "docs/guide.mdx"],
    ["echo 'hi' # greet", "scripts/run.sh"],
    ["if [ -n \"$x\" ]; then echo hi; fi", "scripts/run.bash"],
    ["if [ -n \"$x\" ]; then echo hi; fi", "scripts/run.zsh"],
    ["name: app\ncount: 42\n# comment", "config.yml"],
    ["name: app\ncount: 42", "config.yaml"],
    ["plain text here", "notes.txt"],
  ];
  for (const [text, path] of samples) {
    for (const line of text.split("\n")) {
      assert.equal(joined(highlightLine(line, path, [])), line, `${path}: ${line}`);
      assert.equal(joined(highlightLine(line, path, [[0, Math.min(2, line.length)]])), line);
    }
  }
});

test("empty line returns empty spans", () => {
  assert.deepEqual(highlightLine("", "src/index.ts", []), []);
});

test("typescript tokens", () => {
  const spans = highlightLine("const Foo: Foo = 42; // done", "index.ts", []);
  assert.equal(hasKind(spans, "keyword", "const"), true);
  assert.equal(hasKind(spans, "type", "Foo"), true);
  assert.equal(hasKind(spans, "number", "42"), true);
  assert.equal(hasKind(spans, "comment", "// done"), true);
});

test("strings are string kind across languages", () => {
  assert.equal(hasKind(highlightLine("const s = 'hello';", "a.ts", []), "string", "'hello'"), true);
  assert.equal(hasKind(highlightLine('{"a": "b"}', "a.json", []), "string", '"b"'), true);
  assert.equal(hasKind(highlightLine("x = \"hi\"", "a.py", []), "string", '"hi"'), true);
  assert.equal(hasKind(highlightLine("let s = \"hi\"", "a.go", []), "string", '"hi"'), true);
});

test("unknown extension is plain", () => {
  assert.deepEqual(highlightLine("const x = 1;", "a.txt", []), [
    { text: "const x = 1;", kind: "plain", changed: false },
  ]);
});

test("changed overlay splits spans at boundaries", () => {
  const text = "const abc = 123;";
  const spans = highlightLine(text, "a.ts", [[6, 9]]);
  assert.equal(joined(spans), text);
  const changedText = spans.filter((span) => span.changed).map((span) => span.text).join("");
  assert.equal(changedText, "abc");
  assert.equal(spans.every((span) => typeof span.changed === "boolean"), true);
});

test("changed overlay at span edges and empty ranges", () => {
  const spans = highlightLine("hello world", "a.txt", [[0, 5], [6, 11]]);
  assert.deepEqual(spans, [
    { text: "hello", kind: "plain", changed: true },
    { text: " ", kind: "plain", changed: false },
    { text: "world", kind: "plain", changed: true },
  ]);
  assert.deepEqual(highlightLine("hi", "a.txt", [[1, 1]]), [
    { text: "hi", kind: "plain", changed: false },
  ]);
});

test("changedRanges trims common prefix and suffix", () => {
  assert.deepEqual(changedRanges("const x = 1;", "const x = 2;"), {
    before: [[10, 11]],
    after: [[10, 11]],
  });
  assert.deepEqual(changedRanges("hello", "hallo"), { before: [[1, 2]], after: [[1, 2]] });
});

test("changedRanges handles insertion deletion and equal lines", () => {
  assert.deepEqual(changedRanges("ab", "abc"), { before: [], after: [[2, 3]] });
  assert.deepEqual(changedRanges("abc", "ab"), { before: [[2, 3]], after: [] });
  assert.deepEqual(changedRanges("same", "same"), { before: [], after: [] });
  assert.deepEqual(changedRanges("aaa", "bbb"), { before: [[0, 3]], after: [[0, 3]] });
});

test("changedRanges bails over 400 characters", () => {
  const long = "x".repeat(401);
  assert.deepEqual(changedRanges(long, `${long}y`), { before: [], after: [] });
  assert.deepEqual(changedRanges("a", long), { before: [], after: [] });
});
