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
import { buildRows } from "./rows.js";
import { filterRowsForSearch } from "./search.js";

describe("filterRowsForSearch", () => {
  it("returns buildRows unchanged when query is empty or whitespace", () => {
    const p = makeProject("alpha", "h1", { name: "Alpha" });
    const w = makeWorkspace("w1", p.key, "h1");
    const t = makeThread("t1", w.key, "h1", { title: "Fix bug" });
    const input = makeInput({
      projects: [p],
      workspaces: [w],
      threads: [t],
      layout: makeLayout({ collapsed: [p.key] }),
    });
    assert.deepEqual(filterRowsForSearch(input, "   "), buildRows(input));
  });

  it("expands collapsed headings, keeps ancestor context, and drops folds and non-matching headings", () => {
    const h1 = makeHost("h1", { label: "MacBook" });
    const pAlpha = makeProject("alpha", "h1", { name: "Alpha" });
    const pBeta = makeProject("beta", "h1", { name: "Beta" });
    const wMatch = makeWorkspace("wMatch", pAlpha.key, "h1", { branch: "feat/search" });
    const wOther = makeWorkspace("wOther", pBeta.key, "h1", { branch: "main" });
    const parent = makeThread("parent", wMatch.key, "h1", { title: "Parent thread" });
    const subMatch = makeThread("subMatch", wMatch.key, "h1", {
      parentKey: parent.key,
      title: "Needle subagent",
      status: "running",
    });
    const hiddenSubs = Array.from({ length: 6 }, (_, i) =>
      makeThread(`sub${i}`, wMatch.key, "h1", {
        parentKey: parent.key,
        title: `Worker ${i}`,
        status: "running",
      }),
    );
    const otherThread = makeThread("other", wOther.key, "h1", { title: "Unrelated" });

    const input = makeInput({
      hosts: [h1],
      projects: [pAlpha, pBeta],
      workspaces: [wMatch, wOther],
      threads: [parent, subMatch, otherThread, ...hiddenSubs],
      layout: makeLayout({
        groups: [{ id: "g1", name: "Work", projects: [pAlpha.key] }],
        collapsed: ["group:g1", pAlpha.key],
        foldedThreads: [parent.key],
      }),
    });

    const found = filterRowsForSearch(input, "NEEDLE");
    assert.deepEqual(
      found.map((row) => row.key),
      ["group:g1", `project:${pAlpha.key}`, parent.key, subMatch.key],
    );
    assert.equal(found.some((row) => row.kind === "fold"), false);

    assert.deepEqual(filterRowsForSearch(input, "no-such-match"), []);
  });

  it("matches branch, project name, host label, and group name", () => {
    const h1 = makeHost("h1", { label: "MacBook" });
    const h2 = makeHost("h2", { label: "HomeLab" });
    const p1 = makeProject("p1", "h1", { name: "Salaat" });
    const p2 = makeProject("p1", "h2", { name: "Salaat" });
    const w1 = makeWorkspace("w1", p1.key, "h1", { branch: "fix/prayer-times" });
    const w2 = makeWorkspace("w2", p2.key, "h2", { title: "Deploy check" });
    const t1 = makeThread("t1", w1.key, "h1", { title: "Check cron" });
    const t2 = makeThread("t2", w2.key, "h2", { title: "Underlying thread title" });

    const input = makeInput({
      hosts: [h1, h2],
      projects: [p1, p2],
      projectKeys: { [p1.key]: "shared:salaat", [p2.key]: "shared:salaat" },
      workspaces: [w1, w2],
      threads: [t1, t2],
      layout: makeLayout({
        groups: [{ id: "g1", name: "Personal", projects: [p1.key] }],
      }),
    });

    assert.deepEqual(
      filterRowsForSearch(input, "prayer-times").map((r) => r.key),
      ["group:g1", `project:${p1.key}|${p2.key}`, `host:${p1.key}`, t1.key],
    );
    assert.deepEqual(
      filterRowsForSearch(input, "homelab").map((r) => r.key),
      ["group:g1", `project:${p1.key}|${p2.key}`, `host:${p2.key}`, t2.key],
    );
    assert.deepEqual(
      filterRowsForSearch(input, "personal").map((r) => r.key),
      [
        "group:g1",
        `project:${p1.key}|${p2.key}`,
        `host:${p1.key}`,
        t1.key,
        `host:${p2.key}`,
        t2.key,
      ],
    );
    assert.deepEqual(
      filterRowsForSearch(input, "underlying thread").map((r) => r.key),
      ["group:g1", `project:${p1.key}|${p2.key}`, `host:${p2.key}`, t2.key],
    );
    assert.ok(filterRowsForSearch(input, "salaat").some((r) => r.key === t1.key));
  });

  it("keeps cross-project subagents when searching by the parent's project name", () => {
    const h1 = makeHost("h1", { label: "MacBook" });
    const pParent = makeProject("parent-proj", "h1", { name: "Alpha" });
    const pChild = makeProject("child-proj", "h1", { name: "Beta" });
    const wParent = makeWorkspace("wp", pParent.key, "h1");
    const wChild = makeWorkspace("wc", pChild.key, "h1");
    const parent = makeThread("parent", wParent.key, "h1", { title: "Lead task" });
    const child = makeThread("child", wChild.key, "h1", {
      parentKey: parent.key,
      title: "Helper task",
    });

    const input = makeInput({
      hosts: [h1],
      projects: [pParent, pChild],
      workspaces: [wParent, wChild],
      threads: [parent, child],
    });

    assert.deepEqual(
      filterRowsForSearch(input, "alpha").map((r) => r.key),
      [`project:${pParent.key}`, parent.key, child.key],
    );
  });

  it("excludes hidden_section and hidden_project rows even when the hidden section is open", () => {
    const h1 = makeHost("h1", { label: "MacBook" });
    const pVisible = makeProject("vis", "h1", { name: "Visible" });
    const pHidden = makeProject("hid", "h1", { name: "Hidden Secret" });
    const wVis = makeWorkspace("wv", pVisible.key, "h1");
    const tVis = makeThread("tv", wVis.key, "h1", { title: "Secret note" });

    const input = makeInput({
      hosts: [h1],
      projects: [pVisible, pHidden],
      workspaces: [wVis],
      threads: [tVis],
      layout: makeLayout({ hiddenProjects: [pHidden.key] }),
      hiddenSectionOpen: true,
    });

    const found = filterRowsForSearch(input, "secret");
    assert.equal(found.some((r) => r.kind === "hidden_section" || r.kind === "hidden_project"), false);
    assert.deepEqual(
      found.map((r) => r.key),
      [`project:${pVisible.key}`, tVis.key],
    );
    assert.deepEqual(filterRowsForSearch(input, "hidden"), []);
  });

  it("excludes empty_fold and searches folded empty workspaces directly", () => {
    const p = makeProject("app", "h1", { name: "App" });
    const wActive = makeWorkspace("wa", p.key, "h1");
    const wEmpty1 = makeWorkspace("we1", p.key, "h1", { name: "quran-lab", branch: "feat/warsh" });
    const wEmpty2 = makeWorkspace("we2", p.key, "h1", { name: "other-empty" });
    const t = makeThread("t1", wActive.key, "h1", { title: "Main work" });

    const input = makeInput({
      projects: [p],
      workspaces: [wActive, wEmpty1, wEmpty2],
      threads: [t],
    });

    const found = filterRowsForSearch(input, "warsh");
    assert.deepEqual(
      found.map((r) => r.key),
      [`project:${p.key}`, `workspace:${wEmpty1.key}`],
    );
    assert.equal(found.some((r) => r.kind === "empty_fold"), false);
    assert.deepEqual(filterRowsForSearch(input, "empty workspace"), []);
  });

  it("searches Status idle threads past limit, drops Recent divider, and keeps all rows under a matched host_section", () => {
    const h1 = makeHost("h1", { label: "MacBook" });
    const h2 = makeHost("h2", { label: "HomeLab" });
    const p1 = makeProject("p1", "h1", { name: "Alpha" });
    const p2 = makeProject("p2", "h2", { name: "Beta" });
    const w1 = makeWorkspace("w1", p1.key, "h1");
    const w2 = makeWorkspace("w2", p2.key, "h2");
    const idleThreads = Array.from({ length: 12 }, (_, i) =>
      makeThread(`idle-${i}`, w1.key, "h1", {
        title: i === 11 ? "HiddenNeedle" : `Task ${i}`,
        lastActivityAt: 1000 - i,
      }),
    );
    const t2 = makeThread("t2", w2.key, "h2", { title: "Other" });

    // Status mode: finds idle thread past limit of 10, status_section itself never matches.
    const statusFound = filterRowsForSearch(
      makeInput({
        hosts: [h1, h2],
        projects: [p1, p2],
        workspaces: [w1, w2],
        threads: [...idleThreads, t2],
        layout: makeLayout({ groupBy: "status" }),
      }),
      "hiddenneedle",
    );
    assert.deepEqual(
      statusFound.map((r) => r.key),
      ["status:idle", idleThreads[11].key],
    );
    assert.deepEqual(
      filterRowsForSearch(
        makeInput({
          hosts: [h1],
          projects: [p1],
          workspaces: [w1],
          threads: idleThreads,
          layout: makeLayout({ groupBy: "status" }),
        }),
        "idle",
      ),
      [],
    );

    // Recent mode: divider is dropped while searching.
    const recentFound = filterRowsForSearch(
      makeInput({
        hosts: [h1, h2],
        projects: [p1, p2],
        workspaces: [w1, w2],
        threads: [idleThreads[0], t2],
        layout: makeLayout({ groupBy: "recent", pins: [idleThreads[0].key] }),
      }),
      "alpha",
    );
    assert.equal(recentFound.some((r) => r.kind === "divider"), false);

    // Host mode: matching host_section keeps everything under it.
    const hostFound = filterRowsForSearch(
      makeInput({
        hosts: [h1, h2],
        projects: [p1, p2],
        workspaces: [w1, w2],
        threads: [idleThreads[0], t2],
        layout: makeLayout({ groupBy: "host", collapsed: ["host/host_section:h2"] }),
      }),
      "homelab",
    );
    assert.deepEqual(
      hostFound.map((r) => r.key),
      ["host_section:h2", `project:${p2.key}`, t2.key],
    );
  });
});
