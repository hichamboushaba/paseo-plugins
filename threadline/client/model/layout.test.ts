import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_LAYOUT, layoutSchema, type Layout } from "../../shared/layout.js";
import { makeLayout } from "./fixtures.js";
import {
  collapseAll,
  collapseKey,
  createGroup,
  createLayoutSaver,
  deleteGroup,
  expandAll,
  hideProject,
  isDefaultDisplayOptions,
  moveGroup,
  moveInOrder,
  movePin,
  moveProject,
  pinThread,
  removeFoldedThreads,
  removeFromOrder,
  removeProjectFromLayout,
  renameGroup,
  resetDisplayOptions,
  setCollapsed,
  setColorProviderIcons,
  setDensity,
  setDisplayOption,
  setFoldEmptyWorkspaces,
  setGroupBy,
  setHideEmptyProjects,
  setShowActivityTime,
  setShowAttentionFilters,
  setShowBranches,
  setShowDiffStats,
  setShowHeadingCounts,
  setShowIndentGuides,
  setShowPrChecks,
  setShowPrConflicts,
  setShowProjectIcons,
  setShowPrReview,
  setShowPullRequests,
  setShowSearch,
  setSort,
  setThreadFolded,
  setUnreadFirst,
  stepGroup,
  stepInOrder,
  stepPin,
  stepProject,
  unhideAllProjects,
  unhideProject,
  unpinThread,
  updateGroup,
  type LayoutReadResult,
  type LayoutWriteResult,
} from "./layout.js";

describe("layout options and groups", () => {
  it("updates sort, unreadFirst, and hideEmptyProjects", () => {
    let layout = makeLayout();
    layout = setSort(layout, "created");
    assert.equal(layout.sort, "created");
    assert.equal(setSort(layout, "created"), layout);

    layout = setUnreadFirst(layout, true);
    assert.equal(layout.unreadFirst, true);
    assert.equal(setUnreadFirst(layout, true), layout);
    layout = setHideEmptyProjects(layout, true);
    assert.equal(layout.hideEmptyProjects, true);
    assert.equal(setHideEmptyProjects(layout, true), layout);

    layout = setDensity(layout, "roomy");
    assert.equal(layout.density, "roomy");
    assert.equal(setDensity(layout, "roomy"), layout);

    layout = setShowActivityTime(layout, false);
    assert.equal(layout.showActivityTime, false);
    assert.equal(setShowActivityTime(layout, false), layout);

    layout = setShowDiffStats(layout, true);
    assert.equal(layout.showDiffStats, true);
    assert.equal(setShowDiffStats(layout, true), layout);

    layout = setShowProjectIcons(layout, false);
    assert.equal(layout.showProjectIcons, false);
    assert.equal(setShowProjectIcons(layout, false), layout);

    layout = setShowSearch(layout, false);
    assert.equal(layout.showSearch, false);
    assert.equal(setShowSearch(layout, false), layout);

    layout = setShowBranches(layout, false);
    assert.equal(layout.showBranches, false);
    assert.equal(setShowBranches(layout, false), layout);

    layout = setShowAttentionFilters(layout, false);
    assert.equal(layout.showAttentionFilters, false);
    assert.equal(setShowAttentionFilters(layout, false), layout);

    layout = setFoldEmptyWorkspaces(layout, false);
    assert.equal(layout.foldEmptyWorkspaces, false);
    assert.equal(setFoldEmptyWorkspaces(layout, false), layout);

    layout = setColorProviderIcons(layout, false);
    assert.equal(layout.colorProviderIcons, false);
    assert.equal(setColorProviderIcons(layout, false), layout);

    layout = setShowHeadingCounts(layout, false);
    assert.equal(layout.showHeadingCounts, false);
    assert.equal(setShowHeadingCounts(layout, false), layout);

    layout = setShowIndentGuides(layout, false);
    assert.equal(layout.showIndentGuides, false);
    assert.equal(setShowIndentGuides(layout, false), layout);

    layout = setShowPullRequests(layout, false);
    assert.equal(layout.showPullRequests, false);
    assert.equal(setShowPullRequests(layout, false), layout);

    layout = setShowPrChecks(layout, false);
    assert.equal(layout.showPrChecks, false);
    assert.equal(setShowPrChecks(layout, false), layout);

    layout = setShowPrReview(layout, false);
    assert.equal(layout.showPrReview, false);
    assert.equal(setShowPrReview(layout, false), layout);

    layout = setShowPrConflicts(layout, false);
    assert.equal(layout.showPrConflicts, false);
    assert.equal(setShowPrConflicts(layout, false), layout);

    layout = setDisplayOption(layout, "showPrConflicts", true);
    assert.equal(layout.showPrConflicts, true);
    assert.equal(setDisplayOption(layout, "showPrConflicts", true), layout);
  });

  it("resets only display options while preserving user organization", () => {
    const clean = makeLayout({
      groups: [{ id: "g1", name: "Work", projects: ["h1:p1"] }],
      projects: ["h1:p1", "h1:p2"],
      pins: ["h1:t1"],
      collapsed: ["group:g1"],
      foldedThreads: ["h1:t2"],
      hiddenProjects: ["h1:p3"],
    });
    assert.equal(isDefaultDisplayOptions(clean), true);
    assert.equal(resetDisplayOptions(clean), clean);

    const customized = makeLayout({
      sort: "title",
      density: "compact",
      unreadFirst: true,
      hideEmptyProjects: true,
      showActivityTime: false,
      showDiffStats: true,
      showProjectIcons: false,
      showSearch: false,
      showBranches: false,
      showAttentionFilters: false,
      foldEmptyWorkspaces: false,
      colorProviderIcons: false,
      showHeadingCounts: false,
      showIndentGuides: false,
      showPullRequests: false,
      showPrChecks: false,
      showPrReview: false,
      showPrConflicts: false,
      groups: clean.groups,
      projects: clean.projects,
      pins: clean.pins,
      collapsed: clean.collapsed,
      foldedThreads: clean.foldedThreads,
      hiddenProjects: clean.hiddenProjects,
    });
    assert.equal(isDefaultDisplayOptions(customized), false);

    const reset = resetDisplayOptions(customized);
    assert.equal(isDefaultDisplayOptions(reset), true);
    assert.equal(reset.sort, DEFAULT_LAYOUT.sort);
    assert.equal(reset.density, DEFAULT_LAYOUT.density);
    assert.equal(reset.unreadFirst, DEFAULT_LAYOUT.unreadFirst);
    assert.equal(reset.hideEmptyProjects, DEFAULT_LAYOUT.hideEmptyProjects);
    assert.equal(reset.showActivityTime, DEFAULT_LAYOUT.showActivityTime);
    assert.equal(reset.showDiffStats, DEFAULT_LAYOUT.showDiffStats);
    assert.equal(reset.showProjectIcons, DEFAULT_LAYOUT.showProjectIcons);
    assert.equal(reset.showSearch, DEFAULT_LAYOUT.showSearch);
    assert.equal(reset.showBranches, DEFAULT_LAYOUT.showBranches);
    assert.equal(reset.showAttentionFilters, DEFAULT_LAYOUT.showAttentionFilters);
    assert.equal(reset.foldEmptyWorkspaces, DEFAULT_LAYOUT.foldEmptyWorkspaces);
    assert.equal(reset.colorProviderIcons, DEFAULT_LAYOUT.colorProviderIcons);
    assert.equal(reset.showHeadingCounts, DEFAULT_LAYOUT.showHeadingCounts);
    assert.equal(reset.showIndentGuides, DEFAULT_LAYOUT.showIndentGuides);
    assert.equal(reset.showPullRequests, DEFAULT_LAYOUT.showPullRequests);
    assert.equal(reset.showPrChecks, DEFAULT_LAYOUT.showPrChecks);
    assert.equal(reset.showPrReview, DEFAULT_LAYOUT.showPrReview);
    assert.equal(reset.showPrConflicts, DEFAULT_LAYOUT.showPrConflicts);

    assert.deepEqual(reset.groups, clean.groups);
    assert.deepEqual(reset.projects, clean.projects);
    assert.deepEqual(reset.pins, clean.pins);
    assert.deepEqual(reset.collapsed, clean.collapsed);
    assert.deepEqual(reset.foldedThreads, clean.foldedThreads);
    assert.deepEqual(reset.hiddenProjects, clean.hiddenProjects);
  });

  it("includes groupBy in display defaults and reset while preserving order lists", () => {
    const parsed = layoutSchema.parse({});
    assert.equal(parsed.groupBy, "project");
    assert.deepEqual(parsed.workspaceOrder, []);
    assert.deepEqual(parsed.threadOrder, []);
    assert.deepEqual(parsed.hostOrder, []);

    const withOrders = makeLayout({
      workspaceOrder: ["h1:w1", "h1:w2"],
      threadOrder: ["h1:t1"],
      hostOrder: ["h2", "h1"],
    });
    assert.equal(isDefaultDisplayOptions(withOrders), true);
    assert.equal(resetDisplayOptions(withOrders), withOrders);

    const switched = setGroupBy(withOrders, "status");
    assert.equal(switched.groupBy, "status");
    assert.equal(setGroupBy(switched, "status"), switched);
    assert.equal(isDefaultDisplayOptions(switched), false);

    const reset = resetDisplayOptions(switched);
    assert.equal(reset.groupBy, "project");
    assert.deepEqual(reset.workspaceOrder, ["h1:w1", "h1:w2"]);
    assert.deepEqual(reset.threadOrder, ["h1:t1"]);
    assert.deepEqual(reset.hostOrder, ["h2", "h1"]);
  });

  it("scopes expandAll to the current mode and strips prefixes in removeProjectFromLayout", () => {
    assert.equal(collapseKey("project", "h1:p1"), "h1:p1");
    assert.equal(collapseKey("status", "status:idle"), "status/status:idle");
    assert.equal(collapseKey("host", "h1:p1"), "host/h1:p1");
    assert.equal(collapseKey("recent", "pinned"), "recent/pinned");

    const layout = makeLayout({
      groupBy: "status",
      collapsed: [
        "h1:p1",
        "group:g1",
        "status/status:idle",
        "status/pinned",
        "host/h1:p1",
        "host/workspace:h1:w1",
        "recent/pinned",
      ],
      workspaceOrder: ["h1:w1", "h1:w2"],
      threadOrder: ["h1:t1", "h1:t2"],
    });

    const expandedStatus = expandAll(layout);
    assert.deepEqual(expandedStatus.collapsed, [
      "h1:p1",
      "group:g1",
      "host/h1:p1",
      "host/workspace:h1:w1",
      "recent/pinned",
    ]);
    assert.equal(expandAll(expandedStatus), expandedStatus);

    const expandedProject = expandAll(expandedStatus, "project");
    assert.deepEqual(expandedProject.collapsed, [
      "host/h1:p1",
      "host/workspace:h1:w1",
      "recent/pinned",
    ]);

    const cleaned = removeProjectFromLayout(
      layout,
      ["h1:p1"],
      ["h1:t1"],
      ["h1:w1"],
    );
    assert.deepEqual(cleaned.collapsed, [
      "group:g1",
      "status/status:idle",
      "status/pinned",
      "recent/pinned",
    ]);
    assert.deepEqual(cleaned.workspaceOrder, ["h1:w2"]);
    assert.deepEqual(cleaned.threadOrder, ["h1:t2"]);
    assert.equal(removeProjectFromLayout(cleaned, ["h1:p1"], ["h1:t1"], ["h1:w1"]), cleaned);
  });

  it("moves and steps keys within a manual order scope and cleans order lists idempotently", () => {
    const base = makeLayout({
      workspaceOrder: ["other:w1", "other:w2"],
      threadOrder: ["h1:t1", "h1:t2"],
    });

    const moved = moveInOrder(base, "workspaces", "h1:w3", "h1:w1", false, [
      "h1:w1",
      "h1:w2",
      "h1:w3",
    ]);
    assert.deepEqual(moved.workspaceOrder, ["other:w1", "other:w2", "h1:w3", "h1:w1", "h1:w2"]);
    assert.equal(
      moveInOrder(moved, "workspaces", "h1:w1", "h1:w1", false, ["h1:w3", "h1:w1", "h1:w2"]),
      moved,
    );
    assert.equal(
      moveInOrder(moved, "workspaces", "h1:w3", "h1:w1", false, ["h1:w3", "h1:w1", "h1:w2"]),
      moved,
    );

    const stepped = stepInOrder(moved, "workspaces", "h1:w3", "down", [
      "h1:w3",
      "h1:w1",
      "h1:w2",
    ]);
    assert.deepEqual(stepped.workspaceOrder, ["other:w1", "other:w2", "h1:w1", "h1:w3", "h1:w2"]);
    assert.equal(stepInOrder(stepped, "workspaces", "h1:w1", "up", ["h1:w1", "h1:w3", "h1:w2"]), stepped);

    const hostMoved = moveInOrder(stepped, "hosts", "h2", "h1", false, ["h1", "h2"]);
    assert.deepEqual(hostMoved.hostOrder, ["h2", "h1"]);

    const afterArchive = removeFromOrder(hostMoved, ["h1:w3"], ["h1:t1"]);
    assert.deepEqual(afterArchive.workspaceOrder, ["other:w1", "other:w2", "h1:w1", "h1:w2"]);
    assert.deepEqual(afterArchive.threadOrder, ["h1:t2"]);
    assert.equal(removeFromOrder(afterArchive, ["missing"], ["missing"]), afterArchive);
  });

  it("folds, unfolds, and removes folded threads idempotently", () => {
    let layout = makeLayout();
    assert.equal(setThreadFolded(layout, "h1:p1", false), layout);
    assert.equal(removeFoldedThreads(layout, ["h1:p1"]), layout);

    layout = setThreadFolded(layout, "h1:p1", true);
    assert.deepEqual(layout.foldedThreads, ["h1:p1"]);
    assert.equal(setThreadFolded(layout, "h1:p1", true), layout);

    layout = setThreadFolded(layout, "h1:p2", true);
    assert.deepEqual(layout.foldedThreads, ["h1:p1", "h1:p2"]);

    layout = setThreadFolded(layout, "h1:p1", false);
    assert.deepEqual(layout.foldedThreads, ["h1:p2"]);
    assert.equal(setThreadFolded(layout, "h1:p1", false), layout);

    assert.equal(removeFoldedThreads(layout, []), layout);
    assert.equal(removeFoldedThreads(layout, ["h1:missing"]), layout);
    layout = removeFoldedThreads(layout, ["h1:p2", "h1:other"]);
    assert.deepEqual(layout.foldedThreads, []);
  });

  it("removes a project and its related entries from layout idempotently", () => {
    let layout = makeLayout({
      groups: [
        { id: "g1", name: "Work", projects: ["h1:p1", "h2:p1", "h1:keep"] },
        { id: "g2", name: "Other", projects: ["h2:p1"] },
      ],
      projects: ["h1:p1", "h1:keep", "h2:p1"],
      hiddenProjects: ["h1:p1", "h1:keep"],
      collapsed: [
        "h1:p1",
        "host:h1:p1",
        "host:h2:p1",
        "workspace:h1:w1",
        "workspace:h1:w1@h1:parent",
        "workspace:h1:w10",
        "h1:keep",
        "group:g1",
      ],
      pins: ["h1:t1", "h1:keep-pin"],
      foldedThreads: ["h1:t1", "h1:t2", "h1:keep-fold"],
    });

    layout = removeProjectFromLayout(layout, ["h1:p1", "h2:p1"], ["h1:t1", "h1:t2"], ["h1:w1"]);
    assert.deepEqual(layout.groups[0].projects, ["h1:keep"]);
    assert.deepEqual(layout.groups[1].projects, []);
    assert.deepEqual(layout.projects, ["h1:keep"]);
    assert.deepEqual(layout.hiddenProjects, ["h1:keep"]);
    assert.deepEqual(layout.collapsed, ["workspace:h1:w10", "h1:keep", "group:g1"]);
    assert.deepEqual(layout.pins, ["h1:keep-pin"]);
    assert.deepEqual(layout.foldedThreads, ["h1:keep-fold"]);

    assert.equal(removeProjectFromLayout(layout, ["h1:p1", "h2:p1"], ["h1:t1"], ["h1:w1"]), layout);
  });

  it("creates and updates group appearance idempotently", () => {
    let layout = makeLayout();
    layout = createGroup(layout, "g1", "Work", { color: "blue", icon: "Briefcase" });
    assert.deepEqual(layout.groups[0], {
      id: "g1",
      name: "Work",
      projects: [],
      color: "blue",
      icon: "Briefcase",
    });
    assert.equal(
      updateGroup(layout, "g1", { name: "Work", color: "blue", icon: "Briefcase" }),
      layout,
    );
    assert.equal(updateGroup(layout, "missing", { color: "red" }), layout);

    layout = updateGroup(layout, "g1", { color: "teal", icon: null });
    assert.deepEqual(layout.groups[0], {
      id: "g1",
      name: "Work",
      projects: [],
      color: "teal",
      icon: null,
    });
  });

  it("collapses all and expands all idempotently", () => {
    let layout = makeLayout({ collapsed: ["a"] });
    layout = collapseAll(layout, ["a", "b", "c"]);
    assert.deepEqual(layout.collapsed, ["a", "b", "c"]);
    assert.equal(collapseAll(layout, ["b", "c"]), layout);

    layout = expandAll(layout);
    assert.deepEqual(layout.collapsed, []);
    assert.equal(expandAll(layout), layout);
  });

  it("hides, unhides, and unhides all projects idempotently", () => {
    let layout = makeLayout();
    assert.equal(hideProject(layout, []), layout);
    assert.equal(unhideProject(layout, ["h1:p1"]), layout);
    assert.equal(unhideAllProjects(layout), layout);

    layout = hideProject(layout, ["h1:p1", "h2:p1", "h1:p1"]);
    assert.deepEqual(layout.hiddenProjects, ["h1:p1", "h2:p1"]);
    assert.equal(hideProject(layout, ["h1:p1"]), layout);

    layout = hideProject(layout, ["h1:p2"]);
    assert.deepEqual(layout.hiddenProjects, ["h1:p1", "h2:p1", "h1:p2"]);

    layout = unhideProject(layout, ["h1:p1", "h2:p1"]);
    assert.deepEqual(layout.hiddenProjects, ["h1:p2"]);
    assert.equal(unhideProject(layout, ["h1:missing"]), layout);

    layout = unhideAllProjects(layout);
    assert.deepEqual(layout.hiddenProjects, []);
    assert.equal(unhideAllProjects(layout), layout);
  });

  it("creates, renames, moves, steps, and deletes groups", () => {
    let layout = makeLayout();
    layout = createGroup(layout, "g1", "Work");
    layout = createGroup(layout, "g2", "Personal");
    layout = createGroup(layout, "g3", "OSS");
    assert.deepEqual(
      layout.groups.map((g) => g.name),
      ["Work", "Personal", "OSS"],
    );

    layout = renameGroup(layout, "g2", "Home");
    assert.equal(layout.groups[1].name, "Home");

    layout = moveGroup(layout, "g3", "g1", false);
    assert.deepEqual(
      layout.groups.map((g) => g.id),
      ["g3", "g1", "g2"],
    );

    layout = stepGroup(layout, "g1", "down");
    assert.deepEqual(
      layout.groups.map((g) => g.id),
      ["g3", "g2", "g1"],
    );

    layout = moveProject(layout, ["h1:p1"], { groupId: "g2" });
    layout = deleteGroup(layout, "g2");
    assert.deepEqual(
      layout.groups.map((g) => g.id),
      ["g3", "g1"],
    );
    assert.equal(
      layout.groups.some((g) => g.projects.includes("h1:p1")),
      false,
    );
    assert.equal(layout.projects.includes("h1:p1"), false);
  });
});

describe("setCollapsed", () => {
  it("collapses and expands a single key idempotently", () => {
    let layout = makeLayout();
    layout = setCollapsed(layout, ["group:g1"], true);
    assert.deepEqual(layout.collapsed, ["group:g1"]);
    assert.equal(setCollapsed(layout, ["group:g1"], true), layout);
    layout = setCollapsed(layout, ["group:g1"], false);
    assert.deepEqual(layout.collapsed, []);
    assert.equal(setCollapsed(layout, ["group:g1"], false), layout);
  });

  it("handles merged placements explicitly without flipping the wrong way", () => {
    let layout = makeLayout({ collapsed: ["h2:p1", "pinned"] });
    layout = setCollapsed(layout, ["h1:p1", "h2:p1"], false);
    assert.deepEqual(layout.collapsed, ["pinned"]);

    layout = setCollapsed(layout, ["h1:p1", "h2:p1"], true);
    assert.deepEqual(layout.collapsed, ["pinned", "h1:p1", "h2:p1"]);
    assert.equal(setCollapsed(layout, ["h1:p1", "h2:p1"], true), layout);
  });
});

describe("moveProject", () => {
  it("moves a project into, within, and out of groups", () => {
    let layout = makeLayout({
      groups: [
        { id: "g1", name: "One", projects: ["h1:a", "h1:b"] },
        { id: "g2", name: "Two", projects: ["h1:c"] },
      ],
      projects: ["h1:u1", "h1:u2"],
    });

    // Move ungrouped into group g1 before h1:b
    layout = moveProject(layout, ["h1:u1"], {
      groupId: "g1",
      anchorPlacements: ["h1:b"],
      after: false,
    });
    assert.deepEqual(layout.groups[0].projects, ["h1:a", "h1:u1", "h1:b"]);
    assert.deepEqual(layout.projects, ["h1:u2"]);

    // Move within group g1 after h1:b
    layout = moveProject(layout, ["h1:a"], {
      groupId: "g1",
      anchorPlacements: ["h1:b"],
      after: true,
    });
    assert.deepEqual(layout.groups[0].projects, ["h1:u1", "h1:b", "h1:a"]);

    // Move out of group g1 to ungrouped before h1:u2
    layout = moveProject(layout, ["h1:b"], {
      groupId: null,
      anchorPlacements: ["h1:u2"],
      after: false,
    });
    assert.deepEqual(layout.groups[0].projects, ["h1:u1", "h1:a"]);
    assert.deepEqual(layout.projects, ["h1:b", "h1:u2"]);

    // Move to end of g2
    layout = moveProject(layout, ["h1:b"], { groupId: "g2" });
    assert.deepEqual(layout.groups[1].projects, ["h1:c", "h1:b"]);
    assert.deepEqual(layout.projects, ["h1:u2"]);
  });

  it("moves all placements of a merged project together", () => {
    let layout = makeLayout({
      groups: [
        { id: "g1", name: "One", projects: ["h1:app", "h1:other"] },
        { id: "g2", name: "Two", projects: ["h2:app"] },
      ],
      projects: [],
    });

    layout = moveProject(layout, ["h1:app", "h2:app"], {
      groupId: "g1",
      anchorPlacements: ["h1:other"],
      after: true,
    });
    assert.deepEqual(layout.groups[0].projects, ["h1:other", "h1:app", "h2:app"]);
    assert.deepEqual(layout.groups[1].projects, []);
  });

  it("seeds ungrouped order from shownUngroupedPlacements when moving a never-moved project", () => {
    let layout = makeLayout({
      groups: [{ id: "g1", name: "One", projects: [] }],
      projects: [],
    });

    layout = moveProject(
      layout,
      ["h1:c"],
      { groupId: null, anchorPlacements: ["h1:a"], after: false },
      ["h1:a", "h1:b", "h1:c"],
    );
    assert.deepEqual(layout.projects, ["h1:c", "h1:a", "h1:b"]);

    // Moving a never-moved ungrouped project into a group preserves the rest of the shown order
    let layout2 = makeLayout({
      groups: [{ id: "g1", name: "One", projects: [] }],
      projects: [],
    });
    layout2 = moveProject(layout2, ["h1:a"], { groupId: "g1" }, ["h1:a", "h1:b", "h1:c"]);
    assert.deepEqual(layout2.groups[0].projects, ["h1:a"]);
    assert.deepEqual(layout2.projects, ["h1:b", "h1:c"]);
  });

  it("steps a project up and down within its section including merged entries", () => {
    let layout = makeLayout({
      groups: [{ id: "g1", name: "One", projects: ["h1:a", "h2:a", "h1:b"] }],
    });
    layout = stepProject(layout, ["h1:b"], "up", [["h1:a", "h2:a"], ["h1:b"]]);
    assert.deepEqual(layout.groups[0].projects, ["h1:b", "h1:a", "h2:a"]);

    layout = stepProject(layout, ["h1:b"], "down", [["h1:b"], ["h1:a", "h2:a"]]);
    assert.deepEqual(layout.groups[0].projects, ["h1:a", "h2:a", "h1:b"]);
  });
});

describe("pins", () => {
  it("pins, moves, steps, and unpins threads", () => {
    let layout = makeLayout();
    layout = pinThread(layout, "t1");
    layout = pinThread(layout, "t2");
    layout = pinThread(layout, "t3", 1);
    assert.deepEqual(layout.pins, ["t1", "t3", "t2"]);

    layout = movePin(layout, "t2", "t1", false);
    assert.deepEqual(layout.pins, ["t2", "t1", "t3"]);

    layout = stepPin(layout, "t2", "down");
    assert.deepEqual(layout.pins, ["t1", "t2", "t3"]);

    layout = unpinThread(layout, "t2");
    assert.deepEqual(layout.pins, ["t1", "t3"]);
    assert.equal(unpinThread(layout, "missing"), layout);
  });

  it("steps among visible pinned threads even when stale pins exist", () => {
    let layout = makeLayout({ pins: ["gone", "A", "B"] });
    assert.equal(stepPin(layout, "A", "up", ["A", "B"]), layout);
    assert.equal(stepPin(layout, "B", "down", ["A", "B"]), layout);

    layout = stepPin(layout, "A", "down", ["A", "B"]);
    assert.deepEqual(layout.pins, ["gone", "B", "A"]);

    layout = stepPin(layout, "A", "up", ["B", "A"]);
    assert.deepEqual(layout.pins, ["gone", "A", "B"]);
  });
});

describe("createLayoutSaver", () => {
  it("shows two quick edits immediately and saves both sequentially", async () => {
    let server: Layout = makeLayout();
    let rev = 1;
    const writes: { revision: string; values: Layout }[] = [];
    const updates: Layout[] = [];
    const errors: string[] = [];

    let releaseFirst!: () => void;
    const firstWriteStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let allowFirstFinish!: () => void;
    const firstWriteGate = new Promise<void>((resolve) => {
      allowFirstFinish = resolve;
    });

    const saver = createLayoutSaver({
      initial: { values: server, revision: "r1" },
      read: async () => ({ status: "ready", values: server, revision: `r${rev}` }),
      write: async (revision, values): Promise<LayoutWriteResult> => {
        writes.push({ revision, values });
        if (writes.length === 1) {
          releaseFirst();
          await firstWriteGate;
        }
        if (revision !== `r${rev}`) {
          return { status: "conflict", error: "conflict" };
        }
        rev += 1;
        server = values;
        return { status: "saved", values: server, revision: `r${rev}` };
      },
      onUpdate: ({ values }) => updates.push(values),
      onError: (message) => errors.push(message),
    });

    const p1 = saver.edit((l) => pinThread(l, "t1"));
    await firstWriteStarted;
    const p2 = saver.edit((l) => setSort(l, "title"));

    assert.deepEqual(saver.getDisplayed().pins, ["t1"]);
    assert.equal(saver.getDisplayed().sort, "title");

    allowFirstFinish();
    await Promise.all([p1, p2]);

    assert.equal(errors.length, 0);
    assert.equal(writes.length, 2);
    assert.equal(writes[0].revision, "r1");
    assert.equal(writes[1].revision, "r2");
    assert.deepEqual(server.pins, ["t1"]);
    assert.equal(server.sort, "title");
    // Displayed never flickered back to sort: "updated" after the first write settled
    assert.equal(updates[updates.length - 2].sort, "title");
    assert.deepEqual(updates[updates.length - 2].pins, ["t1"]);
  });

  it("retries on conflict against the newest document", async () => {
    let server: Layout = makeLayout({ pins: ["remote"] });
    let rev = 2;
    let reads = 0;
    const writes: { revision: string; values: Layout }[] = [];
    const errors: string[] = [];

    const saver = createLayoutSaver({
      initial: { values: makeLayout(), revision: "r1" },
      read: async (): Promise<LayoutReadResult> => {
        reads += 1;
        return { status: "ready", values: server, revision: `r${rev}` };
      },
      write: async (revision, values): Promise<LayoutWriteResult> => {
        writes.push({ revision, values });
        if (revision !== `r${rev}`) {
          return { status: "conflict", error: "stale revision" };
        }
        rev += 1;
        server = values;
        return { status: "saved", values: server, revision: `r${rev}` };
      },
      onUpdate: () => {},
      onError: (message) => errors.push(message),
    });

    await saver.edit((l) => pinThread(l, "local"));

    assert.equal(errors.length, 0);
    assert.equal(reads, 1);
    assert.equal(writes.length, 2);
    assert.equal(writes[0].revision, "r1");
    assert.equal(writes[1].revision, "r2");
    assert.deepEqual(server.pins, ["remote", "local"]);
    assert.deepEqual(saver.getDisplayed().pins, ["remote", "local"]);
  });

  it("drops an edit on invalid response, reports an error, and continues remaining edits", async () => {
    let server: Layout = makeLayout();
    let rev = 1;
    const errors: string[] = [];
    let attempt = 0;

    const saver = createLayoutSaver({
      initial: { values: server, revision: "r1" },
      read: async () => ({ status: "ready", values: server, revision: `r${rev}` }),
      write: async (revision, values): Promise<LayoutWriteResult> => {
        attempt += 1;
        if (attempt === 1) {
          return { status: "invalid", error: "bad payload" };
        }
        rev += 1;
        server = values;
        return { status: "saved", values: server, revision: `r${rev}` };
      },
      onUpdate: () => {},
      onError: (message) => errors.push(message),
    });

    const p1 = saver.edit((l) => pinThread(l, "bad"));
    const p2 = saver.edit((l) => setSort(l, "created"));
    await Promise.all([p1, p2]);

    assert.deepEqual(errors, ["bad payload"]);
    assert.deepEqual(server.pins, []);
    assert.equal(server.sort, "created");
    assert.deepEqual(saver.getDisplayed().pins, []);
    assert.equal(saver.getDisplayed().sort, "created");
  });

  it("drops an edit on thrown error, reports an error, and continues", async () => {
    let server: Layout = makeLayout();
    const errors: string[] = [];
    let attempt = 0;

    const saver = createLayoutSaver({
      initial: { values: server, revision: "r1" },
      read: async () => ({ status: "ready", values: server, revision: "r1" }),
      write: async (_revision, values): Promise<LayoutWriteResult> => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error("offline");
        }
        server = values;
        return { status: "saved", values: server, revision: "r2" };
      },
      onUpdate: () => {},
      onError: (message) => errors.push(message),
    });

    const p1 = saver.edit((l) => pinThread(l, "dropped"));
    const p2 = saver.edit((l) => setUnreadFirst(l, true));
    await Promise.all([p1, p2]);

    assert.deepEqual(errors, ["offline"]);
    assert.deepEqual(server.pins, []);
    assert.equal(server.unreadFirst, true);
  });

  it("keeps a project collapsed when both devices collapse it concurrently", async () => {
    let server: Layout = makeLayout({ collapsed: ["h1:p1"] });
    let rev = 2;
    let writes = 0;

    const saver = createLayoutSaver({
      initial: { values: makeLayout(), revision: "r1" },
      read: async (): Promise<LayoutReadResult> => ({
        status: "ready",
        values: server,
        revision: `r${rev}`,
      }),
      write: async (revision, values): Promise<LayoutWriteResult> => {
        writes += 1;
        if (revision !== `r${rev}`) {
          return { status: "conflict", error: "stale revision" };
        }
        rev += 1;
        server = values;
        return { status: "saved", values: server, revision: `r${rev}` };
      },
      onUpdate: () => {},
      onError: () => {},
    });

    await saver.edit((l) => setCollapsed(l, ["h1:p1"], true));

    assert.equal(writes, 1);
    assert.deepEqual(server.collapsed, ["h1:p1"]);
    assert.deepEqual(saver.getDisplayed().collapsed, ["h1:p1"]);
  });

  it("applies remote setSaved updates cleanly without clobbering queued local edits", async () => {
    let server: Layout = makeLayout();
    let rev = 1;
    const updates: Layout[] = [];

    let releaseFirst!: () => void;
    const firstWriteStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let allowFirstFinish!: () => void;
    const firstWriteGate = new Promise<void>((resolve) => {
      allowFirstFinish = resolve;
    });

    const saver = createLayoutSaver({
      initial: { values: server, revision: "r1" },
      read: async () => ({ status: "ready", values: server, revision: `r${rev}` }),
      write: async (revision, values): Promise<LayoutWriteResult> => {
        if (revision === "r1") {
          releaseFirst();
          await firstWriteGate;
        }
        if (revision !== `r${rev}`) {
          return { status: "conflict", error: "stale" };
        }
        rev += 1;
        server = values;
        return { status: "saved", values: server, revision: `r${rev}` };
      },
      onUpdate: ({ values }) => updates.push(values),
      onError: () => {},
    });

    // Idle remote update takes effect immediately.
    const remoteIdle = makeLayout({ sort: "created" });
    saver.setSaved(remoteIdle, "r1");
    server = remoteIdle;
    assert.equal(saver.getDisplayed().sort, "created");

    // In-flight local edit + queued second local edit: remote setSaved arriving mid-flush
    // must not clobber queued edits or overwrite the newer saved write result.
    const p1 = saver.edit((l) => pinThread(l, "local-1"));
    await firstWriteStarted;
    const p2 = saver.edit((l) => setUnreadFirst(l, true));
    saver.setSaved(makeLayout({ sort: "title", pins: ["stale-remote"] }), "r2");
    assert.deepEqual(saver.getDisplayed().pins, ["local-1"]);
    assert.equal(saver.getDisplayed().unreadFirst, true);

    allowFirstFinish();
    await Promise.all([p1, p2]);

    assert.deepEqual(saver.getDisplayed().pins, ["local-1"]);
    assert.equal(saver.getDisplayed().unreadFirst, true);
    assert.equal(saver.getDisplayed().sort, "created");
    assert.ok(updates.length > 0);
  });

  it("applies a pending remote setSaved when a flushing edit fails without saving", async () => {
    const errors: string[] = [];
    let releaseFirst!: () => void;
    const firstWriteStarted = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let allowFirstFinish!: () => void;
    const firstWriteGate = new Promise<void>((resolve) => {
      allowFirstFinish = resolve;
    });

    const saver = createLayoutSaver({
      initial: { values: makeLayout(), revision: "r1" },
      read: async () => ({ status: "ready", values: makeLayout(), revision: "r1" }),
      write: async (): Promise<LayoutWriteResult> => {
        releaseFirst();
        await firstWriteGate;
        return { status: "error", error: "network down" };
      },
      onUpdate: () => {},
      onError: (msg) => errors.push(msg),
    });

    const p1 = saver.edit((l) => pinThread(l, "local"));
    await firstWriteStarted;
    saver.setSaved(makeLayout({ sort: "title", pins: ["remote"] }), "r2");
    allowFirstFinish();
    await p1;

    assert.deepEqual(errors, ["network down"]);
    assert.equal(saver.getDisplayed().sort, "title");
    assert.deepEqual(saver.getDisplayed().pins, ["remote"]);
  });
});
