import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeThread, makeWorkspace } from "./fixtures.js";
import {
  compareThreads,
  DEFAULT_THREAD_TITLE,
  foldSubagents,
  isRunning,
  mostUrgentState,
  nestThreads,
  threadState,
  threadTitle,
} from "./threads.js";

describe("thread state", () => {
  it("reports needs_input when waiting for permission", () => {
    const t = makeThread("a", "h1:w1", "h1", {
      status: "running",
      attentionReason: "permission",
      requiresAttention: true,
    });
    assert.equal(threadState(t), "needs_input");
    assert.equal(isRunning(t), true);
  });

  it("reports failed when an error is unread", () => {
    const t = makeThread("a", "h1:w1", "h1", {
      status: "error",
      requiresAttention: true,
      attentionReason: "error",
    });
    assert.equal(threadState(t), "failed");
    assert.equal(threadState(t, true), "failed");
  });

  it("reports running when a turn is in progress", () => {
    const t = makeThread("a", "h1:w1", "h1", { status: "running" });
    assert.equal(threadState(t), "running");
    assert.equal(isRunning(t), true);
  });

  it("reports waiting when background work is active after a turn", () => {
    const t = makeThread("a", "h1:w1", "h1", {
      status: "idle",
      backgroundWorkCount: 2,
    });
    assert.equal(threadState(t), "waiting");
    assert.equal(isRunning(t), false);
  });

  it("reports unread for a finished top-level thread, and none for a finished subagent", () => {
    const t = makeThread("a", "h1:w1", "h1", {
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
    });
    assert.equal(threadState(t, false), "unread");
    assert.equal(threadState(t, true), "none");
  });

  it("reports failed for a subagent with status error even after attention is cleared (H1)", () => {
    const t = makeThread("sub", "h1:w1", "h1", {
      status: "error",
      requiresAttention: false,
      attentionReason: null,
    });
    assert.equal(threadState(t, true), "failed");
    assert.equal(threadState(t, false), "none");
  });

  it("reports needs_input when hasPendingPermission is true even with null attentionReason (H2)", () => {
    const t = makeThread("a", "h1:w1", "h1", {
      status: "idle",
      requiresAttention: false,
      attentionReason: null,
      hasPendingPermission: true,
    });
    assert.equal(threadState(t), "needs_input");
    assert.equal(threadState(t, true), "needs_input");
    assert.equal(isRunning(t), true);
  });

  it("uses waitingOn over backgroundWorkCount including explicit zero (H2/M8)", () => {
    const waiting = makeThread("w", "h1:w1", "h1", {
      status: "idle",
      backgroundWorkCount: 0,
      waitingOn: 2,
    });
    assert.equal(threadState(waiting), "waiting");

    const cleared = makeThread("c", "h1:w1", "h1", {
      status: "idle",
      backgroundWorkCount: 2,
      waitingOn: 0,
    });
    assert.equal(threadState(cleared), "none");
  });

  it("reports running when status is initializing (H3)", () => {
    const t = makeThread("init", "h1:w1", "h1", {
      status: "initializing",
    });
    assert.equal(threadState(t), "running");
    assert.equal(threadState(t, true), "running");
    assert.equal(isRunning(t), true);
  });

  it("reports none for an idle read thread or a read error", () => {
    assert.equal(threadState(makeThread("a", "h1:w1")), "none");
    assert.equal(
      threadState(
        makeThread("b", "h1:w1", "h1", {
          status: "error",
          requiresAttention: false,
          attentionReason: "error",
        }),
      ),
      "none",
    );
  });

  it("picks the most urgent state in Paseo's collapsed order", () => {
    assert.equal(mostUrgentState(["none", "unread", "waiting", "running"]), "running");
    assert.equal(mostUrgentState(["running", "failed"]), "failed");
    assert.equal(mostUrgentState(["failed", "needs_input"]), "needs_input");
    assert.equal(mostUrgentState(["none", "unread"]), "unread");
    assert.equal(mostUrgentState([]), "none");
  });

  it("shows New thread when a thread has no title", () => {
    assert.equal(threadTitle(makeThread("a", "h1:w1", "h1", { title: null })), DEFAULT_THREAD_TITLE);
    assert.equal(threadTitle(makeThread("a", "h1:w1", "h1", { title: "   " })), DEFAULT_THREAD_TITLE);
    assert.equal(threadTitle(makeThread("a", "h1:w1", "h1", { title: "Fix bug" })), "Fix bug");
  });
});

describe("sorting", () => {
  it("puts running threads first by creation time under updated, then idle by activity", () => {
    const threads = [
      makeThread("idle-old", "h1:w1", "h1", { lastActivityAt: 100, createdAt: 900 }),
      makeThread("run-old", "h1:w1", "h1", { status: "running", createdAt: 200, lastActivityAt: 999 }),
      makeThread("idle-new", "h1:w1", "h1", { lastActivityAt: 500, createdAt: 100 }),
      makeThread("perm-new", "h1:w1", "h1", { attentionReason: "permission", createdAt: 400 }),
    ];
    threads.sort((a, b) => compareThreads(a, b, "updated", false, true, null));
    assert.deepEqual(
      threads.map((t) => t.id),
      ["perm-new", "run-old", "idle-new", "idle-old"],
    );
  });

  it("sorts newest created first under created", () => {
    const threads = [
      makeThread("a", "h1:w1", "h1", { createdAt: 100, lastActivityAt: 900 }),
      makeThread("b", "h1:w1", "h1", { createdAt: 300, lastActivityAt: 100 }),
      makeThread("c", "h1:w1", "h1", { createdAt: 200, lastActivityAt: 500 }),
    ];
    threads.sort((a, b) => compareThreads(a, b, "created", false, true, null));
    assert.deepEqual(
      threads.map((t) => t.id),
      ["b", "c", "a"],
    );
  });

  it("sorts alphabetically by display title under title", () => {
    const threads = [
      makeThread("c", "h1:w1", "h1", { title: "Zulu" }),
      makeThread("a", "h1:w1", "h1", { title: null }),
      makeThread("b", "h1:w1", "h1", { title: "Alpha" }),
    ];
    threads.sort((a, b) => compareThreads(a, b, "title", false, true, null));
    assert.deepEqual(
      threads.map((t) => t.id),
      ["b", "a", "c"],
    );
  });

  it("puts unread non-running top-level threads first and keeps the open thread in place", () => {
    const opened = makeThread("opened", "h1:w1", "h1", {
      requiresAttention: false,
      lastActivityAt: 100,
    });
    const unread = makeThread("unread", "h1:w1", "h1", {
      requiresAttention: true,
      lastActivityAt: 50,
    });
    const read = makeThread("read", "h1:w1", "h1", {
      requiresAttention: false,
      lastActivityAt: 500,
    });
    const running = makeThread("running", "h1:w1", "h1", {
      status: "running",
      requiresAttention: true,
      createdAt: 900,
    });

    const withHeld = [read, running, opened, unread].sort((a, b) =>
      compareThreads(a, b, "updated", true, true, { key: opened.key, unread: true, state: "unread" }),
    );
    assert.deepEqual(
      withHeld.map((t) => t.id),
      ["opened", "unread", "running", "read"],
    );

    const afterSwitch = [read, running, opened, unread].sort((a, b) =>
      compareThreads(a, b, "updated", true, true, { key: read.key, unread: false, state: "none" }),
    );
    assert.deepEqual(
      afterSwitch.map((t) => t.id),
      ["unread", "running", "read", "opened"],
    );
  });
});

describe("nesting", () => {
  it("drops background threads and threads in missing or background workspaces", () => {
    const ws = new Map([
      ["h1:w1", makeWorkspace("w1", "h1:p1")],
      ["h1:bg", makeWorkspace("bg", "h1:p1", "h1", { background: true })],
    ]);
    const threads = [
      makeThread("keep", "h1:w1"),
      makeThread("bg-thread", "h1:w1", "h1", { background: true }),
      makeThread("bg-ws", "h1:bg"),
      makeThread("orphan-ws", "h1:gone"),
    ];
    const nested = nestThreads(threads, ws);
    assert.deepEqual(
      nested.visible.map((t) => t.id),
      ["keep"],
    );
  });

  it("nests a subagent under its parent even in another project and on another host", () => {
    const ws = new Map([
      ["h1:w1", makeWorkspace("w1", "h1:p1", "h1")],
      ["h2:w2", makeWorkspace("w2", "h2:p2", "h2")],
    ]);
    const parent = makeThread("parent", "h1:w1", "h1");
    const child = makeThread("child", "h2:w2", "h2", { parentKey: parent.key });
    const nested = nestThreads([parent, child], ws);
    assert.deepEqual(
      nested.topLevel.map((t) => t.key),
      [parent.key],
    );
    assert.deepEqual(
      nested.childrenByParent.get(parent.key)?.map((t) => t.key),
      [child.key],
    );
  });

  it("excludes an orphaned subagent whose parent is missing or archived", () => {
    const ws = new Map([["h1:w1", makeWorkspace("w1", "h1:p1")]]);
    const live = makeThread("live", "h1:w1", "h1");
    const orphan = makeThread("orphan", "h1:w1", "h1", { parentKey: "h1:gone" });
    const nested = nestThreads([live, orphan], ws);
    assert.deepEqual(
      nested.visible.map((t) => t.key),
      [live.key],
    );
    assert.deepEqual(
      nested.topLevel.map((t) => t.key),
      [live.key],
    );
    assert.equal(nested.threadByKey.has(orphan.key), false);
    assert.equal(nested.childrenByParent.has("h1:gone"), false);
  });

  it("excludes descendants of an orphaned subagent", () => {
    const ws = new Map([["h1:w1", makeWorkspace("w1", "h1:p1")]]);
    const orphan = makeThread("orphan", "h1:w1", "h1", { parentKey: "h1:gone" });
    const grandchild = makeThread("grandchild", "h1:w1", "h1", { parentKey: orphan.key });
    const nested = nestThreads([orphan, grandchild], ws);
    assert.deepEqual(nested.visible, []);
    assert.deepEqual(nested.topLevel, []);
    assert.equal(nested.threadByKey.size, 0);
    assert.equal(nested.childrenByParent.size, 0);
  });

  it("safely excludes parentKey cycles without hanging", () => {
    const ws = new Map([["h1:w1", makeWorkspace("w1", "h1:p1")]]);
    const live = makeThread("live", "h1:w1", "h1");
    const a = makeThread("a", "h1:w1", "h1", { parentKey: "h1:b" });
    const b = makeThread("b", "h1:w1", "h1", { parentKey: "h1:a" });
    const nested = nestThreads([live, a, b], ws);
    assert.deepEqual(
      nested.visible.map((t) => t.key),
      [live.key],
    );
    assert.deepEqual(
      nested.topLevel.map((t) => t.key),
      [live.key],
    );
    assert.equal(nested.threadByKey.has(a.key), false);
    assert.equal(nested.threadByKey.has(b.key), false);
    assert.equal(nested.childrenByParent.size, 0);
  });

  it("keeps a live cross-workspace and cross-project subagent nested under its live root", () => {
    const ws = new Map([
      ["h1:w1", makeWorkspace("w1", "h1:p1", "h1")],
      ["h2:w2", makeWorkspace("w2", "h2:p2", "h2")],
      ["h2:w3", makeWorkspace("w3", "h2:p3", "h2")],
    ]);
    const root = makeThread("root", "h1:w1", "h1");
    const child = makeThread("child", "h2:w2", "h2", { parentKey: root.key });
    const grandchild = makeThread("grandchild", "h2:w3", "h2", { parentKey: child.key });
    const nested = nestThreads([grandchild, child, root], ws);
    assert.deepEqual(
      nested.topLevel.map((t) => t.key),
      [root.key],
    );
    assert.deepEqual(
      nested.visible.map((t) => t.key),
      [grandchild.key, child.key, root.key],
    );
    assert.deepEqual(
      nested.childrenByParent.get(root.key)?.map((t) => t.key),
      [child.key],
    );
    assert.deepEqual(
      nested.childrenByParent.get(child.key)?.map((t) => t.key),
      [grandchild.key],
    );
  });
});

describe("subagent fold", () => {
  it("shows the first five running subagents and puts the sixth into the fold", () => {
    const ws = new Map([["h1:w1", makeWorkspace("w1", "h1:p1")]]);
    const parent = makeThread("parent", "h1:w1");
    const children = [1, 2, 3, 4, 5, 6].map((n) =>
      makeThread(`r${n}`, "h1:w1", "h1", {
        parentKey: parent.key,
        status: "running",
        createdAt: 100 - n,
      }),
    );
    const idle = makeThread("idle", "h1:w1", "h1", { parentKey: parent.key });
    const { threadByKey, childrenByParent } = nestThreads([parent, ...children, idle], ws);
    const result = foldSubagents([...children, idle], threadByKey, ws, childrenByParent);
    assert.deepEqual(
      result.shown.map((t) => t.id),
      ["r1", "r2", "r3", "r4", "r5"],
    );
    assert.deepEqual(
      result.hidden.map((t) => t.id),
      ["r6", "idle"],
    );
    assert.equal(result.hiddenRunning, 1);
  });

  it("keeps a finished subagent with its own worktree visible without using a running slot", () => {
    const ws = new Map([
      ["h1:w1", makeWorkspace("w1", "h1:p1", "h1", { kind: "local_checkout" })],
      ["h1:wt", makeWorkspace("wt", "h1:p1", "h1", { kind: "worktree" })],
    ]);
    const parent = makeThread("parent", "h1:w1");
    const wtChild = makeThread("wt", "h1:wt", "h1", {
      parentKey: parent.key,
      status: "running",
    });
    const wtDone = makeThread("wt-done", "h1:wt", "h1", {
      parentKey: parent.key,
      status: "idle",
    });
    const others = [1, 2, 3, 4, 5].map((n) =>
      makeThread(`r${n}`, "h1:w1", "h1", { parentKey: parent.key, status: "running" }),
    );
    const { threadByKey, childrenByParent } = nestThreads(
      [parent, wtChild, wtDone, ...others],
      ws,
    );
    const result = foldSubagents([wtChild, wtDone, ...others], threadByKey, ws, childrenByParent);
    assert.deepEqual(
      result.shown.map((t) => t.id),
      ["wt", "wt-done", "r1", "r2", "r3", "r4", "r5"],
    );
    assert.equal(result.hidden.length, 0);
  });

  it("keeps an idle subagent visible when its own subagent is running", () => {
    const ws = new Map([["h1:w1", makeWorkspace("w1", "h1:p1")]]);
    const parent = makeThread("parent", "h1:w1");
    const mid = makeThread("mid", "h1:w1", "h1", { parentKey: parent.key, status: "idle" });
    const leaf = makeThread("leaf", "h1:w1", "h1", { parentKey: mid.key, status: "running" });
    const { threadByKey, childrenByParent } = nestThreads([parent, mid, leaf], ws);
    const result = foldSubagents([mid], threadByKey, ws, childrenByParent);
    assert.deepEqual(
      result.shown.map((t) => t.id),
      ["mid"],
    );
    assert.equal(result.hidden.length, 0);
  });

  it("keeps an idle subagent visible when its own subagent has a worktree", () => {
    const ws = new Map([
      ["h1:w1", makeWorkspace("w1", "h1:p1", "h1", { kind: "local_checkout" })],
      ["h1:wt", makeWorkspace("wt", "h1:p1", "h1", { kind: "worktree" })],
    ]);
    const parent = makeThread("parent", "h1:w1");
    const mid = makeThread("mid", "h1:w1", "h1", { parentKey: parent.key, status: "idle" });
    const leaf = makeThread("leaf", "h1:wt", "h1", { parentKey: mid.key, status: "idle" });
    const { threadByKey, childrenByParent } = nestThreads([parent, mid, leaf], ws);
    const result = foldSubagents([mid], threadByKey, ws, childrenByParent);
    assert.deepEqual(
      result.shown.map((t) => t.id),
      ["mid"],
    );
    assert.equal(result.hidden.length, 0);
  });
});
