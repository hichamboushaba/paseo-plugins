import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  getArchiveDecision,
  getMenuItems,
  getRowReadState,
  hasOpenAgentTab,
} from "./menu-items.js";
import {
  makeHost,
  makeInput,
  makeLayout,
  makeProject,
  makeThread,
  makeWorkspace,
} from "./model/fixtures.js";
import { buildRows } from "./model/rows.js";
import type { Row } from "./model/types.js";

function findRow<K extends Row["kind"]>(
  rows: readonly Row[],
  kind: K,
  predicate?: (row: Extract<Row, { kind: K }>) => boolean,
): Extract<Row, { kind: K }> {
  const match = rows.find(
    (row): row is Extract<Row, { kind: K }> =>
      row.kind === kind && (predicate ? predicate(row as Extract<Row, { kind: K }>) : true),
  );
  assert.ok(match, `Expected to find row of kind "${kind}"`);
  return match;
}

describe("getMenuItems", () => {
  const p1 = makeProject("p1", "h1", { name: "Alpha" });
  const p2 = makeProject("p2", "h2", { name: "Alpha" });
  const w1 = makeWorkspace("w1", p1.key, "h1", { branch: "feat/pinned" });
  const w2 = makeWorkspace("w2", p1.key, "h1");
  const wEmpty = makeWorkspace("wEmpty", p1.key, "h1", { directory: "" });
  const tPinned = makeThread("tPinned", w1.key, "h1", { createdAt: 500, lastActivityAt: 500 });
  const tSub = makeThread("tSub", w1.key, "h1", { parentKey: tPinned.key, status: "running", createdAt: 400 });
  const tGroup1 = makeThread("tGroup1", w2.key, "h1", { createdAt: 300 });
  const tGroup2 = makeThread("tGroup2", w2.key, "h1", { createdAt: 200 });
  const hiddenSubs = Array.from({ length: 6 }, (_, i) =>
    makeThread(`sub${i}`, w1.key, "h1", { parentKey: tPinned.key, status: "running", createdAt: 100 - i }),
  );
  const wSolo = makeWorkspace("wSolo", p2.key, "h2");
  const tSolo = makeThread("tSolo", wSolo.key, "h2", { createdAt: 600 });

  const layout = makeLayout({
    groups: [
      { id: "g1", name: "Work", projects: [p1.key, p2.key] },
      { id: "g2", name: "Side", projects: [] },
    ],
    pins: [tPinned.key],
  });

  const rows = buildRows(
    makeInput({
      hosts: [makeHost("h1"), makeHost("h2")],
      projects: [p1, p2],
      projectKeys: { [p1.key]: "shared:alpha", [p2.key]: "shared:alpha" },
      workspaces: [w1, w2, wEmpty, wSolo],
      threads: [tPinned, tSub, tGroup1, tGroup2, tSolo, ...hiddenSubs],
      layout,
      expandedEmptyScopes: new Set([p1.key]),
    }),
  );

  const groups = [
    { id: "g1", name: "Work" },
    { id: "g2", name: "Side" },
  ];

  it("returns items for unpinned top-level thread", () => {
    const row = findRow(rows, "thread", (r) => r.thread.id === "tSolo");
    const withDrag = getMenuItems(row, { canDrag: true });
    assert.deepEqual(
      withDrag.map((i) => i.label),
      ["Rename", "Pin", "New thread in this workspace", "Copy path", "Archive"],
    );
    const withoutDrag = getMenuItems(row, { canDrag: false });
    assert.deepEqual(
      withoutDrag.map((i) => i.label),
      ["Rename", "Pin", "New thread in this workspace", "Copy path", "Archive"],
    );
    const withMarkUnread = getMenuItems(row, { canDrag: true, canMarkUnread: true });
    assert.deepEqual(
      withMarkUnread.map((i) => i.id),
      ["rename", "mark_unread", "pin", "new_thread_in_workspace", "copy_path", "archive"],
    );
    const withMarkRead = getMenuItems(row, { canDrag: true, canMarkRead: true, canMarkUnread: true });
    assert.deepEqual(
      withMarkRead.map((i) => i.id),
      ["rename", "mark_read", "pin", "new_thread_in_workspace", "copy_path", "archive"],
    );
  });

  it("returns items for pinned top-level thread with and without canDrag", () => {
    const row = findRow(rows, "thread", (r) => r.thread.id === "tPinned");
    const withDrag = getMenuItems(row, { canDrag: true });
    assert.deepEqual(
      withDrag.map((i) => i.label),
      ["Rename", "Unpin", "New thread in this workspace", "Copy branch", "Copy path", "Archive"],
    );

    const withoutDrag = getMenuItems(row, {
      canDrag: false,
      canMoveUp: false,
      canMoveDown: true,
    });
    assert.deepEqual(
      withoutDrag.map((i) => i.label),
      [
        "Rename",
        "Unpin",
        "New thread in this workspace",
        "Copy branch",
        "Copy path",
        "Archive",
        "Move up",
        "Move down",
      ],
    );
    assert.equal(withoutDrag.find((i) => i.id === "move_up")?.disabled, true);
    assert.equal(withoutDrag.find((i) => i.id === "move_down")?.disabled, undefined);
  });

  it("returns items for subagent", () => {
    const row = findRow(rows, "thread", (r) => r.thread.id === "tSub");
    assert.deepEqual(
      getMenuItems(row, { canDrag: false, canMarkRead: true, canMarkUnread: true }).map((i) => i.label),
      ["Rename", "Archive"],
    );
  });

  it("returns items for workspace group and empty workspace", () => {
    const groupWs = findRow(rows, "workspace", (r) => r.workspace.id === "w2");
    const emptyWs = findRow(rows, "workspace", (r) => r.workspace.id === "wEmpty");
    assert.deepEqual(
      getMenuItems(groupWs, { canDrag: true }).map((i) => i.label),
      ["Rename workspace", "New thread", "Copy path", "Archive workspace"],
    );
    assert.deepEqual(
      getMenuItems(groupWs, { canDrag: true, canMarkUnread: true }).map((i) => i.id),
      ["rename", "mark_unread", "new_thread", "copy_path", "archive_workspace"],
    );
    assert.deepEqual(
      getMenuItems(groupWs, { canDrag: true, canMarkRead: true }).map((i) => i.id),
      ["rename", "mark_read", "new_thread", "copy_path", "archive_workspace"],
    );
    assert.deepEqual(
      getMenuItems(emptyWs, { canDrag: false }).map((i) => i.label),
      ["Rename workspace", "New thread", "Archive workspace"],
    );
  });

  it("returns items for project including Move to group choices and move actions", () => {
    const row = findRow(rows, "project");
    const withDrag = getMenuItems(row, { canDrag: true, groups });
    assert.deepEqual(
      withDrag.map((i) => i.label),
      [
        "New thread",
        "Move to group",
        "Rename project",
        "Hide from sidebar",
        "Bulk archive…",
        "Remove project…",
      ],
    );
    assert.equal(withDrag.find((i) => i.id === "remove_project")?.danger, true);
    assert.equal(withDrag.find((i) => i.id === "remove_project")?.dividerBefore, true);
    const moveToGroup = withDrag.find((i) => i.id === "move_to_group");
    assert.deepEqual(
      moveToGroup?.children?.map((c) => ({ label: c.label, disabled: c.disabled ?? false })),
      [
        { label: "Work", disabled: true },
        { label: "Side", disabled: false },
        { label: "New group", disabled: false },
        { label: "No group", disabled: false },
      ],
    );

    const withoutDrag = getMenuItems(row, {
      canDrag: false,
      groups,
      canMoveUp: true,
      canMoveDown: false,
    });
    assert.deepEqual(
      withoutDrag.map((i) => i.label),
      [
        "New thread",
        "Move to group",
        "Rename project",
        "Hide from sidebar",
        "Bulk archive…",
        "Move up",
        "Move down",
        "Remove project…",
      ],
    );
    assert.equal(withoutDrag.find((i) => i.id === "move_up")?.disabled, undefined);
    assert.equal(withoutDrag.find((i) => i.id === "move_down")?.disabled, true);

    const searching = getMenuItems(row, { canDrag: false, isSearching: true, groups });
    assert.deepEqual(
      searching.map((i) => i.label),
      [
        "New thread",
        "Move to group",
        "Rename project",
        "Hide from sidebar",
        "Bulk archive…",
        "Remove project…",
      ],
    );
  });

  it("returns items for host heading", () => {
    const row = findRow(rows, "host", (r) => r.hostId === "h1");
    const items = getMenuItems(row, { canDrag: false });
    assert.deepEqual(
      items.map((i) => i.label),
      ["New thread on this host", "Remove from this host…"],
    );
    assert.equal(items[1].danger, true);
    assert.equal(items[1].dividerBefore, true);
  });

  it("returns items for project group with and without canDrag", () => {
    const row = findRow(rows, "group", (r) => r.groupId === "g1");
    assert.deepEqual(
      getMenuItems(row, { canDrag: true }).map((i) => i.label),
      ["Rename", "Edit group", "Bulk archive…", "Delete"],
    );
    assert.deepEqual(
      getMenuItems(row, { canDrag: false }).map((i) => i.label),
      ["Rename", "Edit group", "Bulk archive…", "Delete", "Move up", "Move down"],
    );
    assert.deepEqual(
      getMenuItems(row, { canDrag: false, isSearching: true }).map((i) => i.label),
      ["Rename", "Edit group", "Bulk archive…", "Delete"],
    );
  });

  it("assigns a non-empty icon to every menu item and submenu item", () => {
    for (const row of rows) {
      const items = getMenuItems(row, { canDrag: false, groups });
      for (const item of items) {
        assert.ok(item.icon.length > 0, `Missing icon for ${item.id}`);
        for (const child of item.children ?? []) {
          assert.ok(child.icon.length > 0, `Missing icon for child ${child.id}`);
        }
      }
    }
  });

  it("returns empty list for pinned heading, fold, hidden_section, and hidden_project", () => {
    const pinned = findRow(rows, "pinned");
    const fold = findRow(rows, "fold");
    const emptyFold = findRow(rows, "empty_fold");
    const hiddenSection = {
      kind: "hidden_section" as const,
      key: "hidden" as const,
      depth: 0 as const,
      entry: null,
      group: null,
      collapsed: true,
      count: 1,
    };
    const hiddenProject = {
      kind: "hidden_project" as const,
      key: "hidden:p1",
      depth: 1 as const,
      entry: null,
      group: null,
      name: "Hidden",
      iconRef: { kind: "project" as const, key: "h1:p1", hostId: "h1", id: "p1" },
      defaultRef: { kind: "project" as const, key: "h1:p1", hostId: "h1", id: "p1" },
      hiddenKeys: ["h1:p1"],
    };
    assert.deepEqual(getMenuItems(pinned, { canDrag: false }), []);
    assert.deepEqual(getMenuItems(fold, { canDrag: false }), []);
    assert.deepEqual(getMenuItems(emptyFold, { canDrag: false }), []);
    assert.deepEqual(getMenuItems(hiddenSection, { canDrag: false }), []);
    assert.deepEqual(getMenuItems(hiddenProject, { canDrag: false }), []);
  });

  it("handles hostScoped projects, status_section, divider, host_section, and manual order Move up/down items", () => {
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p2", "h2", { name: "Beta" });
    const w1 = makeWorkspace("w1", p1.key, "h1");
    const w2 = makeWorkspace("w2", p1.key, "h1");
    const w3 = makeWorkspace("w3", p2.key, "h2");
    const t1 = makeThread("t1", w1.key, "h1");
    const t2 = makeThread("t2", w1.key, "h1");
    const t3 = makeThread("t3", w2.key, "h1");
    const t4 = makeThread("t4", w3.key, "h2");

    const hostRows = buildRows(
      makeInput({
        hosts: [makeHost("h1"), makeHost("h2")],
        projects: [p1, p2],
        workspaces: [w1, w2, w3],
        threads: [t1, t2, t3, t4],
        layout: makeLayout({ groupBy: "host", sort: "manual" }),
      }),
    );

    const hostProject = findRow(hostRows, "project", (r) => r.entry === p1.key);
    assert.equal(hostProject.hostScoped, true);
    assert.deepEqual(
      getMenuItems(hostProject, { canDrag: false, groups }).map((i) => i.id),
      ["new_thread", "hide_project", "bulk_archive", "remove_project_host"],
    );

    const hostSection = findRow(hostRows, "host_section", (r) => r.hostId === "h1");
    assert.deepEqual(getMenuItems(hostSection, { canDrag: true }), []);
    assert.deepEqual(getMenuItems(hostSection, { canDrag: false, isSearching: true }), []);
    assert.deepEqual(
      getMenuItems(hostSection, { canDrag: false, canMoveUp: false, canMoveDown: true }).map((i) => ({
        id: i.id,
        disabled: i.disabled ?? false,
      })),
      [
        { id: "move_up", disabled: true },
        { id: "move_down", disabled: false },
      ],
    );

    const wsRow = findRow(hostRows, "workspace", (r) => r.workspace.key === w1.key);
    assert.deepEqual(
      getMenuItems(wsRow, { canDrag: false }).map((i) => i.id),
      ["rename", "new_thread", "copy_path", "archive_workspace", "move_up", "move_down"],
    );

    const orderedThread = findRow(hostRows, "thread", (r) => r.thread.key === t1.key);
    assert.deepEqual(
      getMenuItems(orderedThread, { canDrag: false }).map((i) => i.id),
      ["rename", "pin", "new_thread_in_workspace", "copy_path", "archive", "move_up", "move_down"],
    );

    const statusRows = buildRows(
      makeInput({
        projects: [p1],
        workspaces: [w1],
        threads: [t1],
        layout: makeLayout({ groupBy: "status" }),
      }),
    );
    assert.deepEqual(getMenuItems(findRow(statusRows, "status_section"), { canDrag: false }), []);

    const recentRows = buildRows(
      makeInput({
        projects: [p1],
        workspaces: [w1, w2],
        threads: [t1, t3],
        layout: makeLayout({ groupBy: "recent", pins: [t1.key] }),
      }),
    );
    assert.deepEqual(getMenuItems(findRow(recentRows, "divider"), { canDrag: false }), []);
  });
});

describe("hasOpenAgentTab", () => {
  it("matches only paseo.open-agent-tab.* labels equal to 'true'", () => {
    assert.equal(hasOpenAgentTab({}), false);
    assert.equal(hasOpenAgentTab({ "paseo.open-agent-tab.desktop": "false" }), false);
    assert.equal(hasOpenAgentTab({ "custom.open-agent-tab.desktop": "true" }), false);
    assert.equal(hasOpenAgentTab({ "paseo.open-agent-tab.desktop": "true" }), true);
    assert.equal(
      hasOpenAgentTab({
        "paseo.open-agent-tab.desktop": "false",
        "paseo.open-agent-tab.mobile": "true",
      }),
      true,
    );
  });
});

describe("getArchiveDecision", () => {
  const worktree = makeWorkspace("wt1", "h1:p1", "h1", { kind: "worktree" });
  const otherWorktree = makeWorkspace("wt2", "h1:p1", "h1", { kind: "worktree" });

  it("returns workspace_last for the only thread in a worktree", () => {
    const thread = makeThread("t1", worktree.key, "h1");
    assert.deepEqual(getArchiveDecision(thread, [thread], worktree), {
      kind: "workspace_last",
      running: false,
      sameWorkspaceSubagents: 0,
    });
  });

  it("returns workspace_last for the only thread in a no-project directory workspace", () => {
    const directory = makeWorkspace("dir1", "", "h1", { kind: "directory" });
    const thread = makeThread("t1", directory.key, "h1");
    assert.deepEqual(getArchiveDecision(thread, [thread], directory), {
      kind: "workspace_last",
      running: false,
      sameWorkspaceSubagents: 0,
    });
  });

  it("ignores orphan threads in the workspace when deciding the last thread", () => {
    const thread = makeThread("t1", worktree.key, "h1");
    const orphan = makeThread("orphan", worktree.key, "h1", {
      parentKey: "h1:missing-parent",
    });
    assert.deepEqual(getArchiveDecision(thread, [thread, orphan], worktree), {
      kind: "workspace_last",
      running: false,
      sameWorkspaceSubagents: 0,
    });
  });

  it("does not ask the workspace question when another thread is in the worktree", () => {
    const t1 = makeThread("t1", worktree.key, "h1");
    const t2 = makeThread("t2", worktree.key, "h1");
    assert.deepEqual(getArchiveDecision(t1, [t1, t2], worktree), { kind: "immediate" });

    const runningT1 = makeThread("t1", worktree.key, "h1", { status: "running" });
    assert.deepEqual(getArchiveDecision(runningT1, [runningT1, t2], worktree), {
      kind: "confirm",
      running: true,
      sameWorkspaceSubagents: 0,
    });
  });

  it("asks workspace_last when subagents at two levels are all archived with the parent", () => {
    const parent = makeThread("p", worktree.key, "h1");
    const child = makeThread("c", worktree.key, "h1", { parentKey: parent.key });
    const grandchild = makeThread("gc", worktree.key, "h1", { parentKey: child.key });
    assert.deepEqual(getArchiveDecision(parent, [parent, child, grandchild], worktree), {
      kind: "workspace_last",
      running: false,
      sameWorkspaceSubagents: 2,
    });
  });

  it("does not ask workspace_last when a subagent in the worktree is open in a tab", () => {
    const parent = makeThread("p", worktree.key, "h1");
    const openChild = makeThread("c", worktree.key, "h1", {
      parentKey: parent.key,
      labels: { "paseo.open-agent-tab.desktop": "true" },
    });
    const underOpenChild = makeThread("gc", worktree.key, "h1", {
      parentKey: openChild.key,
    });
    assert.deepEqual(getArchiveDecision(parent, [parent, openChild, underOpenChild], worktree), {
      kind: "immediate",
    });

    const runningParent = makeThread("p", worktree.key, "h1", { status: "running" });
    assert.deepEqual(
      getArchiveDecision(runningParent, [runningParent, openChild, underOpenChild], worktree),
      { kind: "confirm", running: true, sameWorkspaceSubagents: 0 },
    );
  });

  it("treats open-agent-tab label with value 'false' as still archived with parent", () => {
    const parent = makeThread("p", worktree.key, "h1");
    const child = makeThread("c", worktree.key, "h1", {
      parentKey: parent.key,
      labels: { "paseo.open-agent-tab.desktop": "false" },
    });
    assert.deepEqual(getArchiveDecision(parent, [parent, child], worktree), {
      kind: "workspace_last",
      running: false,
      sameWorkspaceSubagents: 1,
    });
  });

  it("stops recursion at a cross-workspace child so its descendants in the original worktree remain", () => {
    const parent = makeThread("p", worktree.key, "h1");
    const crossChild = makeThread("c", otherWorktree.key, "h1", { parentKey: parent.key });
    const grandchildBackInWt = makeThread("gc", worktree.key, "h1", {
      parentKey: crossChild.key,
    });
    assert.deepEqual(
      getArchiveDecision(parent, [parent, crossChild, grandchildBackInWt], worktree),
      { kind: "immediate" },
    );
  });

  it("asks workspace_last for local_checkout, checkout, and directory workspaces too", () => {
    for (const kind of ["local_checkout", "checkout", "directory"] as const) {
      const ws = makeWorkspace(`ws-${kind}`, "h1:p1", "h1", { kind });
      const idle = makeThread("t1", ws.key, "h1");
      assert.deepEqual(getArchiveDecision(idle, [idle], ws), {
        kind: "workspace_last",
        running: false,
        sameWorkspaceSubagents: 0,
      });

      const running = makeThread("t1", ws.key, "h1", { status: "running" });
      assert.deepEqual(getArchiveDecision(running, [running], ws), {
        kind: "workspace_last",
        running: true,
        sameWorkspaceSubagents: 0,
      });

      const sub = makeThread("s1", ws.key, "h1", { parentKey: idle.key });
      assert.deepEqual(getArchiveDecision(idle, [idle, sub], ws), {
        kind: "workspace_last",
        running: false,
        sameWorkspaceSubagents: 1,
      });
    }
  });
});

describe("getRowReadState", () => {
  const p1 = makeProject("p1", "h1", { name: "Alpha" });
  const wSolo = makeWorkspace("wSolo", p1.key, "h1");
  const wMulti = makeWorkspace("wMulti", p1.key, "h1");
  const wEmpty = makeWorkspace("wEmpty", p1.key, "h1");

  it("offers Mark as unread only for the newest non-active settled read root thread in a workspace", () => {
    const older = makeThread("older", wMulti.key, "h1", { updatedAt: "2026-12-30T10:00:00.000Z" });
    const newer = makeThread("newer", wMulti.key, "h1", { updatedAt: "2026-12-30T11:00:00.000Z" });
    const sub = makeThread("sub", wMulti.key, "h1", {
      parentKey: newer.key,
      updatedAt: "2026-12-30T12:00:00.000Z",
    });
    const threads = [older, newer, sub];
    const rows = buildRows(
      makeInput({
        projects: [p1],
        workspaces: [wMulti, wEmpty],
        threads,
        expanded: new Set([newer.key]),
        expandedEmptyScopes: new Set([p1.key]),
      }),
    );

    const newerRow = findRow(rows, "thread", (r) => r.thread.id === "newer");
    const olderRow = findRow(rows, "thread", (r) => r.thread.id === "older");
    const subRow = findRow(rows, "thread", (r) => r.thread.id === "sub");
    const wsRow = findRow(rows, "workspace", (r) => r.workspace.id === "wMulti");
    const emptyWsRow = findRow(rows, "workspace", (r) => r.workspace.id === "wEmpty");

    assert.deepEqual(getRowReadState(newerRow, threads, null), { canMarkRead: false, canMarkUnread: true });
    assert.deepEqual(getRowReadState(newerRow, threads, newer.key), { canMarkRead: false, canMarkUnread: false });
    assert.deepEqual(getRowReadState(olderRow, threads, null), { canMarkRead: false, canMarkUnread: false });
    assert.deepEqual(getRowReadState(subRow, threads, null), { canMarkRead: false, canMarkUnread: false });
    assert.deepEqual(getRowReadState(wsRow, threads, null), { canMarkRead: false, canMarkUnread: true });
    assert.deepEqual(getRowReadState(wsRow, threads, newer.key), { canMarkRead: false, canMarkUnread: false });
    assert.deepEqual(getRowReadState(emptyWsRow, threads, null), { canMarkRead: false, canMarkUnread: false });
  });

  it("offers Mark as read on unread/failed rows and neither on needs_input, running, or waiting rows", () => {
    const failed = makeThread("failed", wSolo.key, "h1", {
      status: "error",
      requiresAttention: true,
      attentionReason: "error",
    });
    const read = makeThread("read", wMulti.key, "h1", { updatedAt: "2026-12-30T09:00:00.000Z" });
    const unread = makeThread("unread", wMulti.key, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
      updatedAt: "2026-12-30T10:00:00.000Z",
    });
    const perm = makeThread("perm", wMulti.key, "h1", {
      requiresAttention: true,
      attentionReason: "permission",
      hasPendingPermission: true,
    });
    const waiting = makeThread("waiting", wMulti.key, "h1", { backgroundWorkCount: 1 });

    const rows = buildRows(
      makeInput({
        projects: [p1],
        workspaces: [wSolo, wMulti],
        threads: [failed, read, unread, perm, waiting],
      }),
    );

    assert.deepEqual(
      getRowReadState(findRow(rows, "thread", (r) => r.thread.id === "failed"), [failed], null),
      { canMarkRead: true, canMarkUnread: false },
    );
    assert.deepEqual(
      getRowReadState(findRow(rows, "thread", (r) => r.thread.id === "perm"), [perm], null),
      { canMarkRead: false, canMarkUnread: false },
    );
    assert.deepEqual(
      getRowReadState(findRow(rows, "thread", (r) => r.thread.id === "waiting"), [waiting], null),
      { canMarkRead: false, canMarkUnread: false },
    );
    // In a workspace with one unread and one read thread, workspace offers Mark as read
    // and the remaining read thread can still be marked unread.
    const mixed = [read, unread];
    const mixedRows = buildRows(makeInput({ projects: [p1], workspaces: [wMulti], threads: mixed }));
    assert.deepEqual(
      getRowReadState(findRow(mixedRows, "workspace", (r) => r.workspace.id === "wMulti"), mixed, null),
      { canMarkRead: true, canMarkUnread: false },
    );
    assert.deepEqual(
      getRowReadState(findRow(mixedRows, "thread", (r) => r.thread.id === "read"), mixed, null),
      { canMarkRead: false, canMarkUnread: true },
    );
  });
});
