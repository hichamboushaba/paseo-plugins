import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeAttentionCounts,
  filterRowsForAttention,
  threadMatchesAttentionFilter,
} from "./attention-filter.js";
import {
  makeHost,
  makeInput,
  makeLayout,
  makeProject,
  makeThread,
  makeWorkspace,
} from "./fixtures.js";
import { buildRows } from "./rows.js";

describe("attention-filter", () => {
  it("counts needsYou, running (including initializing), and top-level unread while excluding hidden projects and orphans", () => {
    const h1 = makeHost("h1", { label: "Mac" });
    const h2 = makeHost("h2", { label: "Mini" });
    const pVis = makeProject("vis", "h1", { name: "Visible" });
    const pHid = makeProject("hid", "h1", { name: "Hidden" });
    const pHidOther = makeProject("hid", "h2", { name: "Hidden" });
    const wVis = makeWorkspace("wv", pVis.key, "h1");
    const wHid = makeWorkspace("wh", pHid.key, "h1");

    const tPerm = makeThread("perm", wVis.key, "h1", {
      hasPendingPermission: true,
      status: "running",
    });
    const tFail = makeThread("fail", wVis.key, "h1", {
      requiresAttention: true,
      attentionReason: "error",
    });
    const tRun = makeThread("run", wVis.key, "h1", { status: "running" });
    const tInit = makeThread("init", wVis.key, "h1", { status: "initializing" });
    const tUnread = makeThread("unread", wVis.key, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
    });
    const subUnread = makeThread("sub-unread", wVis.key, "h1", {
      parentKey: tRun.key,
      requiresAttention: true,
      attentionReason: "finished",
    });
    const subRun = makeThread("sub-run", wVis.key, "h1", {
      parentKey: tRun.key,
      status: "running",
    });
    const subErr = makeThread("sub-err", wVis.key, "h1", {
      parentKey: tRun.key,
      status: "error",
    });
    const orphan = makeThread("orphan", wVis.key, "h1", {
      parentKey: "h1:missing-parent",
      status: "running",
    });
    const hiddenRun = makeThread("hid-run", wHid.key, "h1", { status: "running" });
    const hiddenPinnedUnread = makeThread("hid-pin", wHid.key, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
    });
    const hiddenPinnedSub = makeThread("hid-pin-sub", wHid.key, "h1", {
      parentKey: hiddenPinnedUnread.key,
      hasPendingPermission: true,
    });

    const layout = makeLayout({
      hiddenProjects: [pHidOther.key],
      pins: [hiddenPinnedUnread.key],
    });
    const projectKeys = {
      [pHid.key]: "shared:hid",
      [pHidOther.key]: "shared:hid",
    };

    const counts = computeAttentionCounts(
      [
        tPerm,
        tFail,
        tRun,
        tInit,
        tUnread,
        subUnread,
        subRun,
        subErr,
        orphan,
        hiddenRun,
        hiddenPinnedUnread,
        hiddenPinnedSub,
      ],
      [wVis, wHid],
      [pVis, pHid, pHidOther],
      projectKeys,
      layout,
      [h1, h2],
    );

    // needsYou: tPerm + tFail + subErr + hiddenPinnedSub = 4
    // running: tRun + tInit + subRun = 3 (orphan & hiddenRun excluded)
    // unread: tUnread + hiddenPinnedUnread = 2 (subUnread excluded)
    assert.deepEqual(counts, { needsYou: 4, running: 3, unread: 2 });
  });

  it("matches individual threads accurately by filter", () => {
    const ws = "h1:w1";
    const tPerm = makeThread("perm", ws, "h1", { attentionReason: "permission" });
    const tErr = makeThread("err", ws, "h1", { status: "error" });
    const tRun = makeThread("run", ws, "h1", { status: "running" });
    const tInit = makeThread("init", ws, "h1", { status: "initializing" });
    const tUnread = makeThread("unread", ws, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
    });

    assert.equal(threadMatchesAttentionFilter(tPerm, false, "needs_you"), true);
    assert.equal(threadMatchesAttentionFilter(tPerm, true, "needs_you"), true);
    assert.equal(threadMatchesAttentionFilter(tErr, true, "needs_you"), true);
    assert.equal(threadMatchesAttentionFilter(tErr, false, "needs_you"), false);
    assert.equal(threadMatchesAttentionFilter(tRun, false, "running"), true);
    assert.equal(threadMatchesAttentionFilter(tInit, true, "running"), true);
    assert.equal(threadMatchesAttentionFilter(tUnread, false, "unread"), true);
    assert.equal(threadMatchesAttentionFilter(tUnread, true, "unread"), false);
  });

  it("filters rows keeping ancestor group, project, host, workspace, and parent headings while dropping folds and hidden rows", () => {
    const h1 = makeHost("h1", { label: "Mac" });
    const h2 = makeHost("h2", { label: "Mini" });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p1", "h2", { name: "Alpha" });
    const pOther = makeProject("other", "h1", { name: "Beta" });
    const pHidden = makeProject("hid", "h1", { name: "Hidden" });
    const w1 = makeWorkspace("w1", p1.key, "h1");
    const wEmpty1 = makeWorkspace("we1", p1.key, "h1");
    const wEmpty2 = makeWorkspace("we2", p1.key, "h1");
    const wOther = makeWorkspace("wo", pOther.key, "h1");

    const parent = makeThread("parent", w1.key, "h1", { title: "Lead" });
    const subRun = makeThread("subRun", w1.key, "h1", {
      parentKey: parent.key,
      status: "running",
      title: "Runner",
    });
    const extraSubs = Array.from({ length: 6 }, (_, i) =>
      makeThread(`s${i}`, w1.key, "h1", {
        parentKey: parent.key,
        status: "idle",
      }),
    );
    const otherUnread = makeThread("otherUnread", wOther.key, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
    });

    const expandedRows = buildRows(
      makeInput({
        hosts: [h1, h2],
        projects: [p1, p2, pOther, pHidden],
        projectKeys: { [p1.key]: "shared:alpha", [p2.key]: "shared:alpha" },
        workspaces: [w1, wEmpty1, wEmpty2, wOther],
        threads: [parent, subRun, otherUnread, ...extraSubs],
        layout: makeLayout({
          groups: [{ id: "g1", name: "Work", projects: [p1.key] }],
          hiddenProjects: [pHidden.key],
        }),
        expanded: new Set([parent.key]),
        hiddenSectionOpen: true,
      }),
    );

    const runningRows = filterRowsForAttention(expandedRows, "running");
    assert.deepEqual(
      runningRows.map((row) => row.key),
      ["group:g1", `project:${p1.key}|${p2.key}`, `host:${p1.key}`, parent.key, subRun.key],
    );
    assert.equal(runningRows.some((r) => r.kind === "empty_fold"), false);
    assert.equal(runningRows.some((r) => r.kind === "hidden_section" || r.kind === "hidden_project"), false);

    const unreadRows = filterRowsForAttention(expandedRows, "unread");
    assert.deepEqual(
      unreadRows.map((row) => row.key),
      [`project:${pOther.key}`, otherUnread.key],
    );

    assert.deepEqual(filterRowsForAttention(expandedRows, "needs_you"), []);
  });

  it("drops divider in Recent mode and keeps host_section ancestors", () => {
    const h1 = makeHost("h1", { label: "Mac" });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const w1 = makeWorkspace("w1", p1.key, "h1");
    const tPin = makeThread("pin", w1.key, "h1", { status: "idle" });
    const tRun = makeThread("run", w1.key, "h1", { status: "running" });

    const recentRows = buildRows(
      makeInput({
        hosts: [h1],
        projects: [p1],
        workspaces: [w1],
        threads: [tPin, tRun],
        layout: makeLayout({ groupBy: "recent", pins: [tPin.key] }),
      }),
    );
    assert.equal(recentRows.some((r) => r.kind === "divider"), true);
    const filteredRecent = filterRowsForAttention(recentRows, "running");
    assert.equal(filteredRecent.some((r) => r.kind === "divider"), false);
    assert.deepEqual(filteredRecent.map((r) => r.key), [tRun.key]);

    const hostRows = buildRows(
      makeInput({
        hosts: [h1],
        projects: [p1],
        workspaces: [w1],
        threads: [tPin, tRun],
        layout: makeLayout({ groupBy: "host" }),
      }),
    );
    assert.deepEqual(
      filterRowsForAttention(hostRows, "running").map((r) => r.key),
      ["host_section:h1", `project:${p1.key}`, `workspace:${w1.key}`, tRun.key],
    );
  });
});
