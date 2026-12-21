import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { makeHost, makeProject, makeThread, makeWorkspace } from "./fixtures.js";
import { buildRemoveProjectInfo, pickProjectCommandWorkspaceId } from "./project-ops.js";

describe("pickProjectCommandWorkspaceId", () => {
  it("picks a non-background workspace on the host excluding the given project", () => {
    const wsTarget = makeWorkspace("ws-target", "h1:p1", "h1");
    const wsBg = makeWorkspace("ws-bg", "h1:p2", "h1", { background: true });
    const wsOtherHost = makeWorkspace("ws-h2", "h2:p2", "h2");
    const wsValid = makeWorkspace("ws-valid", "h1:p3", "h1");

    assert.equal(
      pickProjectCommandWorkspaceId("h1", "h1:p1", [wsTarget, wsBg, wsOtherHost, wsValid], null),
      "ws-valid",
    );
  });

  it("prefers a workspace other than the active workspace and falls back when it is the only one", () => {
    const wsActive = makeWorkspace("ws-active", "h1:p2", "h1");
    const wsIdle = makeWorkspace("ws-idle", "h1:p3", "h1");

    assert.equal(
      pickProjectCommandWorkspaceId("h1", "h1:p1", [wsActive, wsIdle], wsActive.key),
      "ws-idle",
    );
    assert.equal(
      pickProjectCommandWorkspaceId("h1", "h1:p1", [wsActive], wsActive.key),
      "ws-active",
    );
  });

  it("allows any non-background workspace on the host when excludeProjectKey is null", () => {
    const wsOwn = makeWorkspace("ws-own", "h1:p1", "h1");
    assert.equal(
      pickProjectCommandWorkspaceId("h1", null, [wsOwn], wsOwn.key),
      "ws-own",
    );
  });

  it("returns null when no other non-background workspace exists on the host", () => {
    const wsTarget = makeWorkspace("ws-target", "h1:p1", "h1");
    const wsBg = makeWorkspace("ws-bg", "h1:p2", "h1", { background: true });
    const wsOtherHost = makeWorkspace("ws-h2", "h2:p2", "h2");

    assert.equal(
      pickProjectCommandWorkspaceId("h1", "h1:p1", [wsTarget, wsBg, wsOtherHost], null),
      null,
    );
  });
});

describe("buildRemoveProjectInfo", () => {
  it("computes counts and removable placements for a single online host", () => {
    const h1 = makeHost("h1", { label: "Laptop", online: true });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const pOther = makeProject("pOther", "h1", { name: "Beta" });
    const wsLocal = makeWorkspace("ws1", p1.key, "h1", { kind: "local_checkout" });
    const wsWt = makeWorkspace("ws2", p1.key, "h1", { kind: "worktree" });
    const wsBg = makeWorkspace("wsBg", p1.key, "h1", { kind: "worktree", background: true });
    const wsOther = makeWorkspace("wsOther", pOther.key, "h1");

    const tRunning = makeThread("t1", wsLocal.key, "h1", { status: "running" });
    const tInit = makeThread("t2", wsWt.key, "h1", { status: "initializing" });
    const tIdle = makeThread("t3", wsWt.key, "h1", { status: "idle" });
    const tBg = makeThread("tBg", wsBg.key, "h1", { status: "running", background: true });
    const tOther = makeThread("tOther", wsOther.key, "h1", { status: "running" });

    const info = buildRemoveProjectInfo({
      name: "Alpha",
      placements: [p1],
      workspaces: [wsLocal, wsWt, wsBg, wsOther],
      threads: [tRunning, tInit, tIdle, tBg, tOther],
      hosts: [h1],
      activeWorkspaceKey: wsOther.key,
    });

    assert.equal(info.workspaceCount, 2);
    assert.equal(info.threadCount, 3);
    assert.equal(info.runningCount, 2);
    assert.equal(info.worktreeCount, 1);
    assert.deepEqual(info.onlineHosts, ["Laptop"]);
    assert.deepEqual(info.offlineHosts, []);
    assert.deepEqual(info.blockedHosts, []);
    assert.deepEqual(info.removablePlacementKeys, [p1.key]);
    assert.deepEqual(info.threadKeys, [tRunning.key, tInit.key, tIdle.key]);
    assert.equal(info.canRemove, true);
  });

  it("reports offline hosts separately from online removable hosts", () => {
    const h1 = makeHost("h1", { label: "Laptop", online: true });
    const h2 = makeHost("h2", { label: "Mini", online: false });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p2", "h2", { name: "Alpha" });
    const ws1 = makeWorkspace("ws1", p1.key, "h1");
    const wsOther = makeWorkspace("wsOther", "h1:other", "h1");
    const ws2 = makeWorkspace("ws2", p2.key, "h2", { kind: "worktree" });
    const t1 = makeThread("t1", ws1.key, "h1");
    const t2 = makeThread("t2", ws2.key, "h2");

    const info = buildRemoveProjectInfo({
      name: "Alpha",
      placements: [p1, p2],
      workspaces: [ws1, wsOther, ws2],
      threads: [t1, t2],
      hosts: [h1, h2],
      activeWorkspaceKey: null,
    });

    assert.equal(info.workspaceCount, 1);
    assert.equal(info.threadCount, 1);
    assert.equal(info.worktreeCount, 0);
    assert.deepEqual(info.onlineHosts, ["Laptop"]);
    assert.deepEqual(info.offlineHosts, ["Mini"]);
    assert.deepEqual(info.blockedHosts, []);
    assert.deepEqual(info.removablePlacementKeys, [p1.key]);
    assert.deepEqual(info.threadKeys, [t1.key]);
    assert.equal(info.canRemove, true);
  });

  it("excludes blocked hosts from counts when another host is removable and counts permission-waiting threads", () => {
    const h1 = makeHost("h1", { label: "Laptop", online: true });
    const h2 = makeHost("h2", { label: "Solo", online: true });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p2", "h2", { name: "Alpha" });
    const ws1 = makeWorkspace("ws1", p1.key, "h1");
    const wsOther = makeWorkspace("wsOther", "h1:other", "h1");
    const ws2 = makeWorkspace("ws2", p2.key, "h2", { kind: "worktree" });
    const tPerm = makeThread("tPerm", ws1.key, "h1", {
      status: "idle",
      attentionReason: "permission",
    });
    const tBlocked = makeThread("tBlocked", ws2.key, "h2", { status: "running" });

    const info = buildRemoveProjectInfo({
      name: "Alpha",
      scope: "project",
      placements: [p1, p2],
      workspaces: [ws1, wsOther, ws2],
      threads: [tPerm, tBlocked],
      hosts: [h1, h2],
      activeWorkspaceKey: null,
    });

    assert.equal(info.workspaceCount, 1);
    assert.equal(info.threadCount, 1);
    assert.equal(info.runningCount, 1);
    assert.equal(info.worktreeCount, 0);
    assert.deepEqual(info.onlineHosts, ["Laptop"]);
    assert.deepEqual(info.blockedHosts, ["Solo"]);
    assert.deepEqual(info.removablePlacementKeys, [p1.key]);
    assert.deepEqual(info.threadKeys, [tPerm.key]);
    assert.equal(info.canRemove, true);
  });

  it("blocks removal when the project is the only project on an online host", () => {
    const h1 = makeHost("h1", { label: "Solo", online: true });
    const p1 = makeProject("p1", "h1", { name: "Only" });
    const ws1 = makeWorkspace("ws1", p1.key, "h1");
    const t1 = makeThread("t1", ws1.key, "h1");

    const info = buildRemoveProjectInfo({
      name: "Only",
      placements: [p1],
      workspaces: [ws1],
      threads: [t1],
      hosts: [h1],
      activeWorkspaceKey: null,
    });

    assert.equal(info.workspaceCount, 1);
    assert.equal(info.threadCount, 1);
    assert.deepEqual(info.onlineHosts, []);
    assert.deepEqual(info.offlineHosts, []);
    assert.deepEqual(info.blockedHosts, ["Solo"]);
    assert.deepEqual(info.removablePlacementKeys, []);
    assert.equal(info.canRemove, false);
  });
});
