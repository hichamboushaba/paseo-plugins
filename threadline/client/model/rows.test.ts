import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  makeHost,
  makeInput,
  makeLayout,
  makeProject,
  makeThread,
  makeWorkspace,
} from "./fixtures.js";
import { buildRows, getHiddenKeysForWorkspace, getHiddenProjects } from "./rows.js";
import type { PullRequest } from "./types.js";

const pr: PullRequest = {
  number: 42,
  url: "https://github.com/org/repo/pull/42",
  state: "open",
  checks: "passed",
  failedChecks: 0,
  reviewDecision: null,
  hasConflicts: false,
};

describe("workspaces", () => {
  it("groups two threads, leaves one bare, lists an empty workspace after threads, and hides one holding only subagents", () => {
    const p = makeProject("app");
    const wTwo = makeWorkspace("two", p.key, "h1", { kind: "local_checkout", name: "main" });
    const wOne = makeWorkspace("one", p.key, "h1", { kind: "directory", name: "solo" });
    const wEmpty = makeWorkspace("empty", p.key, "h1", { kind: "worktree", name: "empty-wt" });
    const wSub = makeWorkspace("sub-only", p.key, "h1", { kind: "worktree", name: "sub-wt" });
    const pOther = makeProject("other");
    const wOther = makeWorkspace("w-other", pOther.key);

    const t1 = makeThread("t1", wTwo.key, "h1", { lastActivityAt: 300 });
    const t2 = makeThread("t2", wTwo.key, "h1", { lastActivityAt: 200 });
    const tSolo = makeThread("t-solo", wOne.key, "h1", { title: "Solo task", lastActivityAt: 100 });
    const parent = makeThread("parent", wOther.key);
    const sub = makeThread("sub", wSub.key, "h1", { parentKey: parent.key });

    const rows = buildRows(
      makeInput({
        projects: [p, pOther],
        workspaces: [wTwo, wOne, wEmpty, wSub, wOther],
        threads: [t1, t2, tSolo, parent, sub],
      }),
    );

    const appStart = rows.findIndex((r) => r.key === `project:${p.key}`);
    const otherStart = rows.findIndex((r) => r.key === `project:${pOther.key}`);
    const appRows = rows.slice(appStart, otherStart).map((r) => `${r.key}@${r.depth}`);

    assert.deepEqual(appRows, [
      `project:${p.key}@0`,
      `workspace:${wTwo.key}@1`,
      `${t1.key}@2`,
      `${t2.key}@2`,
      `${tSolo.key}@1`,
      `empty:${p.key}@1`,
    ]);
  });

  it("groups sibling subagents that share another workspace at the first sibling's position", () => {
    const p = makeProject("app");
    const wMain = makeWorkspace("main", p.key);
    const wSide = makeWorkspace("side", p.key, "h1", { kind: "worktree", name: "side" });
    const wDir = makeWorkspace("dir", p.key, "h1", { kind: "directory", name: "dir" });

    const parent = makeThread("parent", wMain.key);
    const s1 = makeThread("s1", wSide.key, "h1", {
      parentKey: parent.key,
      status: "running",
      createdAt: 300,
    });
    const sMid = makeThread("s-mid", wDir.key, "h1", {
      parentKey: parent.key,
      status: "running",
      createdAt: 200,
    });
    const s2 = makeThread("s2", wSide.key, "h1", {
      parentKey: parent.key,
      status: "running",
      createdAt: 100,
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wMain, wSide, wDir],
        threads: [parent, s1, sMid, s2],
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.key}@${r.depth}`),
      [
        `project:${p.key}@0`,
        `${parent.key}@1`,
        `workspace:${wSide.key}@${parent.key}@2`,
        `${s1.key}@3`,
        `${s2.key}@3`,
        `${sMid.key}@2`,
      ],
    );
  });

  it("gives unique keys and independent collapse to shared workspace groups across project and subagent parents", () => {
    const p = makeProject("app");
    const wMain = makeWorkspace("main", p.key);
    const wWt = makeWorkspace("wt", p.key, "h1", { kind: "worktree", name: "shared-wt" });

    const top1 = makeThread("top1", wWt.key, "h1", { lastActivityAt: 500 });
    const top2 = makeThread("top2", wWt.key, "h1", { lastActivityAt: 400 });
    const parentA = makeThread("parentA", wMain.key, "h1", { lastActivityAt: 300 });
    const parentB = makeThread("parentB", wMain.key, "h1", { lastActivityAt: 200 });
    const a1 = makeThread("a1", wWt.key, "h1", { parentKey: parentA.key, createdAt: 10 });
    const a2 = makeThread("a2", wWt.key, "h1", { parentKey: parentA.key, createdAt: 20 });
    const b1 = makeThread("b1", wWt.key, "h1", { parentKey: parentB.key, createdAt: 30 });
    const b2 = makeThread("b2", wWt.key, "h1", { parentKey: parentB.key, createdAt: 40 });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wMain, wWt],
        threads: [top1, top2, parentA, parentB, a1, a2, b1, b2],
      }),
    );

    const keys = rows.map((r) => r.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.ok(keys.includes(`workspace:${wWt.key}`));
    assert.ok(keys.includes(`workspace:${wWt.key}@${parentA.key}`));
    assert.ok(keys.includes(`workspace:${wWt.key}@${parentB.key}`));

    const collapsed = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wMain, wWt],
        threads: [top1, top2, parentA, parentB, a1, a2, b1, b2],
        layout: makeLayout({ collapsed: [`workspace:${wWt.key}@${parentA.key}`] }),
      }),
    );
    const collapsedKeys = new Set(collapsed.map((r) => r.key));
    assert.ok(collapsedKeys.has(top1.key));
    assert.ok(collapsedKeys.has(top2.key));
    assert.ok(!collapsedKeys.has(a1.key));
    assert.ok(!collapsedKeys.has(a2.key));
    assert.ok(collapsedKeys.has(b1.key));
    assert.ok(collapsedKeys.has(b2.key));
  });

  it("puts the pull request line on a workspace group, a lone thread, and a subagent in another workspace only", () => {
    const p = makeProject("app");
    const wGroup = makeWorkspace("grp", p.key);
    const wSolo = makeWorkspace("solo", p.key);
    const wSubSame = makeWorkspace("same", p.key);
    const wSubOther = makeWorkspace("other", p.key, "h1", { kind: "worktree" });

    const g1 = makeThread("g1", wGroup.key, "h1", { lastActivityAt: 300 });
    const g2 = makeThread("g2", wGroup.key, "h1", { lastActivityAt: 200 });
    const solo = makeThread("solo", wSolo.key, "h1", { lastActivityAt: 100 });
    const subSame = makeThread("sub-same", wSolo.key, "h1", {
      parentKey: solo.key,
      status: "running",
    });
    const subOther = makeThread("sub-other", wSubOther.key, "h1", {
      parentKey: solo.key,
      status: "idle",
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wGroup, wSolo, wSubSame, wSubOther],
        threads: [g1, g2, solo, subSame, subOther],
        pullRequests: {
          [wGroup.key]: pr,
          [wSolo.key]: { ...pr, number: 43 },
          [wSubOther.key]: { ...pr, number: 44 },
        },
      }),
    );

    const byKey = new Map(rows.map((r) => [r.key, r]));
    const prNumber = (key: string) => {
      const row = byKey.get(key);
      return row && "pullRequest" in row ? (row.pullRequest?.number ?? null) : null;
    };

    assert.equal(prNumber(`workspace:${wGroup.key}`), 42);
    assert.equal(prNumber(g1.key), null);
    assert.equal(prNumber(g2.key), null);
    assert.equal(prNumber(solo.key), 43);
    assert.equal(prNumber(subSame.key), null);
    assert.equal(prNumber(subOther.key), 44);
  });

  it("selects the open workspace row when it has no threads", () => {
    const p = makeProject("app");
    const wEmpty = makeWorkspace("empty", p.key);

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wEmpty],
        activeWorkspace: wEmpty.key,
      }),
    );

    const wsRow = rows.find((r) => r.key === `workspace:${wEmpty.key}`);
    assert.equal(wsRow?.kind === "workspace" && wsRow.selected, true);
  });
});

describe("merging projects and host headings", () => {
  it("merges projects sharing a remote key across hosts and adds host headings even when empty", () => {
    const mac = makeHost("mac", { label: "MacBook" });
    const mini = makeHost("mini", { label: "Mini PC", online: false });
    const pMac = makeProject("salaat", "mac", { name: "Salaat Mac" });
    const pMini = makeProject("salaat", "mini", { name: "Salaat Mini" });
    const wMac = makeWorkspace("w1", pMac.key, "mac");
    const tMac = makeThread("t1", wMac.key, "mac");

    const rows = buildRows(
      makeInput({
        hosts: [mac, mini],
        projects: [pMini, pMac],
        workspaces: [wMac],
        threads: [tMac],
        projectKeys: {
          [pMac.key]: "remote:github.com/org/salaat",
          [pMini.key]: "remote:github.com/org/salaat",
        },
      }),
    );

    const projectRows = rows.filter((r) => r.kind === "project");
    assert.equal(projectRows.length, 1);
    assert.equal(projectRows[0].name, "Salaat Mac");

    const hostRows = rows.filter((r) => r.kind === "host");
    assert.deepEqual(
      hostRows.map((r) => [r.hostId, r.label, r.online]),
      [
        ["mac", "MacBook", true],
        ["mini", "Mini PC", false],
      ],
    );
  });

  it("does not merge two clones of the same remote on one host or two folders with different host keys", () => {
    const mac = makeHost("mac");
    const mini = makeHost("mini");
    const clone1 = makeProject("c1", "mac", { name: "Clone 1" });
    const clone2 = makeProject("c2", "mac", { name: "Clone 2" });
    const folderMac = makeProject("notes", "mac", { name: "notes", kind: "non_git" });
    const folderMini = makeProject("notes", "mini", { name: "notes", kind: "non_git" });

    const rows = buildRows(
      makeInput({
        hosts: [mac, mini],
        projects: [clone1, clone2, folderMac, folderMini],
        projectKeys: {
          [clone1.key]: "remote:github.com/org/repo",
          [clone2.key]: "remote:github.com/org/repo",
          [folderMac.key]: "host:mac:/notes",
          [folderMini.key]: "host:mini:/notes",
        },
      }),
    );

    assert.equal(rows.filter((r) => r.kind === "project").length, 4);
    assert.equal(rows.filter((r) => r.kind === "host").length, 0);
  });

  it("merges remote: project IDs across hosts even when projectKeys is empty", () => {
    const mac = makeHost("mac", { label: "MacBook" });
    const mini = makeHost("mini", { label: "Mini PC", online: false });
    const pMac = makeProject("remote:github.com/org/repo", "mac", { name: "Repo" });
    const pMini = makeProject("remote:github.com/org/repo", "mini", { name: "Repo" });

    const rows = buildRows(
      makeInput({
        hosts: [mac, mini],
        projects: [pMini, pMac],
        projectKeys: {},
      }),
    );

    const projectRows = rows.filter((r) => r.kind === "project");
    assert.equal(projectRows.length, 1);
    assert.equal(projectRows[0].placements.length, 2);
    assert.equal(rows.filter((r) => r.kind === "host").length, 2);
  });
});

describe("hidden projects", () => {
  it("hides projects from groups and ungrouped lists while keeping pinned threads and summarizing hidden projects", () => {
    const mac = makeHost("mac", { label: "MacBook" });
    const mini = makeHost("mini", { label: "Mini PC" });
    const pAlpha = makeProject("remote:github.com/org/alpha", "mac", { name: "Alpha" });
    const pAlphaMini = makeProject("remote:github.com/org/alpha", "mini", { name: "Alpha" });
    const pBeta = makeProject("beta", "mac", { name: "Beta" });
    const wAlpha = makeWorkspace("wa", pAlpha.key, "mac");
    const tPinned = makeThread("tp", wAlpha.key, "mac", { title: "Pinned in hidden" });
    const tUnpinned = makeThread("tu", wAlpha.key, "mac", { title: "Hidden thread" });
    const wBeta = makeWorkspace("wb", pBeta.key, "mac");
    const tBeta = makeThread("tb", wBeta.key, "mac", { title: "Visible thread" });

    const layout = makeLayout({
      groups: [{ id: "g1", name: "Work", projects: [pAlpha.key, pBeta.key] }],
      pins: [tPinned.key],
      hiddenProjects: [pAlphaMini.key],
    });

    const rows = buildRows(
      makeInput({
        hosts: [mac, mini],
        projects: [pAlpha, pAlphaMini, pBeta],
        projectKeys: {},
        workspaces: [wAlpha, wBeta],
        threads: [tPinned, tUnpinned, tBeta],
        layout,
      }),
    );

    assert.equal(rows.some((r) => r.key === tPinned.key), true);
    assert.equal(rows.some((r) => r.key === tUnpinned.key), false);
    assert.equal(rows.some((r) => r.kind === "project" && r.name === "Alpha"), false);
    const groupRow = rows.find((r) => r.kind === "group");
    assert.equal(groupRow?.kind === "group" && groupRow.count, 1);

    const hidden = getHiddenProjects([pAlpha, pAlphaMini, pBeta], [mac, mini], {}, layout);
    assert.deepEqual(hidden, [
      {
        key: `${pAlpha.key}|${pAlphaMini.key}`,
        name: "Alpha",
        iconRef: pAlpha.ref,
        defaultRef: pAlpha.ref,
        placementKeys: [pAlpha.key, pAlphaMini.key],
      },
    ]);
  });

  it("includes hidden keys sharing the same remote: id from missing hosts when unhiding", () => {
    const mac = makeHost("mac", { label: "Mac" });
    const pRemote = makeProject("remote:shared-123", "mac", { name: "SharedApp" });
    const layout = makeLayout({
      hiddenProjects: ["offline-host:remote:shared-123", "other:keep"],
    });
    const hidden = getHiddenProjects([pRemote], [mac], {}, layout);
    assert.deepEqual(hidden, [
      {
        key: pRemote.key,
        name: "SharedApp",
        iconRef: pRemote.ref,
        defaultRef: pRemote.ref,
        placementKeys: [pRemote.key, "offline-host:remote:shared-123"],
      },
    ]);
    assert.deepEqual(getHiddenKeysForWorkspace(hidden, pRemote.key), [
      pRemote.key,
      "offline-host:remote:shared-123",
    ]);
    assert.deepEqual(getHiddenKeysForWorkspace(hidden, "h1:other"), []);
    assert.deepEqual(getHiddenKeysForWorkspace(hidden, ""), []);
  });

  it("omits hidden_section when no projects are hidden, collapses by default, and emits flat quiet depth-1 rows when open", () => {
    const hOnline = makeHost("mac", { label: "Mac", online: true });
    const hOffline = makeHost("mini", { label: "Mini", online: false });
    const pVisible = makeProject("vis", "mac", { name: "Visible" });
    const pHidden1 = makeProject("remote:github.com/org/h1", "mini", {
      name: "Alpha Hidden",
      iconRevision: null,
    });
    const pHidden1Online = makeProject("remote:github.com/org/h1", "mac", {
      name: "Alpha Hidden",
      iconRevision: "custom:v2",
    });
    const pHidden2 = makeProject("h2", "mac", { name: "Beta Hidden" });
    const wHidden = makeWorkspace("wh", pHidden1Online.key, "mac");
    const tHidden = makeThread("th", wHidden.key, "mac", { status: "running" });

    // 0 hidden projects -> no hidden_section row
    const noHiddenRows = buildRows(
      makeInput({
        hosts: [hOnline, hOffline],
        projects: [pVisible],
        layout: makeLayout({ hiddenProjects: [] }),
        hiddenSectionOpen: true,
      }),
    );
    assert.equal(noHiddenRows.some((r) => r.kind === "hidden_section" || r.kind === "hidden_project"), false);

    // Collapsed by default (hiddenSectionOpen omitted / false)
    const layout = makeLayout({ hiddenProjects: [pHidden1.key, pHidden2.key] });
    const collapsedRows = buildRows(
      makeInput({
        hosts: [hOnline, hOffline],
        projects: [pVisible, pHidden1, pHidden1Online, pHidden2],
        workspaces: [wHidden],
        threads: [tHidden],
        layout,
      }),
    );
    const section = collapsedRows[collapsedRows.length - 1];
    assert.equal(section.kind, "hidden_section");
    assert.equal(section.key, "hidden");
    assert.equal(section.depth, 0);
    assert.equal("state" in section, false);
    if (section.kind === "hidden_section") {
      assert.equal(section.collapsed, true);
      assert.equal(section.count, 2);
    }
    assert.equal(collapsedRows.some((r) => r.kind === "hidden_project"), false);

    // Expanded when hiddenSectionOpen: true
    const expandedRows = buildRows(
      makeInput({
        hosts: [hOnline, hOffline],
        projects: [pVisible, pHidden1, pHidden1Online, pHidden2],
        workspaces: [wHidden],
        threads: [tHidden],
        layout,
        hiddenSectionOpen: true,
      }),
    );
    const tail = expandedRows.slice(-3);
    assert.deepEqual(
      tail.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        "hidden_section:hidden@0",
        `hidden_project:hidden:${pHidden1Online.key}|${pHidden1.key}@1`,
        `hidden_project:hidden:${pHidden2.key}@1`,
      ],
    );
    assert.equal(tail[0].kind, "hidden_section");
    assert.equal("state" in tail[0], false);
    if (tail[0].kind === "hidden_section") {
      assert.equal(tail[0].collapsed, false);
      assert.equal(tail[0].count, 2);
    }
    const firstHidden = tail[1];
    assert.equal(firstHidden.kind, "hidden_project");
    assert.equal("state" in firstHidden, false);
    if (firstHidden.kind === "hidden_project") {
      assert.equal(firstHidden.name, "Alpha Hidden");
      assert.deepEqual(firstHidden.iconRef, pHidden1Online.ref);
      assert.deepEqual(firstHidden.defaultRef, pHidden1Online.ref);
      assert.deepEqual(firstHidden.hiddenKeys, [pHidden1Online.key, pHidden1.key]);
    }
  });
});

describe("groups, order, and pins", () => {
  it("lists pinned, then groups in saved order including empty ones, then saved ungrouped, then the rest by name", () => {
    const pA = makeProject("a", "h1", { name: "Alpha" });
    const pB = makeProject("b", "h1", { name: "Bravo" });
    const pC = makeProject("c", "h1", { name: "Charlie" });
    const pD = makeProject("d", "h1", { name: "Delta" });
    const pE = makeProject("e", "h1", { name: "Echo" });
    const wA = makeWorkspace("wa", pA.key);
    const tPin = makeThread("pin", wA.key);

    const rows = buildRows(
      makeInput({
        projects: [pE, pD, pC, pB, pA],
        workspaces: [wA],
        threads: [tPin],
        layout: makeLayout({
          pins: [tPin.key, "h1:missing-thread"],
          groups: [
            { id: "g1", name: "Work", projects: [pC.key, "h1:gone"] },
            { id: "g2", name: "Empty", projects: ["h1:also-gone"] },
          ],
          projects: [pE.key, "h1:missing-proj"],
        }),
      }),
    );

    const top = rows
      .filter((r) => r.depth === 0)
      .map((r) => (r.kind === "project" ? r.name : r.kind === "group" ? `group:${r.name}` : r.kind));
    assert.deepEqual(top, ["pinned", "group:Work", "group:Empty", "Echo", "Alpha", "Bravo", "Delta"]);
  });

  it("places a merged project once at its first saved position across groups", () => {
    const mac = makeHost("mac");
    const mini = makeHost("mini");
    const pMac = makeProject("salaat", "mac", { name: "Salaat" });
    const pMini = makeProject("salaat", "mini", { name: "Salaat" });

    const rows = buildRows(
      makeInput({
        hosts: [mac, mini],
        projects: [pMac, pMini],
        projectKeys: {
          [pMac.key]: "remote:github.com/org/salaat",
          [pMini.key]: "remote:github.com/org/salaat",
        },
        layout: makeLayout({
          groups: [
            { id: "g1", name: "First", projects: [pMini.key] },
            { id: "g2", name: "Second", projects: [pMac.key] },
          ],
          projects: [pMac.key],
        }),
      }),
    );

    const projectRows = rows.filter((r) => r.kind === "project");
    assert.equal(projectRows.length, 1);
    assert.equal(projectRows[0].group, "g1");
  });

  it("moves pinned top-level threads to Pinned in saved order, flat with their subagents, and ignores pinned subagents", () => {
    const p = makeProject("app");
    const w1 = makeWorkspace("w1", p.key);
    const t1 = makeThread("t1", w1.key, "h1", { lastActivityAt: 100 });
    const t2 = makeThread("t2", w1.key, "h1", { lastActivityAt: 500 });
    const sub = makeThread("sub", w1.key, "h1", { parentKey: t1.key, status: "running" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w1],
        threads: [t1, t2, sub],
        layout: makeLayout({ pins: [sub.key, t1.key, t2.key] }),
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.key}@${r.depth}`),
      [
        "pinned@0",
        `${t1.key}@1`,
        `${sub.key}@2`,
        `${t2.key}@1`,
        `project:${p.key}@0`,
      ],
    );
  });

  it("shows a workspace PR line at most once when threads in that workspace are pinned", () => {
    const p = makeProject("app");
    const wPinnedOnly = makeWorkspace("pinned-only", p.key);
    const wMixed = makeWorkspace("mixed", p.key);
    const wMixedGroup = makeWorkspace("mixed-group", p.key);

    const po1 = makeThread("po1", wPinnedOnly.key, "h1", { lastActivityAt: 300 });
    const po2 = makeThread("po2", wPinnedOnly.key, "h1", { lastActivityAt: 200 });
    const mxPin = makeThread("mx-pin", wMixed.key, "h1", { lastActivityAt: 300 });
    const mxSolo = makeThread("mx-solo", wMixed.key, "h1", { lastActivityAt: 200 });
    const mgPin = makeThread("mg-pin", wMixedGroup.key, "h1", { lastActivityAt: 300 });
    const mg1 = makeThread("mg1", wMixedGroup.key, "h1", { lastActivityAt: 200 });
    const mg2 = makeThread("mg2", wMixedGroup.key, "h1", { lastActivityAt: 100 });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wPinnedOnly, wMixed, wMixedGroup],
        threads: [po1, po2, mxPin, mxSolo, mgPin, mg1, mg2],
        pullRequests: {
          [wPinnedOnly.key]: { ...pr, number: 1 },
          [wMixed.key]: { ...pr, number: 2 },
          [wMixedGroup.key]: { ...pr, number: 3 },
        },
        layout: makeLayout({ pins: [po1.key, po2.key, mxPin.key, mgPin.key] }),
      }),
    );

    const byKey = new Map(rows.map((r) => [r.key, r]));
    const prNumber = (key: string) => {
      const row = byKey.get(key);
      return row && "pullRequest" in row ? (row.pullRequest?.number ?? null) : null;
    };

    // Two pinned threads in the same workspace: only the first pinned thread gets the PR line.
    assert.equal(prNumber(po1.key), 1);
    assert.equal(prNumber(po2.key), null);

    // Pinned thread whose workspace also has an unpinned lone thread: lone thread gets the PR line.
    assert.equal(prNumber(mxPin.key), null);
    assert.equal(prNumber(mxSolo.key), 2);

    // Pinned thread whose workspace also has an unpinned group: group row gets the PR line.
    assert.equal(prNumber(mgPin.key), null);
    assert.equal(prNumber(`workspace:${wMixedGroup.key}`), 3);
  });
});

describe("collapse and empty projects", () => {
  it("hides children of a collapsed heading and shows the most urgent state and selected mark", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const tRead = makeThread("read", w.key);
    const tRun = makeThread("run", w.key, "h1", { status: "running" });
    const subPerm = makeThread("perm", w.key, "h1", {
      parentKey: tRun.key,
      attentionReason: "permission",
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [tRead, tRun, subPerm],
        active: subPerm.key,
        layout: makeLayout({
          groups: [{ id: "g1", name: "Work", projects: [p.key] }],
          collapsed: ["group:g1"],
        }),
      }),
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, "group");
    if (rows[0].kind === "group") {
      assert.equal(rows[0].state, "needs_input");
      assert.equal(rows[0].selected, true);
    }
  });

  it("hides empty projects including a merged one with no rows on any host", () => {
    const mac = makeHost("mac");
    const mini = makeHost("mini");
    const pEmpty = makeProject("empty", "mac", { name: "Empty" });
    const pMergedMac = makeProject("m", "mac", { name: "Merged Empty" });
    const pMergedMini = makeProject("m", "mini", { name: "Merged Empty" });
    const pHasThread = makeProject("live", "mac", { name: "Live" });
    const wLive = makeWorkspace("wl", pHasThread.key, "mac");
    const tLive = makeThread("tl", wLive.key, "mac");

    const rows = buildRows(
      makeInput({
        hosts: [mac, mini],
        projects: [pEmpty, pMergedMac, pMergedMini, pHasThread],
        workspaces: [wLive],
        threads: [tLive],
        projectKeys: {
          [pMergedMac.key]: "remote:github.com/org/m",
          [pMergedMini.key]: "remote:github.com/org/m",
        },
        layout: makeLayout({ hideEmptyProjects: true }),
      }),
    );

    assert.deepEqual(
      rows.filter((r) => r.kind === "project").map((r) => r.name),
      ["Live"],
    );
  });

  it("shows a fold row with running count and selected mark when collapsed, and Show fewer when expanded", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const parent = makeThread("parent", w.key);
    const running = [1, 2, 3, 4, 5, 6].map((n) =>
      makeThread(`r${n}`, w.key, "h1", {
        parentKey: parent.key,
        status: "running",
        createdAt: 100 - n,
      }),
    );
    const idle = makeThread("idle", w.key, "h1", { parentKey: parent.key });

    const collapsedRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, ...running, idle],
        active: running[5].key,
      }),
    );
    const fold = collapsedRows.find((r) => r.kind === "fold");
    assert.equal(fold?.kind, "fold");
    if (fold?.kind === "fold") {
      assert.equal(fold.label, "2 more, 1 running");
      assert.equal(fold.state, "running");
      assert.equal(fold.selected, true);
    }

    const expandedRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, ...running, idle],
        expanded: new Set([parent.key]),
      }),
    );
    assert.equal(
      expandedRows.some((r) => r.kind === "fold"),
      false,
    );
    const expandedParent = expandedRows.find((r) => r.key === parent.key);
    assert.equal(expandedParent?.kind, "thread");
    if (expandedParent?.kind === "thread") {
      assert.equal(expandedParent.subagents?.foldMode, "expanded");
      assert.equal(expandedParent.subagents?.childrenVisible, true);
      assert.equal(expandedParent.subagents?.hiddenCount, 0);
      assert.equal(expandedParent.subagents?.total, 7);
      assert.equal(expandedParent.subagents?.running, 6);
    }
  });
});

describe("parent-thread fold and subagent summary", () => {
  it("renders an idle parent with finished subagents as a single row with no fold row", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const parent = makeThread("parent", w.key);
    const done1 = makeThread("done1", w.key, "h1", {
      parentKey: parent.key,
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
    });
    const done2 = makeThread("done2", w.key, "h1", {
      parentKey: parent.key,
      status: "idle",
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, done1, done2],
        active: done1.key,
      }),
    );

    assert.deepEqual(
      rows.map((r) => r.key),
      [`project:${p.key}`, parent.key],
    );
    assert.equal(rows.some((r) => r.kind === "fold"), false);
    const parentRow = rows[1];
    assert.equal(parentRow.kind, "thread");
    if (parentRow.kind === "thread") {
      assert.deepEqual(parentRow.subagents, {
        total: 2,
        running: 0,
        needsInput: 0,
        failed: 0,
        waiting: 0,
        foldMode: "auto",
        childrenVisible: false,
        hiddenCount: 2,
        hasSelectedHidden: true,
      });
      assert.equal(parentRow.selected, false);
      assert.equal(parentRow.selectedInside, true);
    }
  });

  it("shows active children and N more row in auto mode when some subagents are active", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const parent = makeThread("parent", w.key);
    const r1 = makeThread("r1", w.key, "h1", { parentKey: parent.key, status: "running", createdAt: 20 });
    const r2 = makeThread("r2", w.key, "h1", { parentKey: parent.key, status: "running", createdAt: 10 });
    const done = [1, 2, 3].map((n) =>
      makeThread(`d${n}`, w.key, "h1", { parentKey: parent.key, status: "idle" }),
    );

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, r1, r2, ...done],
      }),
    );

    assert.deepEqual(
      rows.map((r) => r.key),
      [`project:${p.key}`, parent.key, r1.key, r2.key, `fold:${parent.key}`],
    );
    const parentRow = rows[1];
    assert.equal(parentRow.kind, "thread");
    if (parentRow.kind === "thread") {
      assert.deepEqual(parentRow.subagents, {
        total: 5,
        running: 2,
        needsInput: 0,
        failed: 0,
        waiting: 0,
        foldMode: "auto",
        childrenVisible: true,
        hiddenCount: 3,
        hasSelectedHidden: false,
      });
    }
    const foldRow = rows[4];
    assert.equal(foldRow.kind, "fold");
    if (foldRow.kind === "fold") {
      assert.equal(foldRow.label, "3 more");
      assert.equal(foldRow.hiddenCount, 3);
    }
  });

  it("hides all children for a manually folded parent and counts recursive descendant states", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const parent = makeThread("parent", w.key);
    const runningChild = makeThread("c-run", w.key, "h1", {
      parentKey: parent.key,
      status: "running",
    });
    const permChild = makeThread("c-perm", w.key, "h1", {
      parentKey: parent.key,
      attentionReason: "permission",
    });
    const failedGrandchild = makeThread("gc-fail", w.key, "h1", {
      parentKey: runningChild.key,
      requiresAttention: true,
      attentionReason: "error",
    });
    const waitingGrandchild = makeThread("gc-wait", w.key, "h1", {
      parentKey: permChild.key,
      status: "idle",
      backgroundWorkCount: 2,
    });
    const finishedGrandchild = makeThread("gc-done", w.key, "h1", {
      parentKey: runningChild.key,
      status: "idle",
      requiresAttention: true,
      attentionReason: "finished",
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, runningChild, permChild, failedGrandchild, waitingGrandchild, finishedGrandchild],
        active: failedGrandchild.key,
        layout: makeLayout({ foldedThreads: [parent.key] }),
      }),
    );

    assert.deepEqual(
      rows.map((r) => r.key),
      [`project:${p.key}`, parent.key],
    );
    const parentRow = rows[1];
    assert.equal(parentRow.kind, "thread");
    if (parentRow.kind === "thread") {
      assert.deepEqual(parentRow.subagents, {
        total: 5,
        running: 1,
        needsInput: 1,
        failed: 1,
        waiting: 1,
        foldMode: "folded",
        childrenVisible: false,
        hiddenCount: 5,
        hasSelectedHidden: true,
      });
      assert.equal(parentRow.selected, false);
      assert.equal(parentRow.selectedInside, true);
    }
  });

  it("temporarily reveals a manually folded parent without changing saved foldedThreads", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const parent = makeThread("parent", w.key);
    const child = makeThread("child", w.key, "h1", {
      parentKey: parent.key,
      status: "idle",
    });
    const layout = makeLayout({ foldedThreads: [parent.key] });

    const revealedRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, child],
        layout,
        revealed: new Set([parent.key]),
        active: child.key,
      }),
    );
    assert.deepEqual(layout.foldedThreads, [parent.key]);
    assert.deepEqual(
      revealedRows.map((r) => r.key),
      [`project:${p.key}`, parent.key, child.key],
    );
    const revealedParent = revealedRows[1];
    assert.equal(revealedParent.kind, "thread");
    if (revealedParent.kind === "thread") {
      assert.equal(revealedParent.subagents?.foldMode, "folded");
      assert.equal(revealedParent.subagents?.childrenVisible, true);
      assert.equal(revealedParent.subagents?.hiddenCount, 0);
      assert.equal(revealedParent.selected, false);
    }

    const refoldedRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, child],
        layout,
        revealed: new Set(),
        active: child.key,
      }),
    );
    assert.deepEqual(
      refoldedRows.map((r) => r.key),
      [`project:${p.key}`, parent.key],
    );
  });

  it("expands all children by hand with no fold row", () => {
    const p = makeProject("app");
    const w = makeWorkspace("w", p.key);
    const parent = makeThread("parent", w.key);
    const children = [1, 2, 3].map((n) =>
      makeThread(`c${n}`, w.key, "h1", { parentKey: parent.key, status: "idle" }),
    );

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, ...children],
        layout: makeLayout({ foldedThreads: [parent.key] }),
        expanded: new Set([parent.key]),
      }),
    );

    assert.equal(rows.some((r) => r.kind === "fold"), false);
    assert.equal(rows.filter((r) => r.kind === "thread").length, 4);
    const parentRow = rows[1];
    assert.equal(parentRow.kind, "thread");
    if (parentRow.kind === "thread") {
      assert.equal(parentRow.subagents?.foldMode, "expanded");
      assert.equal(parentRow.subagents?.childrenVisible, true);
      assert.equal(parentRow.subagents?.hiddenCount, 0);
    }
  });
});

describe("single-thread workspace titles", () => {
  const threadRow = (rows: ReturnType<typeof buildRows>, key: string) => {
    const row = rows.find((r) => r.key === key);
    assert.equal(row?.kind, "thread");
    if (row?.kind !== "thread") throw new Error(`Expected thread row for ${key}`);
    return row;
  };

  it("uses workspace title and renames workspace for a lone top-level thread", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const w = makeWorkspace("w1", p.key, "h1", {
      title: "Fix login bug",
      branch: "fix/login",
    });
    const t = makeThread("t1", w.key, "h1", { title: "Initial prompt" });

    const rows = buildRows(makeInput({ projects: [p], workspaces: [w], threads: [t] }));
    const row = threadRow(rows, t.key);
    assert.equal(row.title, "Fix login bug");
    assert.equal(row.renameTarget, "workspace");
  });

  it("uses workspace title and renames workspace for a pinned lone top-level thread", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const w = makeWorkspace("w1", p.key, "h1", {
      title: "Release checklist",
      branch: "release/v2",
    });
    const t = makeThread("t1", w.key, "h1", { title: "Start checklist" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [t],
        layout: makeLayout({ pins: [t.key] }),
      }),
    );
    const row = threadRow(rows, t.key);
    assert.equal(row.pinned, true);
    assert.equal(row.title, "Release checklist");
    assert.equal(row.renameTarget, "workspace");
  });

  it("uses thread titles when a workspace has two top-level threads and one is pinned", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const w = makeWorkspace("w1", p.key, "h1", {
      title: "Shared workspace",
      branch: "feat/shared",
    });
    const tPinned = makeThread("t1", w.key, "h1", { title: "Pinned thread" });
    const tOther = makeThread("t2", w.key, "h1", { title: "Unpinned thread" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [tPinned, tOther],
        layout: makeLayout({ pins: [tPinned.key] }),
      }),
    );
    const pinnedRow = threadRow(rows, tPinned.key);
    const otherRow = threadRow(rows, tOther.key);
    assert.equal(pinnedRow.title, "Pinned thread");
    assert.equal(pinnedRow.renameTarget, "thread");
    assert.equal(otherRow.title, "Unpinned thread");
    assert.equal(otherRow.renameTarget, "thread");
  });

  it("falls back to thread title when workspace title is null or whitespace", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const wNull = makeWorkspace("wNull", p.key, "h1", { title: null, name: "feature" });
    const wSpace = makeWorkspace("wSpace", p.key, "h1", { title: "   ", name: "other" });
    const tNull = makeThread("tNull", wNull.key, "h1", { title: "Null ws thread" });
    const tSpace = makeThread("tSpace", wSpace.key, "h1", { title: "Space ws thread" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wNull, wSpace],
        threads: [tNull, tSpace],
      }),
    );
    assert.equal(threadRow(rows, tNull.key).title, "Null ws thread");
    assert.equal(threadRow(rows, tNull.key).renameTarget, "thread");
    assert.equal(threadRow(rows, tSpace.key).title, "Space ws thread");
    assert.equal(threadRow(rows, tSpace.key).renameTarget, "thread");
  });

  it("falls back to thread title when workspace title matches branch name case-insensitively", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const w = makeWorkspace("w1", p.key, "h1", { title: "Main", branch: "main" });
    const t = makeThread("t1", w.key, "h1", { title: "Investigate crash" });

    const rows = buildRows(makeInput({ projects: [p], workspaces: [w], threads: [t] }));
    const row = threadRow(rows, t.key);
    assert.equal(row.title, "Investigate crash");
    assert.equal(row.renameTarget, "thread");
  });

  it("falls back to thread title when workspace title matches project name case-insensitively", () => {
    const p = makeProject("app", "h1", { name: "Paseo Plugins" });
    const w = makeWorkspace("w1", p.key, "h1", {
      title: "paseo plugins",
      branch: "dev",
    });
    const t = makeThread("t1", w.key, "h1", { title: "Update docs" });

    const rows = buildRows(makeInput({ projects: [p], workspaces: [w], threads: [t] }));
    const row = threadRow(rows, t.key);
    assert.equal(row.title, "Update docs");
    assert.equal(row.renameTarget, "thread");
  });

  it("always uses thread title for subagents even when alone in another workspace", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const wMain = makeWorkspace("main", p.key, "h1", { title: "Main work" });
    const wSub = makeWorkspace("sub", p.key, "h1", {
      kind: "worktree",
      title: "Subagent worktree title",
      branch: "wt/sub",
    });
    const parent = makeThread("parent", wMain.key, "h1", { title: "Parent" });
    const sub = makeThread("sub", wSub.key, "h1", {
      parentKey: parent.key,
      title: "Run tests",
      status: "running",
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wMain, wSub],
        threads: [parent, sub],
      }),
    );
    const subRow = threadRow(rows, sub.key);
    assert.equal(subRow.isSubagent, true);
    assert.equal(subRow.title, "Run tests");
    assert.equal(subRow.renameTarget, "thread");
  });

  it("sorts lone-thread rows by displayed workspace title when sort is title", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const wA = makeWorkspace("wa", p.key, "h1", { title: "Alpha workspace", branch: "feat/a" });
    const wB = makeWorkspace("wb", p.key, "h1", { title: "Zeta workspace", branch: "feat/b" });
    const tZ = makeThread("tz", wA.key, "h1", { title: "Zzz thread" });
    const tA = makeThread("ta", wB.key, "h1", { title: "Aaa thread" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wA, wB],
        threads: [tZ, tA],
        layout: makeLayout({ sort: "title" }),
      }),
    );
    const titles = rows
      .filter((r): r is Extract<typeof r, { kind: "thread" }> => r.kind === "thread")
      .map((r) => r.title);
    assert.deepEqual(titles, ["Alpha workspace", "Zeta workspace"]);
  });

  it("sorts workspace group items by workspace name when sort is title", () => {
    const p = makeProject("app", "h1", { name: "My App" });
    const wGroup = makeWorkspace("wg", p.key, "h1", { title: "Beta group" });
    const wSoloA = makeWorkspace("wa", p.key, "h1", { title: "Alpha solo" });
    const wSoloZ = makeWorkspace("wz", p.key, "h1", { title: "Gamma solo" });
    const tG1 = makeThread("tg1", wGroup.key, "h1", { title: "Zzz first in group" });
    const tG2 = makeThread("tg2", wGroup.key, "h1", { title: "Yyy second in group" });
    const tA = makeThread("ta", wSoloA.key, "h1", { title: "Solo A" });
    const tZ = makeThread("tz", wSoloZ.key, "h1", { title: "Solo Z" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wGroup, wSoloA, wSoloZ],
        threads: [tG1, tG2, tA, tZ],
        layout: makeLayout({ sort: "title" }),
      }),
    );
    const depth1Labels = rows
      .filter((r) => r.depth === 1)
      .map((r) => (r.kind === "workspace" ? r.name : r.kind === "thread" ? r.title : r.key));
    assert.deepEqual(depth1Labels, ["Alpha solo", "Beta group", "Gamma solo"]);
  });
});

describe("row metadata for groups, projects, and threads", () => {
  it("populates group color, icon, count, project count, iconRef, and thread projectName", () => {
    const h1 = makeHost("h1");
    const h2 = makeHost("h2");
    const h3 = makeHost("h3");
    const p1 = makeProject("p1", "h1", { name: "Alpha", iconRevision: "automatic:none:abc" });
    const p2 = makeProject("p1", "h2", { name: "Alpha", iconRevision: "automatic:abc123" });
    const p3 = makeProject("p2", "h3", { name: "Alpha", iconRevision: "custom:def456" });
    const pEmpty = makeProject("pEmpty", "h1", { name: "Empty" });
    const w1 = makeWorkspace("w1", p1.key, "h1");
    const w2 = makeWorkspace("w2", p1.key, "h1");
    const t1 = makeThread("t1", w1.key, "h1", { createdAt: 300 });
    const t2 = makeThread("t2", w1.key, "h1", { createdAt: 200 });
    const sub = makeThread("sub", w1.key, "h1", { parentKey: t1.key });

    const rows = buildRows(
      makeInput({
        hosts: [h1, h2, h3],
        projects: [p1, p2, p3, pEmpty],
        projectKeys: {
          [p1.key]: "shared:alpha",
          [p2.key]: "shared:alpha",
          [p3.key]: "shared:alpha",
        },
        workspaces: [w1, w2],
        threads: [t1, t2, sub],
        layout: makeLayout({
          groups: [
            { id: "g1", name: "Work", projects: [p1.key, pEmpty.key], color: "teal", icon: "Rocket" },
          ],
        }),
      }),
    );

    const groupRow = rows.find((r) => r.kind === "group");
    assert.equal(groupRow?.kind, "group");
    if (groupRow?.kind === "group") {
      assert.equal(groupRow.color, "teal");
      assert.equal(groupRow.icon, "Rocket");
      assert.equal(groupRow.count, 3);
    }

    const projectRow = rows.find((r) => r.kind === "project" && r.name === "Alpha");
    assert.equal(projectRow?.kind, "project");
    if (projectRow?.kind === "project") {
      assert.equal(projectRow.count, 3);
      assert.deepEqual(projectRow.iconRef, p2.ref);
    }

    const threadRow = rows.find((r) => r.kind === "thread" && r.thread.id === "t1");
    assert.equal(threadRow?.kind, "thread");
    if (threadRow?.kind === "thread") {
      assert.equal(threadRow.projectName, "Alpha");
    }
  });
});

describe("failed subagent rollup (H1)", () => {
  it("rolls up a subagent with status error and cleared attention into subagents.failed", () => {
    const p = makeProject("p1", "h1", { name: "Alpha" });
    const w = makeWorkspace("w1", p.key, "h1");
    const parent = makeThread("parent", w.key, "h1", { status: "idle" });
    const failedSub = makeThread("sub-err", w.key, "h1", {
      parentKey: parent.key,
      status: "error",
      requiresAttention: false,
      attentionReason: null,
    });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [parent, failedSub],
      }),
    );

    const parentRow = rows.find((r) => r.kind === "thread" && r.thread.key === parent.key);
    assert.equal(parentRow?.kind, "thread");
    if (parentRow?.kind === "thread") {
      assert.equal(parentRow.subagents?.total, 1);
      assert.equal(parentRow.subagents?.failed, 1);
      assert.equal(parentRow.subagents?.childrenVisible, false);
    }
  });
});

describe("getHiddenProjects with JSON entity keys (H7)", () => {
  it("matches offline-host remote project keys encoded as JSON tuples", () => {
    const hOnline = makeHost("srv_online");
    const pOnline = makeProject("remote:github.com/org/repo", "srv_online", {
      name: "Shared Repo",
    });
    const offlineJsonKey = JSON.stringify(["srv_offline", "remote:github.com/org/repo"]);
    const otherJsonKey = JSON.stringify(["srv_offline", "remote:github.com/org/other"]);

    const hidden = getHiddenProjects(
      [pOnline],
      [hOnline],
      { [pOnline.key]: "remote:github.com/org/repo" },
      { hiddenProjects: [offlineJsonKey, otherJsonKey] },
    );

    assert.equal(hidden.length, 1);
    assert.equal(hidden[0].name, "Shared Repo");
    assert.ok(hidden[0].placementKeys.includes(pOnline.key));
    assert.ok(hidden[0].placementKeys.includes(offlineJsonKey));
    assert.equal(hidden[0].placementKeys.includes(otherJsonKey), false);
  });
});

describe("per-project empty workspace fold", () => {
  it("keeps a solo empty checkout visible when the project has no active threads", () => {
    const p = makeProject("solo-empty", "h1", { name: "Brand New" });
    const wEmpty = makeWorkspace("we1", p.key, "h1", { kind: "local_checkout", name: "main" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wEmpty],
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [`project:project:${p.key}@0`, `workspace:workspace:${wEmpty.key}@1`],
    );
  });

  it("folds a single empty workspace when the project also has an active thread", () => {
    const p = makeProject("app", "h1", { name: "App" });
    const wActive = makeWorkspace("wa", p.key, "h1");
    const wEmpty = makeWorkspace("we", p.key, "h1", { kind: "worktree", name: "wt-empty" });
    const t = makeThread("t1", wActive.key, "h1");

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wActive, wEmpty],
        threads: [t],
      }),
    );

    const fold = rows.find((r) => r.kind === "empty_fold");
    assert.ok(fold && fold.kind === "empty_fold");
    assert.equal(fold.key, `empty:${p.key}`);
    assert.equal(fold.scopeKey, p.key);
    assert.equal(fold.count, 1);
    assert.equal(fold.expanded, false);
    assert.equal(rows.some((r) => r.key === `workspace:${wEmpty.key}`), false);
  });

  it("folds 2+ empty workspaces when the project has no active threads", () => {
    const p = makeProject("app", "h1", { name: "App" });
    const w1 = makeWorkspace("we1", p.key, "h1", { name: "alpha" });
    const w2 = makeWorkspace("we2", p.key, "h1", { name: "beta" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w1, w2],
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [`project:project:${p.key}@0`, `empty_fold:empty:${p.key}@1`],
    );
    const fold = rows[1];
    assert.equal(fold.kind, "empty_fold");
    if (fold.kind === "empty_fold") {
      assert.equal(fold.count, 2);
      assert.equal(fold.expanded, false);
    }
  });

  it("auto-reveals the active empty workspace above the fold row while keeping others folded", () => {
    const p = makeProject("app", "h1", { name: "App" });
    const w1 = makeWorkspace("we1", p.key, "h1", { name: "alpha" });
    const w2 = makeWorkspace("we2", p.key, "h1", { name: "beta" });
    const w3 = makeWorkspace("we3", p.key, "h1", { name: "gamma" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w1, w2, w3],
        activeWorkspace: w2.key,
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        `project:project:${p.key}@0`,
        `workspace:workspace:${w2.key}@1`,
        `empty_fold:empty:${p.key}@1`,
      ],
    );
    const fold = rows[2];
    assert.equal(fold.kind, "empty_fold");
    if (fold.kind === "empty_fold") {
      assert.equal(fold.count, 2);
      assert.equal(fold.expanded, false);
    }
  });

  it("emits expanded empty_fold and indents empty workspaces at depth + 1 when scope is expanded", () => {
    const p = makeProject("app", "h1", { name: "App" });
    const w1 = makeWorkspace("we1", p.key, "h1", { name: "alpha" });
    const w2 = makeWorkspace("we2", p.key, "h1", { name: "beta" });

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w1, w2],
        expandedEmptyScopes: new Set([p.key]),
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        `project:project:${p.key}@0`,
        `empty_fold:empty:${p.key}@1`,
        `workspace:workspace:${w1.key}@2`,
        `workspace:workspace:${w2.key}@2`,
      ],
    );
    const fold = rows[1];
    assert.equal(fold.kind, "empty_fold");
    if (fold.kind === "empty_fold") {
      assert.equal(fold.count, 2);
      assert.equal(fold.expanded, true);
    }
  });

  it("emits all empty workspaces directly when disableEmptyFold is true", () => {
    const p = makeProject("app", "h1", { name: "App" });
    const wActive = makeWorkspace("wa", p.key, "h1");
    const w1 = makeWorkspace("we1", p.key, "h1", { name: "alpha" });
    const w2 = makeWorkspace("we2", p.key, "h1", { name: "beta" });
    const t = makeThread("t1", wActive.key, "h1");

    const rows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wActive, w1, w2],
        threads: [t],
        disableEmptyFold: true,
      }),
    );

    assert.equal(rows.some((r) => r.kind === "empty_fold"), false);
    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        `project:project:${p.key}@0`,
        `thread:${t.key}@1`,
        `workspace:workspace:${w1.key}@1`,
        `workspace:workspace:${w2.key}@1`,
      ],
    );
  });

  it("hides an online remote: project when only an offline host JSON-tuple key is in layout.hiddenProjects", () => {
    const mini = makeHost("mini", { label: "Mini", online: true });
    const mac = makeHost("mac", { label: "Mac", online: false });
    const pMini = makeProject("remote:repo-1", "mini", { name: "Repo 1" });
    const w = makeWorkspace("w1", pMini.key, "mini");
    const t = makeThread("t1", w.key, "mini");

    const rows = buildRows(
      makeInput({
        hosts: [mini, mac],
        projects: [pMini],
        workspaces: [w],
        threads: [t],
        hiddenSectionOpen: true,
        layout: makeLayout({
          hiddenProjects: [JSON.stringify(["mac", "remote:repo-1"])],
        }),
      }),
    );

    assert.equal(rows.some((r) => r.kind === "project"), false);
    assert.equal(rows.some((r) => r.kind === "thread"), false);
    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      ["hidden_section:hidden@0", `hidden_project:hidden:${pMini.key}@1`],
    );
  });
});

describe("No project section for standalone chats", () => {
  it("lists unpinned standalone chats and empty standalone workspaces at the top below pinned", () => {
    const p = makeProject("p1", "h1", { name: "Alpha" });
    const wProj = makeWorkspace("wProj", p.key, "h1");
    const tProj = makeThread("tProj", wProj.key, "h1", { title: "Project task" });

    const pHidden = makeProject("p2", "h1", { name: "HiddenRepo" });

    const wStandalone = makeWorkspace("wks_solo", "", "h1", { kind: "directory", name: "New workspace" });
    const tSolo1 = makeThread("tSolo1", wStandalone.key, "h1", { title: "Chat one", createdAt: 100 });
    const tSolo2 = makeThread("tSolo2", wStandalone.key, "h1", { title: "Chat two", createdAt: 200 });
    const wEmptySolo = makeWorkspace("wks_empty", "", "h1", { kind: "directory", name: "Empty chat" });

    const rows = buildRows(
      makeInput({
        projects: [p, pHidden],
        workspaces: [wProj, wStandalone, wEmptySolo],
        threads: [tProj, tSolo1, tSolo2],
        layout: makeLayout({ hiddenProjects: [pHidden.key] }),
      }),
    );

    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        "no_project:no_project@0",
        `thread:${tSolo2.key}@1`,
        `thread:${tSolo1.key}@1`,
        `workspace:workspace:${wEmptySolo.key}@1`,
        `project:project:${p.key}@0`,
        `thread:${tProj.key}@1`,
        "hidden_section:hidden@0",
      ],
    );
    const heading = rows.find((r) => r.kind === "no_project");
    assert.ok(heading && heading.kind === "no_project");
    assert.equal(heading.count, 3);
    assert.equal(heading.collapsed, false);
  });

  it("omits the No project heading when the only standalone chat is pinned", () => {
    const wStandalone = makeWorkspace("wks_solo", "", "h1", { kind: "directory" });
    const tSolo = makeThread("tSolo", wStandalone.key, "h1", { title: "Pinned chat" });

    const rows = buildRows(
      makeInput({
        workspaces: [wStandalone],
        threads: [tSolo],
        layout: makeLayout({ pins: [tSolo.key] }),
      }),
    );

    assert.equal(rows.some((r) => r.kind === "no_project"), false);
    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      ["pinned:pinned@0", `thread:${tSolo.key}@1`],
    );
  });

  it("rolls up urgent state and active selection when collapsed", () => {
    const wStandalone = makeWorkspace("wks_solo", "", "h1", { kind: "directory" });
    const tSolo = makeThread("tSolo", wStandalone.key, "h1", {
      title: "Running chat",
      status: "running",
    });

    const rows = buildRows(
      makeInput({
        workspaces: [wStandalone],
        threads: [tSolo],
        active: tSolo.key,
        layout: makeLayout({ collapsed: ["no_project"] }),
      }),
    );

    assert.equal(rows.length, 1);
    const heading = rows[0];
    assert.equal(heading.kind, "no_project");
    if (heading.kind === "no_project") {
      assert.equal(heading.collapsed, true);
      assert.equal(heading.state, "running");
      assert.equal(heading.selected, true);
      assert.equal(heading.count, 1);
    }
  });

  it("splits standalone chats under a heading per host when they span several hosts", () => {
    const h1 = makeHost("h1", { label: "MacBook", online: true });
    const h2 = makeHost("h2", { label: "Mini", online: false });
    const w1 = makeWorkspace("w1", "", "h1", { kind: "directory" });
    const w2 = makeWorkspace("w2", "", "h2", { kind: "directory" });
    const wEmpty2 = makeWorkspace("we2", "", "h2", { kind: "directory", name: "Empty chat" });
    const t1 = makeThread("t1", w1.key, "h1", { createdAt: 100 });
    const t2 = makeThread("t2", w2.key, "h2", { createdAt: 200, status: "running" });
    const base = { hosts: [h1, h2], workspaces: [w2, wEmpty2, w1], threads: [t2, t1] };

    const rows = buildRows(makeInput({ ...base, layout: makeLayout({ sort: "manual" }) }));
    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        "no_project:no_project@0",
        "host:no_project:h1@1",
        `thread:${t1.key}@2`,
        "host:no_project:h2@1",
        `thread:${t2.key}@2`,
        `workspace:workspace:${wEmpty2.key}@2`,
      ],
    );
    const heading = rows[0];
    assert.ok(heading.kind === "no_project");
    assert.equal(heading.count, 3);
    const mini = rows[3];
    assert.ok(mini.kind === "host");
    assert.equal(mini.label, "Mini");
    assert.equal(mini.online, false);
    assert.equal(mini.placement, null);
    const thread = rows[4];
    assert.ok(thread.kind === "thread");
    assert.deepEqual(thread.order, { list: "threads", scope: "no_project:h2", key: t2.key });

    const collapsedRows = buildRows(
      makeInput({
        ...base,
        active: t2.key,
        layout: makeLayout({ collapsed: ["no_project:h2"] }),
      }),
    );
    assert.deepEqual(
      collapsedRows.map((r) => r.key),
      ["no_project", "no_project:h1", t1.key, "no_project:h2"],
    );
    const collapsedMini = collapsedRows[3];
    assert.ok(collapsedMini.kind === "host");
    assert.equal(collapsedMini.state, "running");
    assert.equal(collapsedMini.selected, true);
  });

  it("does not place workspaces from missing non-empty project keys under No project", () => {
    const wMissingProject = makeWorkspace("wOrphan", '["h1","p_offline"]', "h1");
    const tOrphan = makeThread("tOrphan", wMissingProject.key, "h1", { title: "Orphan" });

    const rows = buildRows(
      makeInput({
        projects: [],
        workspaces: [wMissingProject],
        threads: [tOrphan],
      }),
    );

    assert.deepEqual(rows, []);
  });
});

describe("groupBy modes", () => {
  it("groups unpinned top-level threads by most urgent subtree state in Status mode with held state override", () => {
    const p = makeProject("app", "h1", { name: "Alpha" });
    const pHidden = makeProject("hid", "h1", { name: "Hidden" });
    const wA = makeWorkspace("wa", p.key, "h1");
    const wEmpty = makeWorkspace("we", p.key, "h1");
    const wHidden = makeWorkspace("wh", pHidden.key, "h1");
    const wNoProj = makeWorkspace("wnp", "", "h1", { kind: "directory" });

    const tPinned = makeThread("pin", wA.key, "h1", { status: "idle", createdAt: 900 });
    const tPerm = makeThread("perm", wA.key, "h1", { hasPendingPermission: true, createdAt: 100 });
    const tSubFailParent = makeThread("parent-fail", wA.key, "h1", { status: "idle", lastActivityAt: 500 });
    const tSubFail = makeThread("sub-fail", wA.key, "h1", {
      parentKey: tSubFailParent.key,
      status: "error",
    });
    const tRun = makeThread("run", wA.key, "h1", { status: "running", createdAt: 300 });
    const tWait = makeThread("wait", wNoProj.key, "h1", { waitingOn: 2, lastActivityAt: 400 });
    const tUnread = makeThread("unread", wA.key, "h1", {
      requiresAttention: true,
      attentionReason: "finished",
      lastActivityAt: 100,
    });
    const tHeldUnread = makeThread("held-unread", wA.key, "h1", {
      requiresAttention: false,
      lastActivityAt: 50,
    });
    const tHeldFailed = makeThread("held-failed", wA.key, "h1", {
      requiresAttention: false,
      lastActivityAt: 40,
    });
    const tHidden = makeThread("hidden-t", wHidden.key, "h1", { status: "running" });

    const rows = buildRows(
      makeInput({
        projects: [p, pHidden],
        workspaces: [wA, wEmpty, wHidden, wNoProj],
        threads: [
          tPinned,
          tPerm,
          tSubFailParent,
          tSubFail,
          tRun,
          tWait,
          tUnread,
          tHeldUnread,
          tHeldFailed,
          tHidden,
        ],
        layout: makeLayout({
          groupBy: "status",
          sort: "manual",
          unreadFirst: true,
          pins: [tPinned.key],
          hiddenProjects: [pHidden.key],
        }),
        expanded: new Set([tSubFailParent.key]),
        held: { key: tHeldUnread.key, unread: true, state: "unread" },
      }),
    );

    assert.equal(rows.some((r) => r.key === tHidden.key), false);
    assert.equal(rows.some((r) => r.kind === "workspace" && r.empty), false);
    assert.equal(rows.some((r) => r.kind === "divider"), false);
    assert.equal(rows.some((r) => r.kind === "hidden_section"), true);

    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        "pinned:pinned@0",
        `thread:${tPinned.key}@1`,
        "status_section:status:needs_you@0",
        `thread:${tPerm.key}@1`,
        `thread:${tSubFailParent.key}@1`,
        `thread:${tSubFail.key}@2`,
        "status_section:status:running@0",
        `thread:${tRun.key}@1`,
        "status_section:status:waiting@0",
        `thread:${tWait.key}@1`,
        "status_section:status:unread@0",
        `thread:${tUnread.key}@1`,
        `thread:${tHeldUnread.key}@1`,
        "status_section:status:idle@0",
        `thread:${tHeldFailed.key}@1`,
        "hidden_section:hidden@0",
      ],
    );

    const unreadThreadRow = rows.find((r) => r.key === tUnread.key);
    assert.ok(unreadThreadRow?.kind === "thread");
    assert.notEqual(unreadThreadRow.projectLabel, null);
    assert.equal(unreadThreadRow.ownsWorkspaceLine, true);
    assert.equal(unreadThreadRow.order, null);

    const subFailRow = rows.find((r) => r.key === tSubFail.key);
    assert.ok(subFailRow?.kind === "thread");
    assert.equal(subFailRow.projectLabel, null);

    // Held failed thread stays in Needs you while its own row state stays none.
    const heldFailedRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wA],
        threads: [tHeldFailed],
        layout: makeLayout({ groupBy: "status" }),
        held: { key: tHeldFailed.key, unread: true, state: "failed" },
      }),
    );
    assert.deepEqual(
      heldFailedRows.map((r) => `${r.kind}:${r.key}`),
      ["status_section:status:needs_you", `thread:${tHeldFailed.key}`],
    );
    const heldRow = heldFailedRows[1];
    assert.ok(heldRow.kind === "thread");
    assert.equal(heldRow.state, "none");
  });

  it("folds idle threads past 10 in Status mode with singular/plural labels and opens on expanded or showAllIdle", () => {
    const p = makeProject("app", "h1", { name: "Alpha" });
    const w = makeWorkspace("w1", p.key, "h1");
    const threads = Array.from({ length: 12 }, (_, i) =>
      makeThread(`t${i}`, w.key, "h1", { lastActivityAt: 1000 - i }),
    );
    const eleven = threads.slice(0, 11);

    const foldedTwo = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads,
        active: threads[11].key,
        layout: makeLayout({ groupBy: "status" }),
      }),
    );
    const foldTwo = foldedTwo.find((r) => r.kind === "fold");
    assert.ok(foldTwo?.kind === "fold");
    assert.equal(foldTwo.parentKey, "status:idle");
    assert.equal(foldTwo.label, "2 more idle threads");
    assert.equal(foldTwo.selected, true);

    const foldedOne = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: eleven,
        layout: makeLayout({ groupBy: "status" }),
      }),
    );
    const foldOne = foldedOne.find((r) => r.kind === "fold");
    assert.ok(foldOne?.kind === "fold");
    assert.equal(foldOne.label, "1 more idle thread");

    const expandedByKey = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads,
        expanded: new Set(["status:idle"]),
        layout: makeLayout({ groupBy: "status" }),
      }),
    );
    assert.equal(expandedByKey.some((r) => r.kind === "fold"), false);
    assert.equal(expandedByKey.filter((r) => r.kind === "thread").length, 12);

    const expandedByFlag = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads,
        showAllIdle: true,
        layout: makeLayout({ groupBy: "status" }),
      }),
    );
    assert.equal(expandedByFlag.some((r) => r.kind === "fold"), false);
    assert.equal(expandedByFlag.filter((r) => r.kind === "thread").length, 12);
  });

  it("shows divider only when pinned and unpinned exist in Recent mode and applies unreadFirst even with saved Manual sort", () => {
    const p = makeProject("app", "h1", { name: "org/alpha" });
    const pHidden = makeProject("hid", "h1", { name: "Hidden" });
    const w = makeWorkspace("w1", p.key, "h1");
    const wHidden = makeWorkspace("wh", pHidden.key, "h1");
    const wEmpty = makeWorkspace("we", p.key, "h1");
    const wOrphan = makeWorkspace("wo", "h1:gone", "h1");
    const tOrphan = makeThread("orphan", wOrphan.key, "h1");
    const tPin = makeThread("pin", w.key, "h1", { lastActivityAt: 100 });
    const tReadNew = makeThread("read-new", w.key, "h1", { lastActivityAt: 500 });
    const tUnreadOld = makeThread("unread-old", w.key, "h1", {
      lastActivityAt: 50,
      requiresAttention: true,
      attentionReason: "finished",
    });
    const tHidden = makeThread("hid-t", wHidden.key, "h1", { lastActivityAt: 999 });

    const withPins = buildRows(
      makeInput({
        projects: [p, pHidden],
        workspaces: [w, wHidden, wEmpty, wOrphan],
        threads: [tPin, tReadNew, tUnreadOld, tHidden, tOrphan],
        layout: makeLayout({
          groupBy: "recent",
          sort: "manual",
          unreadFirst: true,
          pins: [tPin.key],
          hiddenProjects: [pHidden.key],
          threadOrder: [tReadNew.key, tUnreadOld.key],
        }),
      }),
    );
    assert.deepEqual(
      withPins.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        "pinned:pinned@0",
        `thread:${tPin.key}@1`,
        "divider:divider:pinned@0",
        `thread:${tUnreadOld.key}@0`,
        `thread:${tReadNew.key}@0`,
        "hidden_section:hidden@0",
      ],
    );
    const recentRow = withPins[3];
    assert.ok(recentRow.kind === "thread");
    assert.equal(recentRow.projectLabel, "alpha");
    assert.equal(recentRow.ownsWorkspaceLine, true);
    assert.equal(recentRow.order, null);

    const pinnedInProject = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [tPin],
        layout: makeLayout({ pins: [tPin.key] }),
      }),
    )[1];
    assert.ok(pinnedInProject.kind === "thread");
    assert.equal(pinnedInProject.projectLabel, "org/alpha");

    const noPins = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w],
        threads: [tReadNew, tUnreadOld],
        layout: makeLayout({ groupBy: "recent" }),
      }),
    );
    assert.equal(noPins.some((r) => r.kind === "divider"), false);
  });

  it("groups by host in hostOrder, falls back for missing hosts, scopes hideEmptyProjects per placement, and puts No project per host", () => {
    const h1 = makeHost("h1", { label: "MacBook", online: true });
    const h2 = makeHost("h2", { label: "Mini", online: false });
    const hEmpty = makeHost("hEmpty", { label: "Empty", online: true });
    const pA1 = makeProject("shared-a", "h1", { name: "Alpha" });
    const pA2 = makeProject("shared-a", "h2", { name: "Alpha" });
    const pB1 = makeProject("beta", "h1", { name: "Beta" });
    const pGhost = makeProject("ghost", "hMissing", { name: "Ghost" });
    const wA1 = makeWorkspace("wa1", pA1.key, "h1");
    const wB1 = makeWorkspace("wb1", pB1.key, "h1");
    const wGhost = makeWorkspace("wg", pGhost.key, "hMissing");
    const wNoProjH1 = makeWorkspace("wnp1", "", "h1", { kind: "directory" });
    const tA1 = makeThread("ta1", wA1.key, "h1");
    const tB1 = makeThread("tb1", wB1.key, "h1");
    const tGhost = makeThread("tg", wGhost.key, "hMissing");
    const tNoProjH1 = makeThread("tnp1", wNoProjH1.key, "h1");

    const rows = buildRows(
      makeInput({
        hosts: [h1, h2, hEmpty],
        projects: [pA1, pA2, pB1, pGhost],
        projectKeys: { [pA1.key]: "remote:alpha", [pA2.key]: "remote:alpha" },
        workspaces: [wA1, wB1, wGhost, wNoProjH1],
        threads: [tA1, tB1, tGhost, tNoProjH1],
        layout: makeLayout({
          groupBy: "host",
          hideEmptyProjects: true,
          groups: [{ id: "g1", name: "Work", projects: [pB1.key] }],
        }),
      }),
    );

    // h2 has only empty pA2 (hideEmptyProjects is per placement) and hEmpty has nothing.
    assert.deepEqual(
      rows.map((r) => `${r.kind}:${r.key}@${r.depth}`),
      [
        "host_section:host_section:h1@0",
        "no_project:no_project:h1@1",
        `thread:${tNoProjH1.key}@2`,
        `project:project:${pB1.key}@1`,
        `thread:${tB1.key}@2`,
        `project:project:${pA1.key}@1`,
        `thread:${tA1.key}@2`,
        "host_section:host_section:hMissing@0",
        `project:project:${pGhost.key}@1`,
        `thread:${tGhost.key}@2`,
      ],
    );

    const ghostHost = rows.find((r) => r.key === "host_section:hMissing");
    assert.ok(ghostHost?.kind === "host_section");
    assert.equal(ghostHost.label, "hMissing");
    assert.equal(ghostHost.online, false);

    const projRow = rows.find((r) => r.key === `project:${pB1.key}`);
    assert.ok(projRow?.kind === "project");
    assert.equal(projRow.hostScoped, true);
    assert.deepEqual(projRow.collapseKeys, [`host/${pB1.key}`]);

    const reordered = buildRows(
      makeInput({
        hosts: [h1, h2],
        projects: [pA1, pA2, pB1, pGhost],
        projectKeys: { [pA1.key]: "remote:alpha", [pA2.key]: "remote:alpha" },
        workspaces: [wA1, wB1, wGhost, wNoProjH1],
        threads: [tA1, tB1, tGhost, tNoProjH1],
        layout: makeLayout({
          groupBy: "host",
          sort: "manual",
          hostOrder: ["hMissing", "h2", "h1"],
        }),
      }),
    );
    const hostSections = reordered.filter((r) => r.kind === "host_section");
    assert.deepEqual(
      hostSections.map((r) => r.hostId),
      ["hMissing", "h2", "h1"],
    );
    assert.deepEqual(hostSections[0].order, {
      list: "hosts",
      scope: "hosts",
      key: "hMissing",
    });
  });

  it("keeps separate collapse state per mode including subagent workspace groups", () => {
    const p = makeProject("app", "h1", { name: "Alpha" });
    const wMain = makeWorkspace("main", p.key, "h1");
    const wSub = makeWorkspace("subws", p.key, "h1", { kind: "worktree" });
    const parent = makeThread("parent", wMain.key, "h1");
    const s1 = makeThread("s1", wSub.key, "h1", { parentKey: parent.key, status: "running", createdAt: 2 });
    const s2 = makeThread("s2", wSub.key, "h1", { parentKey: parent.key, status: "running", createdAt: 1 });
    const subWsKey = `workspace:${wSub.key}@${parent.key}`;

    const layout = makeLayout({
      groupBy: "project",
      collapsed: [`status/${subWsKey}`, `host/${p.key}`],
    });

    const projectRows = buildRows(
      makeInput({ projects: [p], workspaces: [wMain, wSub], threads: [parent, s1, s2], layout }),
    );
    assert.equal(projectRows.some((r) => r.key === s1.key), true);

    const statusRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wMain, wSub],
        threads: [parent, s1, s2],
        layout: { ...layout, groupBy: "status" },
      }),
    );
    assert.equal(statusRows.some((r) => r.key === subWsKey), true);
    assert.equal(statusRows.some((r) => r.key === s1.key), false);

    const hostRows = buildRows(
      makeInput({
        projects: [p],
        workspaces: [wMain, wSub],
        threads: [parent, s1, s2],
        layout: { ...layout, groupBy: "host" },
      }),
    );
    const hostProj = hostRows.find((r) => r.kind === "project");
    assert.ok(hostProj?.kind === "project");
    assert.equal(hostProj.collapsed, true);
  });

  it("orders workspaces and threads by manual order, keeps unsaved newest first, preserves place when gaining a thread, and ignores unreadFirst", () => {
    const p = makeProject("app", "h1", { name: "Alpha" });
    const w1 = makeWorkspace("w1", p.key, "h1");
    const w2 = makeWorkspace("w2", p.key, "h1");
    const w3 = makeWorkspace("w3", p.key, "h1");
    const t1 = makeThread("t1", w1.key, "h1", { createdAt: 100 });
    const t2 = makeThread("t2", w2.key, "h1", { createdAt: 200 });
    const t3 = makeThread("t3", w3.key, "h1", {
      createdAt: 300,
      requiresAttention: true,
      attentionReason: "finished",
    });

    const single = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w1, w2, w3],
        threads: [t1, t2, t3],
        layout: makeLayout({
          sort: "manual",
          unreadFirst: true,
          workspaceOrder: [w2.key, w1.key],
        }),
      }),
    );
    // Unsaved w3 comes first (newest createdAt), then saved w2, then saved w1. unreadFirst ignored.
    assert.deepEqual(
      single.filter((r) => r.kind === "thread").map((r) => r.key),
      [t3.key, t2.key, t1.key],
    );
    const t2Row = single.find((r) => r.key === t2.key);
    assert.ok(t2Row?.kind === "thread");
    assert.deepEqual(t2Row.order, { list: "workspaces", scope: p.key, key: w2.key });

    // Workspace w1 gains a second thread: keeps its position after w2!
    const t1b = makeThread("t1b", w1.key, "h1", { createdAt: 500 });
    const subOld = makeThread("sub-old", w1.key, "h1", {
      parentKey: t1.key,
      status: "running",
      createdAt: 10,
      lastActivityAt: 10,
    });
    const subNew = makeThread("sub-new", w1.key, "h1", {
      parentKey: t1.key,
      status: "running",
      createdAt: 20,
      lastActivityAt: 20,
    });
    const gained = buildRows(
      makeInput({
        projects: [p],
        workspaces: [w1, w2, w3],
        threads: [t1, t1b, t2, t3, subOld, subNew],
        layout: makeLayout({
          sort: "manual",
          workspaceOrder: [w2.key, w1.key],
          threadOrder: [t1.key, t1b.key],
        }),
      }),
    );
    assert.deepEqual(
      gained.filter((r) => r.depth === 1).map((r) => r.key),
      [t3.key, t2.key, `workspace:${w1.key}`],
    );
    // Threads inside w1 fold respect threadOrder; subagents fall back to Updated (running newest createdAt first) and have order: null.
    const w1FoldThreads = gained.filter((r) => r.depth === 2).map((r) => r.key);
    assert.deepEqual(w1FoldThreads, [t1.key, t1b.key]);
    const subRows = gained.filter(
      (r): r is Extract<typeof r, { kind: "thread" }> => r.kind === "thread" && r.isSubagent,
    );
    assert.deepEqual(subRows.map((r) => r.key), [subNew.key, subOld.key]);
    assert.equal(subRows[0].order, null);
  });
});
