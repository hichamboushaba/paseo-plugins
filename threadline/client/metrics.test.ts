import type { PluginTheme } from "@getpaseo/plugin";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildItemLayouts,
  DIVIDER_HEIGHT_COMPACT,
  DIVIDER_HEIGHT_DESKTOP,
  emptyFoldHeight,
  FOOTER_HEIGHT,
  getFontSizes,
  groupHeadingHeight,
  guideLineLeft,
  HEADING_HEIGHT_COMPACT,
  HEADING_HEIGHT_DESKTOP,
  hostHeadingHeight,
  LIST_PADDING_TOP,
  PR_LINE_HEIGHT_COMPACT,
  PR_LINE_HEIGHT_DESKTOP,
  prLineHeight,
  PROJECT_TOP_GAP,
  projectHeadingHeight,
  ROW_HEIGHT_COMPACT,
  ROW_HEIGHT_DESKTOP,
  ROW_PADDING_RIGHT,
  rowBranch,
  rowHeight,
  rowPaddingLeft,
  SECTION_TOP_GAP,
  sectionTopGap,
} from "./metrics.js";
import { makeProject, makeThread, makeWorkspace } from "./model/fixtures.js";
import type { PullRequest, Row } from "./model/types.js";

const SAMPLE_PR: PullRequest = {
  number: 42,
  url: "https://github.com/acme/repo/pull/42",
  state: "open",
  checks: "passed",
  failedChecks: 0,
  reviewDecision: null,
  hasConflicts: false,
};

const BASE_THEME: PluginTheme = {
  colors: {
    surface0: "#111111",
    surface1: "#1a1a1a",
    surface2: "#242424",
    border: "#333333",
    foreground: "#eeeeee",
    foregroundMuted: "#999999",
    accent: "#4f8cff",
    accentForeground: "#ffffff",
    statusSuccess: "#2ea043",
    statusWarning: "#d29922",
    statusDanger: "#f85149",
  },
};

function sampleRows(): Row[] {
  const project = makeProject("p1", "h1", { name: "Alpha" });
  const ws = makeWorkspace("w1", project.key, "h1", { kind: "worktree" });
  const t1 = makeThread("t1", ws.key, "h1", { title: "First" });
  const t2 = makeThread("t2", ws.key, "h1", { title: "Second" });
  return [
    {
      key: "pinned",
      kind: "pinned",
      depth: 0,
      entry: null,
      group: null,
      collapsed: false,
      collapseKeys: ["pinned"],
      state: "none",
      selected: false,
      count: 1,
    },
    {
      key: "group:g1",
      kind: "group",
      groupId: "g1",
      name: "Work",
      color: null,
      icon: null,
      count: 2,
      depth: 0,
      entry: null,
      group: "g1",
      collapsed: false,
      collapseKeys: ["group:g1"],
      state: "none",
      selected: false,
    },
    {
      key: project.key,
      kind: "project",
      name: "Alpha",
      projectKind: "git",
      placements: [project],
      defaultRef: project.ref,
      iconRef: project.ref,
      count: 2,
      offline: false,
      hostScoped: false,
      depth: 1,
      entry: project.key,
      group: "g1",
      collapsed: false,
      collapseKeys: [project.key],
      state: "none",
      selected: false,
    },
    {
      key: `host:${project.key}`,
      kind: "host",
      placement: project,
      hostId: "h1",
      label: "MacBook",
      online: true,
      depth: 2,
      entry: project.key,
      group: "g1",
      collapsed: false,
      collapseKeys: [`host:${project.key}`],
      state: "none",
      selected: false,
    },
    {
      key: `workspace:${ws.key}`,
      kind: "workspace",
      workspace: ws,
      name: "feat/sidebar",
      empty: false,
      pullRequest: SAMPLE_PR,
      depth: 2,
      entry: project.key,
      group: "g1",
      collapsed: false,
      collapseKeys: [`workspace:${ws.key}`],
      state: "none",
      selected: false,
      order: null,
    },
    {
      key: t1.key,
      kind: "thread",
      thread: t1,
      workspace: ws,
      projectName: "Alpha",
      projectLabel: null,
      title: "First",
      renameTarget: "thread",
      provider: "claude",
      state: "none",
      pinned: false,
      isSubagent: false,
      dimmed: false,
      selected: false,
      selectedInside: false,
      pullRequest: null,
      ownsWorkspaceLine: false,
      subagents: null,
      order: null,
      depth: 3,
      entry: project.key,
      group: "g1",
    },
    {
      key: t2.key,
      kind: "thread",
      thread: t2,
      workspace: ws,
      projectName: "Alpha",
      projectLabel: null,
      title: "Second",
      renameTarget: "thread",
      provider: "claude",
      state: "unread",
      pinned: false,
      isSubagent: true,
      dimmed: false,
      selected: false,
      selectedInside: false,
      pullRequest: SAMPLE_PR,
      ownsWorkspaceLine: true,
      subagents: null,
      order: null,
      depth: 4,
      entry: project.key,
      group: "g1",
    },
    {
      key: `fold:${t1.key}`,
      kind: "fold",
      parentKey: t1.key,
      expanded: false,
      hiddenCount: 3,
      runningCount: 1,
      label: "3 more, 1 running",
      state: "running",
      selected: false,
      depth: 4,
      entry: project.key,
      group: "g1",
    },
    {
      key: `empty:${project.key}`,
      kind: "empty_fold",
      depth: 2,
      entry: project.key,
      group: "g1",
      scopeKey: project.key,
      count: 4,
      expanded: false,
    },
  ];
}

describe("metrics", () => {
  it("keeps right padding at least 10px and footer height at 56px", () => {
    assert.ok(ROW_PADDING_RIGHT >= 10);
    assert.equal(FOOTER_HEIGHT, 56);
  });

  it("computes exact desktop row heights with and without PR lines", () => {
    const rows = sampleRows();
    assert.deepEqual(
      rows.map((row) => rowHeight(row, false)),
      [
        HEADING_HEIGHT_DESKTOP,
        groupHeadingHeight(false, "default"),
        projectHeadingHeight(false, "default"),
        hostHeadingHeight(false, "default"),
        ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
        ROW_HEIGHT_DESKTOP,
        ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
        ROW_HEIGHT_DESKTOP,
        emptyFoldHeight(false, "default"),
      ],
    );
    assert.equal(groupHeadingHeight(false, "default"), 24);
    assert.equal(projectHeadingHeight(false, "default"), 30);
    assert.equal(hostHeadingHeight(false, "default"), 22);
    assert.equal(emptyFoldHeight(false, "default"), 26);
    assert.equal(ROW_HEIGHT_DESKTOP, 28);
    assert.equal(ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP, 44);
  });

  it("computes exact compact row heights with and without PR lines", () => {
    const rows = sampleRows();
    assert.deepEqual(
      rows.map((row) => rowHeight(row, true)),
      [
        HEADING_HEIGHT_COMPACT,
        groupHeadingHeight(true, "default"),
        projectHeadingHeight(true, "default"),
        hostHeadingHeight(true, "default"),
        ROW_HEIGHT_COMPACT + PR_LINE_HEIGHT_COMPACT,
        ROW_HEIGHT_COMPACT,
        ROW_HEIGHT_COMPACT + PR_LINE_HEIGHT_COMPACT,
        ROW_HEIGHT_COMPACT,
        emptyFoldHeight(true, "default"),
      ],
    );
    assert.equal(groupHeadingHeight(true, "default"), 32);
    assert.equal(projectHeadingHeight(true, "default"), 40);
    assert.equal(hostHeadingHeight(true, "default"), 28);
    assert.equal(emptyFoldHeight(true, "default"), 36);
    assert.equal(ROW_HEIGHT_COMPACT, 40);
    assert.equal(ROW_HEIGHT_COMPACT + PR_LINE_HEIGHT_COMPACT, 58);
  });

  it("builds cumulative O(1) item layouts matching row heights and section top gaps", () => {
    assert.equal(LIST_PADDING_TOP, 4);
    assert.equal(SECTION_TOP_GAP, 12);
    const rows = sampleRows();
    // rows[1] is a depth-0 group at index 1, so it gets SECTION_TOP_GAP (12px).
    assert.equal(sectionTopGap(rows[0], 0), 0);
    assert.equal(sectionTopGap(rows[1], 1, rows[0]), 12);
    assert.equal(sectionTopGap(rows[2], 2, rows[1]), 0);
    const projectRow = rows[2];
    assert.equal(projectRow.kind, "project");
    if (projectRow.kind === "project") {
      assert.equal(sectionTopGap({ ...projectRow, depth: 0 }, 0), 0);
      assert.equal(sectionTopGap({ ...projectRow, depth: 0 }, 3, projectRow), 12);
    }
    assert.equal(PROJECT_TOP_GAP, 8);
    assert.equal(sectionTopGap(rows[2], 3, rows[2]), PROJECT_TOP_GAP);
    assert.equal(sectionTopGap(rows[2], 3, rows[5]), PROJECT_TOP_GAP);

    const desktop = buildItemLayouts(rows, false);
    assert.deepEqual(desktop.lengths, [28, 36, 30, 22, 44, 28, 44, 28, 26]);
    assert.deepEqual(desktop.offsets, [4, 32, 68, 98, 120, 164, 192, 236, 264]);

    const compact = buildItemLayouts(rows, true);
    assert.deepEqual(compact.lengths, [38, 44, 40, 28, 58, 40, 58, 40, 36]);
    assert.deepEqual(compact.offsets, [4, 42, 86, 126, 154, 212, 252, 310, 350]);

    const siblingRows: Row[] = [rows[1], rows[2], { ...rows[2], key: "p2" } as Row];
    const siblingLayouts = buildItemLayouts(siblingRows, false);
    assert.deepEqual(siblingLayouts.lengths, [24, 30, 30 + PROJECT_TOP_GAP]);
    assert.deepEqual(siblingLayouts.offsets, [4, 28, 58]);
  });

  it("expands pull request line height for large interface fonts", () => {
    const hugeTheme = {
      ...BASE_THEME,
      fontSize: { base: 21 },
    } as PluginTheme;
    const sizes = getFontSizes(hugeTheme);
    assert.equal(sizes.xs, 17);
    assert.equal(prLineHeight(false, sizes), 22);
    assert.equal(prLineHeight(true, sizes), 23);

    const rows = sampleRows();
    const desktop = buildItemLayouts(rows, false, sizes);
    assert.equal(desktop.lengths[4], ROW_HEIGHT_DESKTOP + 22);
    assert.equal(desktop.lengths[6], ROW_HEIGHT_DESKTOP + 22);
    assert.equal(desktop.offsets[0], LIST_PADDING_TOP);
    assert.equal(desktop.offsets[5], desktop.offsets[4] + ROW_HEIGHT_DESKTOP + 22);
  });

  it("returns empty arrays for empty row lists", () => {
    assert.deepEqual(buildItemLayouts([], false), { offsets: [], lengths: [] });
  });

  it("aligns indentation guide lines under parent chevrons", () => {
    assert.ok(guideLineLeft(0) > rowPaddingLeft(0));
    assert.ok(guideLineLeft(0) < rowPaddingLeft(1));
    assert.equal(guideLineLeft(1) - guideLineLeft(0), rowPaddingLeft(1) - rowPaddingLeft(0));
    assert.equal(guideLineLeft(0, 18), rowPaddingLeft(0) + 9);
    assert.equal(guideLineLeft(0, 22), rowPaddingLeft(0) + 11);
  });

  it("falls back to default font sizes on Paseo 0.20.1 themes without fontSize", () => {
    assert.deepEqual(getFontSizes(BASE_THEME), { xs: 11, sm: 12, md: 13, base: 14 });
  });

  it("scales font sizes safely when runtime theme.fontSize is provided", () => {
    const largeTheme = {
      ...BASE_THEME,
      fontSize: { sm: 14, base: 16 },
    } as PluginTheme;
    const sizes = getFontSizes(largeTheme);
    assert.equal(sizes.sm, 14);
    assert.equal(sizes.base, 16);
    assert.ok(sizes.md > 13);
    assert.ok(sizes.xs > 11);
  });

  it("ignores invalid runtime fontSize values", () => {
    const badTheme = {
      ...BASE_THEME,
      fontSize: { sm: -1, base: Number.NaN },
    } as PluginTheme;
    assert.deepEqual(getFontSizes(badTheme), { xs: 11, sm: 12, md: 13, base: 14 });
  });

  it("supports compact, default, and roomy densities on desktop and compact screens", () => {
    const rows = sampleRows();
    assert.deepEqual(
      rows.map((row) => rowHeight(row, false, undefined, "compact")),
      [24, 22, 26, 20, 24 + 16, 24, 24 + 16, 24, 22],
    );
    assert.deepEqual(
      rows.map((row) => rowHeight(row, false, undefined, "roomy")),
      [30, 28, 34, 26, 34 + 16, 34, 34 + 16, 34, 30],
    );
    assert.deepEqual(
      rows.map((row) => rowHeight(row, true, undefined, "compact")),
      [32, 28, 34, 26, 34 + 18, 34, 34 + 18, 34, 30],
    );
    assert.deepEqual(
      rows.map((row) => rowHeight(row, true, undefined, "roomy")),
      [40, 36, 44, 32, 46 + 18, 46, 46 + 18, 46, 40],
    );
  });

  it("accounts for secondary line when showBranches is enabled alone, combined, and across densities", () => {
    const project = makeProject("p1", "h1", { name: "Alpha" });
    const wsWorktreeMain = makeWorkspace("w1", project.key, "h1", {
      kind: "worktree",
      branch: "main",
      name: "Worktree",
    });
    const wsLocalMain = makeWorkspace("w2", project.key, "h1", {
      kind: "local_checkout",
      branch: "main",
      name: "Local",
    });
    const wsFeature = makeWorkspace("w3", project.key, "h1", {
      kind: "local_checkout",
      branch: "feat/branches",
      name: "Feature",
    });
    const t = makeThread("t1", wsFeature.key, "h1", { title: "Implement UI" });

    const wsWorktreeRow: Row = {
      key: `workspace:${wsWorktreeMain.key}`,
      kind: "workspace",
      workspace: wsWorktreeMain,
      name: "Worktree",
      empty: false,
      pullRequest: null,
      depth: 1,
      entry: project.key,
      group: null,
      collapsed: false,
      collapseKeys: [`workspace:${wsWorktreeMain.key}`],
      state: "none",
      selected: false,
      order: null,
    };
    const wsLocalRow: Row = {
      ...wsWorktreeRow,
      key: `workspace:${wsLocalMain.key}`,
      workspace: wsLocalMain,
      name: "Local",
    };
    const owningThreadRow: Row = {
      key: t.key,
      kind: "thread",
      thread: t,
      workspace: wsFeature,
      projectName: "Alpha",
      projectLabel: null,
      title: "Implement UI",
      renameTarget: "thread",
      provider: "claude",
      state: "none",
      pinned: false,
      isSubagent: false,
      dimmed: false,
      selected: false,
      selectedInside: false,
      pullRequest: null,
      ownsWorkspaceLine: true,
      subagents: null,
      order: null,
      depth: 1,
      entry: project.key,
      group: null,
    };
    const nonOwningThreadRow: Row = { ...owningThreadRow, ownsWorkspaceLine: false };
    const pinnedThreadRow: Row = { ...nonOwningThreadRow, pinned: true };

    // Disabled by default when option is omitted or false.
    assert.equal(rowBranch(wsWorktreeRow), null);
    assert.equal(rowBranch(owningThreadRow, { showBranches: false }), null);
    assert.equal(rowHeight(wsWorktreeRow, false), ROW_HEIGHT_DESKTOP);
    assert.equal(rowHeight(owningThreadRow, false, undefined, "default", { showBranches: false }), ROW_HEIGHT_DESKTOP);

    // Enabled: every row that stands for its workspace shows the branch, default branch included.
    assert.equal(rowBranch(wsWorktreeRow, { showBranches: true }), "main");
    assert.equal(rowBranch(wsLocalRow, { showBranches: true }), "main");
    assert.equal(rowBranch(owningThreadRow, { showBranches: true }), "feat/branches");
    assert.equal(rowBranch(nonOwningThreadRow, { showBranches: true }), null);
    assert.equal(rowBranch(pinnedThreadRow, { showBranches: true }), "feat/branches");

    // Heights across densities.
    assert.equal(
      rowHeight(wsWorktreeRow, false, undefined, "compact", { showBranches: true }),
      24 + 16,
    );
    assert.equal(
      rowHeight(wsWorktreeRow, false, undefined, "default", { showBranches: true }),
      28 + 16,
    );
    assert.equal(
      rowHeight(wsWorktreeRow, false, undefined, "roomy", { showBranches: true }),
      34 + 16,
    );
    assert.equal(
      rowHeight(wsWorktreeRow, true, undefined, "default", { showBranches: true }),
      40 + 18,
    );
    assert.equal(
      rowHeight(wsLocalRow, false, undefined, "default", { showBranches: true }),
      28 + 16,
    );

    // Combined with PR, diff stats, and pinned still only adds one secondary line height.
    const diffStats = { [wsFeature.key]: { additions: 10, deletions: 4 } };
    const fullRow: Row = { ...owningThreadRow, pinned: true, pullRequest: SAMPLE_PR };
    assert.equal(
      rowHeight(fullRow, false, undefined, "default", {
        showBranches: true,
        showDiffStats: true,
        diffStats,
      }),
      ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
    );
  });

  it("accounts for secondary line on pinned thread with projectName and when diff stats are enabled", () => {
    const rows = sampleRows();
    const baseThread = rows[5];
    assert.equal(baseThread.kind, "thread");
    if (baseThread.kind !== "thread") return;

    const pinnedThread: Row = { ...baseThread, pinned: true, projectLabel: "App" };
    assert.equal(rowHeight(pinnedThread, false), ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP);

    const statusThread: Row = { ...baseThread, projectLabel: "App" };
    assert.equal(rowHeight(statusThread, false), ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP);

    const diffStats = { [baseThread.workspace.key]: { additions: 5, deletions: 2 } };
    assert.equal(
      rowHeight(baseThread, false, undefined, "default", { showDiffStats: true, diffStats }),
      ROW_HEIGHT_DESKTOP,
    );
    const owningThread: Row = { ...baseThread, ownsWorkspaceLine: true };
    assert.equal(
      rowHeight(owningThread, false, undefined, "default", { showDiffStats: false, diffStats }),
      ROW_HEIGHT_DESKTOP,
    );
    assert.equal(
      rowHeight(owningThread, false, undefined, "default", { showDiffStats: true, diffStats }),
      ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
    );
    const layouts = buildItemLayouts(
      rows.map((row, index) => (index === 5 ? owningThread : row)),
      false,
      undefined,
      "default",
      { showDiffStats: true, diffStats },
    );
    assert.equal(layouts.lengths[5], ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP);
  });

  it("drops secondary line height when showPullRequests is false and no other secondary item exists", () => {
    const rows = sampleRows();
    const wsRow = rows[4];
    const prThreadRow = rows[6];
    assert.equal(wsRow.kind, "workspace");
    assert.equal(prThreadRow.kind, "thread");
    if (wsRow.kind !== "workspace" || prThreadRow.kind !== "thread") return;

    assert.equal(rowHeight(wsRow, false), ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP);
    assert.equal(
      rowHeight(wsRow, false, undefined, "default", { showPullRequests: true }),
      ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
    );
    assert.equal(
      rowHeight(wsRow, false, undefined, "default", { showPullRequests: false }),
      ROW_HEIGHT_DESKTOP,
    );
    assert.equal(
      rowHeight(wsRow, true, undefined, "default", { showPullRequests: false }),
      ROW_HEIGHT_COMPACT,
    );
    assert.equal(
      rowHeight(prThreadRow, false, undefined, "default", { showPullRequests: false }),
      ROW_HEIGHT_DESKTOP,
    );

    const desktopLayouts = buildItemLayouts(rows, false, undefined, "default", {
      showPullRequests: false,
    });
    assert.equal(desktopLayouts.lengths[4], ROW_HEIGHT_DESKTOP);
    assert.equal(desktopLayouts.lengths[6], ROW_HEIGHT_DESKTOP);

    // Other secondary items still keep the 2-line height when PRs are hidden.
    const pinnedPrThread: Row = { ...prThreadRow, pinned: true, projectLabel: "App" };
    assert.equal(
      rowHeight(pinnedPrThread, false, undefined, "default", { showPullRequests: false }),
      ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
    );
    const diffStats = { [prThreadRow.workspace.key]: { additions: 3, deletions: 1 } };
    assert.equal(
      rowHeight(prThreadRow, false, undefined, "default", {
        showPullRequests: false,
        showDiffStats: true,
        diffStats,
      }),
      ROW_HEIGHT_DESKTOP + PR_LINE_HEIGHT_DESKTOP,
    );
  });

  it("uses heading height and section gap for hidden_section and base row height for hidden_project", () => {
    const project = makeProject("hid", "h1", { name: "Hidden App" });
    const hiddenSection: Row = {
      kind: "hidden_section",
      key: "hidden",
      depth: 0,
      entry: null,
      group: null,
      collapsed: false,
      count: 1,
    };
    const hiddenProject: Row = {
      kind: "hidden_project",
      key: `hidden:${project.key}`,
      depth: 1,
      entry: null,
      group: null,
      name: "Hidden App",
      iconRef: project.ref,
      defaultRef: project.ref,
      hiddenKeys: [project.key],
    };
    const rows = [hiddenSection, hiddenProject];

    assert.equal(sectionTopGap(hiddenSection, 0), 0);
    assert.equal(sectionTopGap(hiddenSection, 1, hiddenProject), SECTION_TOP_GAP);
    assert.equal(sectionTopGap(hiddenProject, 1, hiddenSection), 0);

    assert.equal(rowHeight(hiddenSection, false, undefined, "compact"), 24);
    assert.equal(rowHeight(hiddenSection, false, undefined, "default"), HEADING_HEIGHT_DESKTOP);
    assert.equal(rowHeight(hiddenSection, false, undefined, "roomy"), 30);
    assert.equal(rowHeight(hiddenSection, true, undefined, "compact"), 32);
    assert.equal(rowHeight(hiddenSection, true, undefined, "default"), HEADING_HEIGHT_COMPACT);
    assert.equal(rowHeight(hiddenSection, true, undefined, "roomy"), 40);

    assert.equal(rowHeight(hiddenProject, false, undefined, "compact"), 24);
    assert.equal(rowHeight(hiddenProject, false, undefined, "default"), ROW_HEIGHT_DESKTOP);
    assert.equal(rowHeight(hiddenProject, false, undefined, "roomy"), 34);
    assert.equal(rowHeight(hiddenProject, true, undefined, "compact"), 34);
    assert.equal(rowHeight(hiddenProject, true, undefined, "default"), ROW_HEIGHT_COMPACT);
    assert.equal(rowHeight(hiddenProject, true, undefined, "roomy"), 46);

    const priorProject = makeProject("vis", "h1", { name: "Visible" });
    const priorRow: Row = {
      kind: "project",
      key: `project:${priorProject.key}`,
      depth: 0,
      entry: priorProject.key,
      group: null,
      name: "Visible",
      projectKind: "git",
      placements: [priorProject],
      defaultRef: priorProject.ref,
      iconRef: priorProject.ref,
      count: 0,
      offline: false,
      hostScoped: false,
      collapsed: true,
      collapseKeys: [priorProject.key],
      state: "none",
      selected: false,
    };
    const layouts = buildItemLayouts([priorRow, ...rows], false);
    assert.deepEqual(layouts.lengths, [30, 28 + SECTION_TOP_GAP, 28]);
    assert.deepEqual(layouts.offsets, [4, 34, 74]);
  });

  it("gives status_section, host_section, and divider explicit heights and gaps across densities", () => {
    const project = makeProject("p1", "h1", { name: "Alpha" });
    const statusSection: Row = {
      kind: "status_section",
      key: "status:running",
      depth: 0,
      entry: null,
      group: null,
      bucket: "running",
      label: "Running",
      count: 2,
      collapsed: false,
      collapseKeys: ["status/status:running"],
      selected: false,
    };
    const hostSection: Row = {
      kind: "host_section",
      key: "host_section:h1",
      depth: 0,
      entry: null,
      group: null,
      hostId: "h1",
      label: "MacBook",
      online: true,
      count: 1,
      collapsed: false,
      collapseKeys: ["host/host_section:h1"],
      state: "none",
      selected: false,
      order: null,
    };
    const divider: Row = {
      kind: "divider",
      key: "divider:pinned",
      depth: 0,
      entry: null,
      group: null,
    };
    const hostProject: Row = {
      kind: "project",
      key: `project:${project.key}`,
      depth: 1,
      entry: project.key,
      group: null,
      name: "Alpha",
      projectKind: "git",
      placements: [project],
      defaultRef: project.ref,
      iconRef: project.ref,
      count: 1,
      offline: false,
      hostScoped: true,
      collapsed: false,
      collapseKeys: [`host/${project.key}`],
      state: "none",
      selected: false,
    };

    assert.equal(rowHeight(statusSection, false, undefined, "compact"), 24);
    assert.equal(rowHeight(statusSection, false), 28);
    assert.equal(rowHeight(statusSection, false, undefined, "roomy"), 30);
    assert.equal(rowHeight(statusSection, true), 38);

    assert.equal(rowHeight(hostSection, false, undefined, "compact"), 26);
    assert.equal(rowHeight(hostSection, false), 30);
    assert.equal(rowHeight(hostSection, false, undefined, "roomy"), 34);
    assert.equal(rowHeight(hostSection, true), 40);

    assert.equal(rowHeight(divider, false), DIVIDER_HEIGHT_DESKTOP);
    assert.equal(rowHeight(divider, true), DIVIDER_HEIGHT_COMPACT);

    assert.equal(sectionTopGap(statusSection, 0), 0);
    assert.equal(sectionTopGap(statusSection, 1, divider), SECTION_TOP_GAP);
    assert.equal(sectionTopGap(hostSection, 0), 0);
    assert.equal(sectionTopGap(hostSection, 1, statusSection), SECTION_TOP_GAP);
    assert.equal(sectionTopGap(divider, 1, statusSection), 0);
    assert.equal(sectionTopGap(hostProject, 1, hostSection), 0);
    assert.equal(sectionTopGap(hostProject, 2, hostProject), PROJECT_TOP_GAP);
  });
});
