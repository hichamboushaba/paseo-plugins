import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FOOTER_TARGET, isDraggableRow, PIN_BAR_TARGET, resolveDrop } from "./drop.js";
import {
  makeHost,
  makeInput,
  makeLayout,
  makeProject,
  makeThread,
  makeWorkspace,
} from "./fixtures.js";
import { buildRows } from "./rows.js";
import type { Row } from "./types.js";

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

describe("isDraggableRow", () => {
  const p1 = makeProject("p1", "h1", { name: "Alpha" });
  const p2 = makeProject("p2", "h2", { name: "Alpha" });
  const w1 = makeWorkspace("w1", p1.key, "h1");
  const w2 = makeWorkspace("w2", p1.key, "h1");
  const tTop = makeThread("tTop", w1.key, "h1", { createdAt: 500 });
  const tSub = makeThread("tSub", w1.key, "h1", { parentKey: tTop.key, status: "running", createdAt: 400 });
  const tWs1 = makeThread("tWs1", w2.key, "h1", { createdAt: 300 });
  const tWs2 = makeThread("tWs2", w2.key, "h1", { createdAt: 200 });
  const extraSubs = Array.from({ length: 6 }, (_, i) =>
    makeThread(`s${i}`, w1.key, "h1", { parentKey: tTop.key, status: "running", createdAt: 100 - i }),
  );

  const layout = makeLayout({
    groups: [{ id: "g1", name: "Work", projects: [p1.key, p2.key] }],
    pins: [tTop.key],
  });

  const rows = buildRows(
    makeInput({
      hosts: [makeHost("h1"), makeHost("h2")],
      projects: [p1, p2],
      projectKeys: { [p1.key]: "shared:alpha", [p2.key]: "shared:alpha" },
      workspaces: [w1, w2],
      threads: [tTop, tSub, tWs1, tWs2, ...extraSubs],
      layout,
    }),
  );

  it("allows only top-level threads, projects, and groups", () => {
    assert.equal(isDraggableRow(findRow(rows, "thread", (r) => r.thread.id === "tTop")), true);
    assert.equal(isDraggableRow(findRow(rows, "thread", (r) => r.thread.id === "tWs1")), true);
    assert.equal(isDraggableRow(findRow(rows, "project")), true);
    assert.equal(isDraggableRow(findRow(rows, "group")), true);

    assert.equal(isDraggableRow(findRow(rows, "thread", (r) => r.thread.id === "tSub")), false);
    assert.equal(isDraggableRow(findRow(rows, "workspace")), false);
    assert.equal(isDraggableRow(findRow(rows, "host")), false);
    assert.equal(isDraggableRow(findRow(rows, "pinned")), false);
    assert.equal(isDraggableRow(findRow(rows, "fold")), false);
  });
});

describe("resolveDrop", () => {
  function setup() {
    const pA = makeProject("pA", "h1", { name: "Alpha" });
    const pB = makeProject("pB", "h1", { name: "Beta" });
    const pC = makeProject("pC", "h1", { name: "Gamma" });
    const pD = makeProject("pD", "h1", { name: "Delta" });
    const pD2 = makeProject("pD2", "h2", { name: "Delta" });
    const wA = makeWorkspace("wA", pA.key, "h1");
    const wB = makeWorkspace("wB", pB.key, "h1");
    const wC = makeWorkspace("wC", pC.key, "h1");
    const wD = makeWorkspace("wD", pD.key, "h1");
    const tPin1 = makeThread("tPin1", wA.key, "h1", { createdAt: 500 });
    const tPinSub = makeThread("tPinSub", wA.key, "h1", { parentKey: tPin1.key, status: "running", createdAt: 450 });
    const tPin2 = makeThread("tPin2", wB.key, "h1", { createdAt: 400 });
    const tFree = makeThread("tFree", wC.key, "h1", { createdAt: 300 });
    const tD = makeThread("tD", wD.key, "h1", { createdAt: 200 });

    const layout = makeLayout({
      groups: [
        { id: "g1", name: "Group 1", projects: [pA.key] },
        { id: "g2", name: "Group 2", projects: [pB.key] },
      ],
      projects: [],
      pins: [tPin1.key, tPin2.key],
    });

    const rows = buildRows(
      makeInput({
        hosts: [makeHost("h1"), makeHost("h2")],
        projects: [pA, pB, pC, pD, pD2],
        projectKeys: { [pD.key]: "shared:delta", [pD2.key]: "shared:delta" },
        workspaces: [wA, wB, wC, wD],
        threads: [tPin1, tPinSub, tPin2, tFree, tD],
        layout,
      }),
    );

    const shownUngrouped = [pD.key, pD2.key, pC.key];
    return { pA, pB, pC, pD, pD2, tPin1, tPinSub, tPin2, tFree, tD, layout, rows, shownUngrouped };
  }

  it("pins a top-level thread at top when dropped on the pinned heading", () => {
    const { rows, layout, tFree, tPin1, tPin2 } = setup();
    const result = resolveDrop(rows, tFree.key, "pinned", false);
    assert.ok(result);
    assert.deepEqual(result.indicator, { targetKey: "pinned", position: "inside" });
    assert.deepEqual(result.edit(layout).pins, [tFree.key, tPin1.key, tPin2.key]);
  });

  it("pins a top-level thread before or after a pinned thread", () => {
    const { rows, layout, tFree, tPin1, tPin2 } = setup();
    const before = resolveDrop(rows, tFree.key, tPin2.key, false);
    assert.ok(before);
    assert.deepEqual(before.indicator, { targetKey: tPin2.key, position: "before" });
    assert.deepEqual(before.edit(layout).pins, [tPin1.key, tFree.key, tPin2.key]);

    const after = resolveDrop(rows, tFree.key, tPin2.key, true);
    assert.ok(after);
    assert.deepEqual(after.indicator, { targetKey: tPin2.key, position: "after" });
    assert.deepEqual(after.edit(layout).pins, [tPin1.key, tPin2.key, tFree.key]);
  });

  it("reorders an already-pinned thread relative to another pinned thread", () => {
    const { rows, layout, tPin1, tPin2 } = setup();
    const result = resolveDrop(rows, tPin2.key, tPin1.key, false);
    assert.ok(result);
    assert.deepEqual(result.indicator, { targetKey: tPin1.key, position: "before" });
    assert.deepEqual(result.edit(layout).pins, [tPin2.key, tPin1.key]);
  });

  it("resolves drop on a pinned subagent to after its pinned top-level owner", () => {
    const { rows, layout, tFree, tPin1, tPinSub, tPin2 } = setup();
    const result = resolveDrop(rows, tFree.key, tPinSub.key, false);
    assert.ok(result);
    assert.deepEqual(result.indicator, { targetKey: tPin1.key, position: "after" });
    assert.deepEqual(result.edit(layout).pins, [tPin1.key, tFree.key, tPin2.key]);
  });

  it("pins a top-level thread onto PIN_BAR_TARGET only when nothing is pinned", () => {
    const { rows: pinnedRows, tFree } = setup();
    assert.equal(resolveDrop(pinnedRows, tFree.key, PIN_BAR_TARGET, false), null);

    const pA = makeProject("pA", "h1");
    const wA = makeWorkspace("wA", pA.key, "h1");
    const t1 = makeThread("t1", wA.key, "h1");
    const emptyPinLayout = makeLayout();
    const rows = buildRows(makeInput({ projects: [pA], workspaces: [wA], threads: [t1], layout: emptyPinLayout }));

    const result = resolveDrop(rows, t1.key, PIN_BAR_TARGET, false);
    assert.ok(result);
    assert.deepEqual(result.indicator, { targetKey: PIN_BAR_TARGET, position: "inside" });
    assert.deepEqual(result.edit(emptyPinLayout).pins, [t1.key]);
  });

  it("unpins a pinned thread when dropped below the Pinned section or on the footer", () => {
    const { rows, layout, tPin1, tPin2, pA } = setup();
    const projectRow = findRow(rows, "project", (r) => r.entry === pA.key);
    const onProject = resolveDrop(rows, tPin1.key, projectRow.key, false);
    assert.ok(onProject);
    assert.deepEqual(onProject.indicator, { targetKey: projectRow.key, position: "inside" });
    assert.deepEqual(onProject.edit(layout).pins, [tPin2.key]);

    const onFooter = resolveDrop(rows, tPin1.key, FOOTER_TARGET, false);
    assert.ok(onFooter);
    assert.deepEqual(onFooter.indicator, { targetKey: FOOTER_TARGET, position: "inside" });
    assert.deepEqual(onFooter.edit(layout).pins, [tPin2.key]);
  });

  it("moves a project before or after another project's row, into that project's group", () => {
    const { rows, layout, pA, pB, pC, tFree, shownUngrouped } = setup();
    const projA = findRow(rows, "project", (r) => r.entry === pA.key);
    const projB = findRow(rows, "project", (r) => r.entry === pB.key);
    const projC = findRow(rows, "project", (r) => r.entry === pC.key);

    const beforeB = resolveDrop(rows, projA.key, projB.key, false, shownUngrouped);
    assert.ok(beforeB);
    assert.deepEqual(beforeB.indicator, { targetKey: projB.key, position: "before" });
    const afterBeforeB = beforeB.edit(layout);
    assert.deepEqual(afterBeforeB.groups[0].projects, []);
    assert.deepEqual(afterBeforeB.groups[1].projects, [pA.key, pB.key]);

    // Dropping on a thread row inside project C points the indicator at project C's boundary.
    const beforeCFromThread = resolveDrop(rows, projA.key, tFree.key, false, shownUngrouped);
    assert.ok(beforeCFromThread);
    assert.deepEqual(beforeCFromThread.indicator, { targetKey: projC.key, position: "before" });

    const afterCFromHeading = resolveDrop(rows, projA.key, projC.key, true, shownUngrouped);
    assert.ok(afterCFromHeading);
    assert.deepEqual(afterCFromHeading.indicator, { targetKey: tFree.key, position: "after" });

    const afterC = resolveDrop(rows, projA.key, tFree.key, true, shownUngrouped);
    assert.ok(afterC);
    assert.deepEqual(afterC.indicator, { targetKey: tFree.key, position: "after" });
    const afterDropOnC = afterC.edit(layout);
    assert.deepEqual(afterDropOnC.groups[0].projects, []);
    assert.deepEqual(afterDropOnC.projects.slice(-2), [pC.key, pA.key]);

    // Dropping merged project D before project B moves both placements together.
    const projD = findRow(rows, "project", (r) => r.placements.length === 2);
    const moveMerged = resolveDrop(rows, projD.key, projB.key, false, shownUngrouped);
    assert.ok(moveMerged);
    assert.deepEqual(moveMerged.edit(layout).groups[1].projects, [
      ...projD.placements.map((p) => p.key),
      pB.key,
    ]);
    assert.equal(projC.group, null);
  });

  it("moves a project last in a group when dropped on the group heading", () => {
    const { rows, layout, pA, pC, shownUngrouped } = setup();
    const projC = findRow(rows, "project", (r) => r.entry === pC.key);
    const result = resolveDrop(rows, projC.key, "group:g1", false, shownUngrouped);
    assert.ok(result);
    assert.deepEqual(result.indicator, { targetKey: "group:g1", position: "inside" });
    assert.deepEqual(result.edit(layout).groups[0].projects, [pA.key, pC.key]);
  });

  it("moves a project last of ungrouped projects when dropped on FOOTER_TARGET", () => {
    const { rows, layout, pA, pC, pD, pD2, shownUngrouped } = setup();
    const projA = findRow(rows, "project", (r) => r.entry === pA.key);
    const result = resolveDrop(rows, projA.key, FOOTER_TARGET, false, shownUngrouped);
    assert.ok(result);
    assert.deepEqual(result.indicator, { targetKey: FOOTER_TARGET, position: "inside" });
    const next = result.edit(layout);
    assert.deepEqual(next.groups[0].projects, []);
    assert.deepEqual(next.projects, [pD.key, pD2.key, pC.key, pA.key]);
  });

  it("moves a group before or after another group's rows", () => {
    const { rows, layout, pB } = setup();
    const before = resolveDrop(rows, "group:g2", "group:g1", false);
    assert.ok(before);
    assert.deepEqual(before.indicator, { targetKey: "group:g1", position: "before" });
    assert.deepEqual(
      before.edit(layout).groups.map((g) => g.id),
      ["g2", "g1"],
    );

    const projB = findRow(rows, "project", (r) => r.entry === pB.key);
    const beforeFromChild = resolveDrop(rows, "group:g1", projB.key, false);
    assert.ok(beforeFromChild);
    assert.deepEqual(beforeFromChild.indicator, { targetKey: "group:g2", position: "before" });

    const afterFromHeading = resolveDrop(rows, "group:g1", "group:g2", true);
    assert.ok(afterFromHeading);
    assert.deepEqual(afterFromHeading.indicator, { targetKey: projB.key, position: "after" });

    const after = resolveDrop(rows, "group:g1", projB.key, true);
    assert.ok(after);
    assert.deepEqual(after.indicator, { targetKey: projB.key, position: "after" });
    assert.deepEqual(
      after.edit(layout).groups.map((g) => g.id),
      ["g2", "g1"],
    );
  });

  it("refuses invalid drops", () => {
    const { rows, pA, pC, tPin1, tPinSub, tFree } = setup();
    const projA = findRow(rows, "project", (r) => r.entry === pA.key);
    const projC = findRow(rows, "project", (r) => r.entry === pC.key);
    const hostRow = findRow(rows, "host");

    assert.equal(resolveDrop(rows, tPinSub.key, "pinned", false), null);
    assert.equal(resolveDrop(rows, hostRow.key, "group:g1", false), null);
    assert.equal(resolveDrop(rows, "pinned", "group:g1", false), null);
    assert.equal(resolveDrop(rows, projA.key, projA.key, false), null);
    assert.equal(resolveDrop(rows, "group:g1", projC.key, false), null);
    assert.equal(resolveDrop(rows, "group:g1", "group:g1", false), null);
    assert.equal(resolveDrop(rows, tFree.key, projA.key, false), null);
    assert.equal(resolveDrop(rows, tFree.key, FOOTER_TARGET, false), null);
    assert.equal(resolveDrop(rows, tPin1.key, tPin1.key, false), null);
  });

  it("marks hidden_section and hidden_project as non-draggable and refuses drops onto them", () => {
    const { rows, pA, tPin1, tFree } = setup();
    const hiddenSectionRow: Row = {
      kind: "hidden_section",
      key: "hidden",
      depth: 0,
      entry: null,
      group: null,
      collapsed: false,
      count: 1,
    };
    const hiddenProjectRow: Row = {
      kind: "hidden_project",
      key: `hidden:${pA.key}`,
      depth: 1,
      entry: null,
      group: null,
      name: "Hidden Alpha",
      iconRef: pA.ref,
      defaultRef: pA.ref,
      hiddenKeys: [pA.key],
    };
    const rowsWithHidden = [...rows, hiddenSectionRow, hiddenProjectRow];
    const projA = findRow(rowsWithHidden, "project", (r) => r.entry === pA.key);

    assert.equal(isDraggableRow(hiddenSectionRow), false);
    assert.equal(isDraggableRow(hiddenProjectRow), false);

    assert.equal(resolveDrop(rowsWithHidden, hiddenSectionRow.key, "group:g1", false), null);
    assert.equal(resolveDrop(rowsWithHidden, hiddenProjectRow.key, "group:g1", false), null);
    assert.equal(resolveDrop(rowsWithHidden, tPin1.key, hiddenSectionRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, tPin1.key, hiddenProjectRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, tFree.key, hiddenSectionRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, tFree.key, hiddenProjectRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, projA.key, hiddenSectionRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, projA.key, hiddenProjectRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, "group:g1", hiddenSectionRow.key, false), null);
    assert.equal(resolveDrop(rowsWithHidden, "group:g1", hiddenProjectRow.key, false), null);
  });

  it("marks empty_fold as non-draggable, refuses pinned thread drops onto it, and uses it as project/group drop boundary", () => {
    const { rows, layout, pA, pB, tPin1, shownUngrouped } = setup();
    const emptyFoldRow: Row = {
      kind: "empty_fold",
      key: `empty:${pB.key}`,
      depth: 2,
      entry: pB.key,
      group: "g2",
      scopeKey: pB.key,
      count: 3,
      expanded: false,
    };
    const rowsWithEmptyFold = [...rows, emptyFoldRow];
    const projA = findRow(rowsWithEmptyFold, "project", (r) => r.entry === pA.key);

    assert.equal(isDraggableRow(emptyFoldRow), false);
    assert.equal(resolveDrop(rowsWithEmptyFold, emptyFoldRow.key, "group:g1", false), null);
    assert.equal(resolveDrop(rowsWithEmptyFold, tPin1.key, emptyFoldRow.key, false), null);

    const dropProjectAfter = resolveDrop(
      rowsWithEmptyFold,
      projA.key,
      emptyFoldRow.key,
      true,
      shownUngrouped,
    );
    assert.ok(dropProjectAfter);
    assert.deepEqual(dropProjectAfter.indicator, { targetKey: emptyFoldRow.key, position: "after" });
    assert.deepEqual(dropProjectAfter.edit(layout).groups[1].projects, [pB.key, pA.key]);

    const dropGroupAfter = resolveDrop(rowsWithEmptyFold, "group:g1", emptyFoldRow.key, true);
    assert.ok(dropGroupAfter);
    assert.deepEqual(dropGroupAfter.indicator, { targetKey: emptyFoldRow.key, position: "after" });
    assert.deepEqual(
      dropGroupAfter.edit(layout).groups.map((g) => g.id),
      ["g2", "g1"],
    );
  });

  it("handles manual drops for threads, workspaces, host sections, descendants, cross-scope, self, and divider", () => {
    const h1 = makeHost("h1", { label: "Mac" });
    const h2 = makeHost("h2", { label: "Mini" });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p2", "h1", { name: "Beta" });
    const p3 = makeProject("p3", "h2", { name: "Gamma" });
    const w1 = makeWorkspace("w1", p1.key, "h1");
    const w2 = makeWorkspace("w2", p1.key, "h1");
    const wOther = makeWorkspace("wOther", p2.key, "h1");
    const wH2 = makeWorkspace("wH2", p3.key, "h2");
    const t1 = makeThread("t1", w1.key, "h1", { createdAt: 300 });
    const t1Sub = makeThread("t1Sub", w1.key, "h1", { parentKey: t1.key, status: "running", createdAt: 250 });
    const t2 = makeThread("t2", w1.key, "h1", { createdAt: 200 });
    const tW2 = makeThread("tW2", w2.key, "h1", { createdAt: 100 });
    const tOther = makeThread("tOther", wOther.key, "h1", { createdAt: 50 });
    const tH2 = makeThread("tH2", wH2.key, "h2", { createdAt: 40 });

    const manualProjectLayout = makeLayout({ sort: "manual" });
    const projRows = buildRows(
      makeInput({
        hosts: [h1, h2],
        projects: [p1, p2],
        workspaces: [w1, w2, wOther],
        threads: [t1, t1Sub, t2, tW2, tOther],
        layout: manualProjectLayout,
      }),
    );

    const ws1Row = findRow(projRows, "workspace", (r) => r.workspace.key === w1.key);
    assert.equal(isDraggableRow(ws1Row), true);

    // Thread before sibling thread in same workspace fold
    const threadBefore = resolveDrop(projRows, t2.key, t1.key, false);
    assert.ok(threadBefore);
    assert.deepEqual(threadBefore.indicator, { targetKey: t1.key, position: "before" });
    assert.deepEqual(threadBefore.edit(manualProjectLayout).threadOrder, [t2.key, t1.key]);

    // Thread over descendant of sibling thread -> after that sibling, indicator on last subtree row
    const threadOverSub = resolveDrop(projRows, t2.key, t1Sub.key, false);
    assert.ok(threadOverSub);
    assert.deepEqual(threadOverSub.indicator, { targetKey: t1Sub.key, position: "after" });
    assert.deepEqual(threadOverSub.edit(manualProjectLayout).threadOrder, [t1.key, t2.key]);

    // Thread dropped across different scope (different project/workspace) -> null
    assert.equal(resolveDrop(projRows, t2.key, tOther.key, false), null);
    assert.equal(resolveDrop(projRows, t2.key, tW2.key, false), null);

    // Drop on self or own descendant -> null
    assert.equal(resolveDrop(projRows, t1.key, t1.key, false), null);
    assert.equal(resolveDrop(projRows, t1.key, t1Sub.key, false), null);

    // Workspace over descendant of another workspace (w1's subagent) -> after w1, indicator on last row of w1 subtree (t2)
    const wsAfter = resolveDrop(projRows, tW2.key, t1Sub.key, false);
    assert.ok(wsAfter);
    assert.deepEqual(wsAfter.indicator, { targetKey: t2.key, position: "after" });
    assert.deepEqual(wsAfter.edit(manualProjectLayout).workspaceOrder, [w1.key, w2.key]);

    // Workspace before w1
    const wsBefore = resolveDrop(projRows, tW2.key, ws1Row.key, false);
    assert.ok(wsBefore);
    assert.deepEqual(wsBefore.indicator, { targetKey: ws1Row.key, position: "before" });
    assert.deepEqual(wsBefore.edit(manualProjectLayout).workspaceOrder, [w2.key, w1.key]);

    // Host mode: hostScoped project is NOT draggable; host_section IS draggable
    const hostLayout = makeLayout({ groupBy: "host", sort: "manual" });
    const hostRows = buildRows(
      makeInput({
        hosts: [h1, h2],
        projects: [p1, p2, p3],
        workspaces: [w1, w2, wOther, wH2],
        threads: [t1, t1Sub, t2, tW2, tOther, tH2],
        layout: hostLayout,
      }),
    );
    const hostProj = findRow(hostRows, "project", (r) => r.entry === p1.key);
    assert.equal(hostProj.hostScoped, true);
    assert.equal(isDraggableRow(hostProj), false);
    const host1 = findRow(hostRows, "host_section", (r) => r.hostId === "h1");
    assert.equal(isDraggableRow(host1), true);

    // Dropping host2 over a descendant inside host1 respects upper/lower half
    const hostBefore = resolveDrop(hostRows, "host_section:h2", t1Sub.key, false);
    assert.ok(hostBefore);
    assert.deepEqual(hostBefore.indicator, { targetKey: "host_section:h1", position: "before" });
    assert.deepEqual(hostBefore.edit(hostLayout).hostOrder, ["h2", "h1"]);

    const hostAfter = resolveDrop(hostRows, "host_section:h1", tH2.key, true);
    assert.ok(hostAfter);
    assert.deepEqual(hostAfter.indicator, { targetKey: tH2.key, position: "after" });
    assert.deepEqual(hostAfter.edit(hostLayout).hostOrder, ["h2", "h1"]);

    // Recent mode: divider refuses drops, pin & unpin still work
    const recentLayout = makeLayout({ groupBy: "recent", pins: [t1.key] });
    const recentRows = buildRows(
      makeInput({
        hosts: [h1],
        projects: [p1],
        workspaces: [w1, w2],
        threads: [t1, t2, tW2],
        layout: recentLayout,
      }),
    );
    const divider = findRow(recentRows, "divider");
    assert.equal(isDraggableRow(divider), false);
    assert.equal(resolveDrop(recentRows, t1.key, divider.key, false), null);
    assert.equal(resolveDrop(recentRows, t2.key, divider.key, false), null);

    const pinDrop = resolveDrop(recentRows, t2.key, t1.key, true);
    assert.ok(pinDrop);
    assert.deepEqual(pinDrop.edit(recentLayout).pins, [t1.key, t2.key]);

    const statusLayout = makeLayout({ groupBy: "status", pins: [t1.key] });
    const statusRows = buildRows(
      makeInput({
        hosts: [h1],
        projects: [p1],
        workspaces: [w1],
        threads: [t1, t2],
        layout: statusLayout,
      }),
    );
    const unpinOnHeading = resolveDrop(statusRows, t1.key, "status:idle", false);
    assert.ok(unpinOnHeading);
    assert.deepEqual(unpinOnHeading.edit(statusLayout).pins, []);

    const unpinDrop = resolveDrop(recentRows, t1.key, tW2.key, false);
    assert.ok(unpinDrop);
    assert.deepEqual(unpinDrop.edit(recentLayout).pins, []);
  });
});
