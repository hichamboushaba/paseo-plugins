import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeThread, makeWorkspace } from "./fixtures.js";
import { pickAdjacentThread, pickNextAttentionThread } from "./navigation.js";
import type { GroupRow, Row, ThreadRow, ThreadState } from "./types.js";

function makeThreadRow(
  id: string,
  overrides: {
    state?: ThreadState;
    selected?: boolean;
    selectedInside?: boolean;
    isSubagent?: boolean;
  } = {},
): ThreadRow {
  const ws = makeWorkspace(`w-${id}`, "h1:p1", "h1");
  const thread = makeThread(id, ws.key, "h1");
  return {
    kind: "thread",
    key: thread.key,
    depth: overrides.isSubagent ? 2 : 1,
    entry: "project:h1:p1",
    group: null,
    thread,
    workspace: ws,
    projectName: "Repo",
    projectLabel: null,
    title: id,
    renameTarget: "thread",
    provider: "claude",
    state: overrides.state ?? "none",
    pinned: false,
    isSubagent: overrides.isSubagent ?? false,
    dimmed: false,
    selected: overrides.selected ?? false,
    selectedInside: overrides.selectedInside ?? false,
    pullRequest: null,
    ownsWorkspaceLine: false,
    subagents: null,
    order: null,
  };
}

function makeGroupRow(id: string): GroupRow {
  return {
    kind: "group",
    key: `group:${id}`,
    depth: 0,
    entry: `group:${id}`,
    group: id,
    groupId: id,
    name: id,
    color: null,
    icon: null,
    count: 1,
    collapsed: false,
    collapseKeys: [`group:${id}`],
    state: "none",
    selected: false,
  };
}

describe("pickAdjacentThread", () => {
  it("returns null when there are no thread rows", () => {
    assert.equal(pickAdjacentThread([], null, 1), null);
    assert.equal(pickAdjacentThread([makeGroupRow("g1")], "h1:a", -1), null);
  });

  it("picks first on forward and last on backward when nothing is active", () => {
    const rows: Row[] = [
      makeGroupRow("g1"),
      makeThreadRow("a"),
      makeThreadRow("b"),
      makeThreadRow("c"),
    ];
    assert.equal(pickAdjacentThread(rows, null, 1)?.id, "a");
    assert.equal(pickAdjacentThread(rows, null, -1)?.id, "c");
    assert.equal(pickAdjacentThread(rows, "h1:missing", 1)?.id, "a");
    assert.equal(pickAdjacentThread(rows, "h1:missing", -1)?.id, "c");
  });

  it("steps forward and backward and wraps at list boundaries", () => {
    const rows: Row[] = [
      makeThreadRow("a"),
      makeGroupRow("g1"),
      makeThreadRow("b"),
      makeThreadRow("c"),
    ];
    assert.equal(pickAdjacentThread(rows, "h1:a", 1)?.id, "b");
    assert.equal(pickAdjacentThread(rows, "h1:b", 1)?.id, "c");
    assert.equal(pickAdjacentThread(rows, "h1:c", 1)?.id, "a");
    assert.equal(pickAdjacentThread(rows, "h1:a", -1)?.id, "c");
    assert.equal(pickAdjacentThread(rows, "h1:c", -1)?.id, "b");
  });

  it("anchors on selectedInside when activeKey is folded inside a parent", () => {
    const rows: Row[] = [
      makeThreadRow("a"),
      makeThreadRow("parent", { selectedInside: true }),
      makeThreadRow("c"),
    ];
    assert.equal(pickAdjacentThread(rows, "h1:folded-child", 1)?.id, "c");
    assert.equal(pickAdjacentThread(rows, "h1:folded-child", -1)?.id, "a");
  });

  it("returns null for a single thread when it is already active, or the thread otherwise", () => {
    const rows: Row[] = [makeThreadRow("only")];
    assert.equal(pickAdjacentThread(rows, "h1:only", 1), null);
    assert.equal(pickAdjacentThread(rows, "h1:only", -1), null);
    assert.equal(pickAdjacentThread(rows, null, 1)?.id, "only");
    assert.equal(pickAdjacentThread([makeThreadRow("only", { selectedInside: true })], "h1:child", 1)?.id, "only");
  });
});

describe("pickNextAttentionThread", () => {
  it("returns null when no threads need attention", () => {
    const rows: Row[] = [
      makeThreadRow("a", { state: "running" }),
      makeThreadRow("b", { state: "waiting" }),
      makeThreadRow("c", { state: "none" }),
      makeThreadRow("sub-unread", { state: "unread", isSubagent: true }),
    ];
    assert.equal(pickNextAttentionThread(rows, null), null);
    assert.equal(pickNextAttentionThread([], "h1:a"), null);
  });

  it("orders needs_input before failed before top-level unread, preserving sidebar order within each tier", () => {
    const rows: Row[] = [
      makeThreadRow("unread-1", { state: "unread" }),
      makeThreadRow("sub-unread", { state: "unread", isSubagent: true }),
      makeThreadRow("failed-1", { state: "failed" }),
      makeThreadRow("sub-input", { state: "needs_input", isSubagent: true }),
      makeThreadRow("input-2", { state: "needs_input" }),
      makeThreadRow("sub-failed", { state: "failed", isSubagent: true }),
      makeThreadRow("unread-2", { state: "unread" }),
    ];

    assert.equal(pickNextAttentionThread(rows, null)?.id, "sub-input");
    assert.equal(pickNextAttentionThread(rows, "h1:sub-input")?.id, "input-2");
    assert.equal(pickNextAttentionThread(rows, "h1:input-2")?.id, "failed-1");
    assert.equal(pickNextAttentionThread(rows, "h1:failed-1")?.id, "sub-failed");
    assert.equal(pickNextAttentionThread(rows, "h1:sub-failed")?.id, "unread-1");
    assert.equal(pickNextAttentionThread(rows, "h1:unread-1")?.id, "unread-2");
    assert.equal(pickNextAttentionThread(rows, "h1:unread-2")?.id, "sub-input");
  });

  it("returns the sole attention thread even when it is already active", () => {
    const rows: Row[] = [
      makeThreadRow("a", { state: "none" }),
      makeThreadRow("only", { state: "needs_input" }),
    ];
    assert.equal(pickNextAttentionThread(rows, "h1:only")?.id, "only");
    assert.equal(pickNextAttentionThread(rows, "h1:a")?.id, "only");
  });
});
