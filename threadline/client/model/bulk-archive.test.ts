import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BULK_IDLE_MS, buildBulkArchiveItems, pickBulkArchiveKeys } from "./bulk-archive.js";
import { makeProject, makeThread, makeWorkspace } from "./fixtures.js";
import type { PullRequest } from "./types.js";

const NOW = 100 * 24 * 60 * 60 * 1000;

function makePr(number: number, state: PullRequest["state"]): PullRequest {
  return {
    number,
    url: `https://github.com/org/repo/pull/${number}`,
    state,
    checks: "none",
    failedChecks: 0,
    reviewDecision: null,
    hasConflicts: false,
  };
}

describe("bulk archive", () => {
  it("computes held reasons, scopes, and picks chips accurately", () => {
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p2", "h1", { name: "Beta" });

    const wDone = makeWorkspace("done", p1.key, "h1", { title: "Done WS" });
    const wMerged = makeWorkspace("merged", p1.key, "h1", { title: "Merged WS" });
    const wIdle = makeWorkspace("idle", p1.key, "h1", { title: "Idle WS" });
    const wRunning = makeWorkspace("running", p1.key, "h1");
    const wNeedsInput = makeWorkspace("needs", p1.key, "h1");
    const wPinned = makeWorkspace("pinned", p1.key, "h1");
    const wOpen = makeWorkspace("open", p1.key, "h1");
    const wOpenPr = makeWorkspace("openPr", p1.key, "h1");
    const wDraftPr = makeWorkspace("draftPr", p1.key, "h1");
    const wBg = makeWorkspace("bg", p1.key, "h1", { background: true });
    const wOtherProject = makeWorkspace("other", p2.key, "h1");

    const tDone = makeThread("tDone", wDone.key, "h1", { lastActivityAt: NOW - 1000 });
    const tMerged = makeThread("tMerged", wMerged.key, "h1", { lastActivityAt: NOW - 2000 });
    const tIdle = makeThread("tIdle", wIdle.key, "h1", {
      lastActivityAt: NOW - BULK_IDLE_MS - 1,
    });
    const tRunning = makeThread("tRunning", wRunning.key, "h1", { status: "running" });
    const tNeeds = makeThread("tNeeds", wNeedsInput.key, "h1", {
      attentionReason: "permission",
    });
    const tPinned = makeThread("tPinned", wPinned.key, "h1");
    const tOpen = makeThread("tOpen", wOpen.key, "h1");
    const tOpenPr = makeThread("tOpenPr", wOpenPr.key, "h1");
    const tDraftPr = makeThread("tDraftPr", wDraftPr.key, "h1");
    const tOther = makeThread("tOther", wOtherProject.key, "h1");

    const items = buildBulkArchiveItems({
      workspaces: [
        wDone,
        wMerged,
        wIdle,
        wRunning,
        wNeedsInput,
        wPinned,
        wOpen,
        wOpenPr,
        wDraftPr,
        wBg,
        wOtherProject,
      ],
      threads: [tDone, tMerged, tIdle, tRunning, tNeeds, tPinned, tOpen, tOpenPr, tDraftPr, tOther],
      projects: [p1, p2],
      pullRequests: {
        [wMerged.key]: makePr(1, "merged"),
        [wOpenPr.key]: makePr(2, "open"),
        [wDraftPr.key]: makePr(3, "draft"),
      },
      pinnedKeys: new Set([tPinned.key]),
      activeWorkspaceKey: wOpen.key,
      now: NOW,
      scope: { projectKeys: [p1.key] },
    });

    assert.equal(items.some((i) => i.workspace.key === wBg.key), false);
    assert.equal(items.some((i) => i.workspace.key === wOtherProject.key), false);

    const byKey = new Map(items.map((item) => [item.workspace.key, item]));
    assert.deepEqual(byKey.get(wRunning.key)?.heldReasons, ["running"]);
    assert.deepEqual(byKey.get(wNeedsInput.key)?.heldReasons, ["needs_input"]);
    assert.deepEqual(byKey.get(wPinned.key)?.heldReasons, ["pinned"]);
    assert.deepEqual(byKey.get(wOpen.key)?.heldReasons, ["open"]);
    assert.deepEqual(byKey.get(wOpenPr.key)?.heldReasons, ["open_pr"]);
    assert.deepEqual(byKey.get(wDraftPr.key)?.heldReasons, ["open_pr"]);
    assert.deepEqual(byKey.get(wDone.key)?.heldReasons, []);
    assert.equal(byKey.get(wDone.key)?.projectName, "Alpha");

    assert.deepEqual(
      [...pickBulkArchiveKeys(items, "done")].sort(),
      [wDone.key, wIdle.key, wMerged.key].sort(),
    );
    assert.deepEqual([...pickBulkArchiveKeys(items, "merged")], [wMerged.key]);
    assert.deepEqual([...pickBulkArchiveKeys(items, "idle")], [wIdle.key]);
    assert.deepEqual(
      [...pickBulkArchiveKeys(items, "all")].sort(),
      [wDone.key, wIdle.key, wMerged.key].sort(),
    );
    assert.deepEqual([...pickBulkArchiveKeys(items, "none")], []);
  });

  it("holds nothing back for eligible error/unread? only status none is picked by done", () => {
    const p = makeProject("p1", "h1", { name: "Alpha" });
    const wUnread = makeWorkspace("unread", p.key, "h1");
    const wDone = makeWorkspace("done", p.key, "h1");
    const tUnread = makeThread("tUnread", wUnread.key, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
    });
    const tDone = makeThread("tDone", wDone.key, "h1");

    const items = buildBulkArchiveItems({
      workspaces: [wUnread, wDone],
      threads: [tUnread, tDone],
      projects: [p],
      pullRequests: {},
      pinnedKeys: new Set(),
      activeWorkspaceKey: null,
      now: NOW,
    });

    assert.deepEqual([...pickBulkArchiveKeys(items, "done")], [wDone.key]);
    assert.deepEqual(
      [...pickBulkArchiveKeys(items, "all")].sort(),
      [wDone.key, wUnread.key].sort(),
    );
  });

  it("checks every thread for running, needs_input, waiting, and initializing hold reasons", () => {
    const p = makeProject("p1", "h1", { name: "Alpha" });
    const wFailedRunning = makeWorkspace("fr", p.key, "h1");
    const wWaiting = makeWorkspace("wait", p.key, "h1");
    const wInit = makeWorkspace("init", p.key, "h1");
    const wDone = makeWorkspace("done", p.key, "h1");

    const tFailed = makeThread("tf", wFailedRunning.key, "h1", {
      requiresAttention: true,
      attentionReason: "error",
    });
    const tRunning = makeThread("tr", wFailedRunning.key, "h1", {
      status: "running",
    });
    const tWaiting = makeThread("tw", wWaiting.key, "h1", {
      backgroundWorkCount: 2,
    });
    const tInit = makeThread("ti", wInit.key, "h1", {
      status: "initializing",
    });
    const tDone = makeThread("td", wDone.key, "h1");

    const items = buildBulkArchiveItems({
      workspaces: [wFailedRunning, wWaiting, wInit, wDone],
      threads: [tFailed, tRunning, tWaiting, tInit, tDone],
      projects: [p],
      pullRequests: {},
      pinnedKeys: new Set(),
      activeWorkspaceKey: null,
      now: NOW,
    });

    const byKey = new Map(items.map((item) => [item.workspace.key, item]));
    assert.deepEqual(byKey.get(wFailedRunning.key)?.heldReasons, ["running"]);
    assert.deepEqual(byKey.get(wWaiting.key)?.heldReasons, ["waiting"]);
    assert.deepEqual(byKey.get(wInit.key)?.heldReasons, ["running"]);
    assert.deepEqual(byKey.get(wDone.key)?.heldReasons, []);

    assert.deepEqual([...pickBulkArchiveKeys(items, "done")], [wDone.key]);
    assert.deepEqual([...pickBulkArchiveKeys(items, "all")], [wDone.key]);
  });

  it("ignores orphaned idle/unread subagents for status and counts, but holds active orphans (M7)", () => {
    const p = makeProject("p1", "h1", { name: "Alpha" });
    const wIdleOrphan = makeWorkspace("idle-orphan", p.key, "h1");
    const wActiveOrphan = makeWorkspace("active-orphan", p.key, "h1");

    const tIdleOrphan = makeThread("o1", wIdleOrphan.key, "h1", {
      parentKey: "h1:gone-parent",
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
    });
    const tActiveOrphan = makeThread("o2", wActiveOrphan.key, "h1", {
      parentKey: "h1:gone-parent",
      status: "running",
    });

    const items = buildBulkArchiveItems({
      workspaces: [wIdleOrphan, wActiveOrphan],
      threads: [tIdleOrphan, tActiveOrphan],
      projects: [p],
      pullRequests: {},
      pinnedKeys: new Set(),
      activeWorkspaceKey: null,
      now: NOW,
    });

    const byKey = new Map(items.map((item) => [item.workspace.key, item]));
    assert.equal(byKey.get(wIdleOrphan.key)?.threadCount, 0);
    assert.equal(byKey.get(wIdleOrphan.key)?.status, "none");
    assert.deepEqual(byKey.get(wIdleOrphan.key)?.heldReasons, []);

    assert.equal(byKey.get(wActiveOrphan.key)?.threadCount, 0);
    assert.deepEqual(byKey.get(wActiveOrphan.key)?.heldReasons, ["running"]);

    assert.deepEqual([...pickBulkArchiveKeys(items, "done")], [wIdleOrphan.key]);
  });

  it("holds dirty and unpushed workspaces and excludes them from all quick-pick chips", () => {
    const p = makeProject("p1", "h1", { name: "Alpha" });
    const wClean = makeWorkspace("clean", p.key, "h1");
    const wDirty = makeWorkspace("dirty", p.key, "h1");
    const wUnpushed = makeWorkspace("unpushed", p.key, "h1");
    const wBoth = makeWorkspace("both", p.key, "h1");

    const tClean = makeThread("tc", wClean.key, "h1", { lastActivityAt: NOW - BULK_IDLE_MS - 1 });
    const tDirty = makeThread("td", wDirty.key, "h1", { lastActivityAt: NOW - BULK_IDLE_MS - 1 });
    const tUnpushed = makeThread("tu", wUnpushed.key, "h1", {
      lastActivityAt: NOW - BULK_IDLE_MS - 1,
    });
    const tBoth = makeThread("tb", wBoth.key, "h1", { lastActivityAt: NOW - BULK_IDLE_MS - 1 });

    const items = buildBulkArchiveItems({
      workspaces: [wClean, wDirty, wUnpushed, wBoth],
      threads: [tClean, tDirty, tUnpushed, tBoth],
      projects: [p],
      pullRequests: {
        [wDirty.key]: makePr(10, "merged"),
        [wUnpushed.key]: makePr(11, "merged"),
        [wBoth.key]: makePr(12, "merged"),
      },
      gitStatus: {
        [wDirty.key]: { isDirty: true, aheadOfOrigin: 0 },
        [wUnpushed.key]: { isDirty: false, aheadOfOrigin: 3 },
        [wBoth.key]: { isDirty: true, aheadOfOrigin: 2 },
      },
      pinnedKeys: new Set(),
      activeWorkspaceKey: null,
      now: NOW,
    });

    const byKey = new Map(items.map((item) => [item.workspace.key, item]));
    assert.deepEqual(byKey.get(wClean.key)?.heldReasons, []);
    assert.deepEqual(byKey.get(wDirty.key)?.heldReasons, ["dirty"]);
    assert.deepEqual(byKey.get(wUnpushed.key)?.heldReasons, ["unpushed"]);
    assert.equal(byKey.get(wUnpushed.key)?.aheadOfOrigin, 3);
    assert.deepEqual(byKey.get(wBoth.key)?.heldReasons, ["dirty", "unpushed"]);

    assert.deepEqual([...pickBulkArchiveKeys(items, "done")], [wClean.key]);
    assert.deepEqual([...pickBulkArchiveKeys(items, "merged")], []);
    assert.deepEqual([...pickBulkArchiveKeys(items, "idle")], [wClean.key]);
    assert.deepEqual([...pickBulkArchiveKeys(items, "all")], [wClean.key]);
    assert.deepEqual([...pickBulkArchiveKeys(items, "none")], []);
  });
});
