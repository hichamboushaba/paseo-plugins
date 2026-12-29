import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeAttentionCounts, filterRowsForAttention } from "./attention-filter.js";
import {
  EMPTY_FILTER,
  filterLabel,
  getFilterOptions,
  resolveFilter,
  toggleFilterOption,
  type SidebarFilter,
} from "./filter.js";
import { makeHost, makeInput, makeLayout, makeProject, makeThread, makeWorkspace } from "./fixtures.js";
import { buildRows } from "./rows.js";
import { filterRowsForSearch } from "./search.js";
import type { BuildRowsInput, Row } from "./types.js";

const hosts = [makeHost("h1"), makeHost("h2")];

/** "app" is on both hosts, "api" on h2 only, and each host has a No project chat. */
function makeSidebar(overrides: Partial<BuildRowsInput> = {}): BuildRowsInput {
  return makeInput({
    hosts,
    projects: [makeProject("app", "h1"), makeProject("app", "h2"), makeProject("api", "h2")],
    projectKeys: { "h1:app": "app", "h2:app": "app", "h2:api": "api" },
    workspaces: [
      makeWorkspace("w-app", "h1:app", "h1"),
      makeWorkspace("w-app", "h2:app", "h2"),
      makeWorkspace("w-api", "h2:api", "h2"),
      makeWorkspace("w-chat", "", "h1"),
      makeWorkspace("w-chat", "", "h2"),
    ],
    threads: [
      makeThread("t-app", "h1:w-app", "h1"),
      makeThread("t-app", "h2:w-app", "h2"),
      makeThread("t-api", "h2:w-api", "h2"),
      makeThread("t-chat", "h1:w-chat", "h1"),
      makeThread("t-chat", "h2:w-chat", "h2"),
    ],
    ...overrides,
  });
}

function withFilter(input: BuildRowsInput, filter: Partial<SidebarFilter>): BuildRowsInput {
  const options = getFilterOptions(input, { ...EMPTY_FILTER, ...filter });
  return { ...input, filter: resolveFilter(options, input.projects, input.workspaces) };
}

function threadKeys(rows: readonly Row[]): string[] {
  return rows.flatMap((row) => (row.kind === "thread" ? [row.key] : [])).sort();
}

describe("filter options", () => {
  it("lists hosts, merged projects by name, and No project", () => {
    const options = getFilterOptions(makeSidebar(), EMPTY_FILTER);
    assert.deepEqual(options.hosts.map((o) => o.label), ["h1", "h2"]);
    assert.deepEqual(options.projects.map((o) => o.label), ["api", "app", "No project"]);
    assert.deepEqual(options.projects[1].values, ["h1:app", "h2:app"]);
  });

  it("leaves out a lone host, hidden projects, and No project when there are no chats", () => {
    const options = getFilterOptions(
      makeInput({
        projects: [makeProject("app"), makeProject("api")],
        layout: makeLayout({ hiddenProjects: ["h1:api"] }),
      }),
      EMPTY_FILTER,
    );
    assert.deepEqual(options.hosts, []);
    assert.deepEqual(options.projects.map((o) => o.label), ["app"]);
  });

  it("toggles every host copy of a project together", () => {
    const input = makeSidebar();
    const picked = toggleFilterOption(
      EMPTY_FILTER,
      "projects",
      getFilterOptions(input, EMPTY_FILTER).projects[1],
    );
    assert.deepEqual(picked.projects, ["h1:app", "h2:app"]);
    const cleared = toggleFilterOption(
      picked,
      "projects",
      getFilterOptions(input, picked).projects[1],
    );
    assert.deepEqual(cleared, EMPTY_FILTER);
  });

  it("names one pick and counts several", () => {
    const input = makeSidebar();
    const label = (filter: SidebarFilter) => filterLabel(getFilterOptions(input, filter));
    assert.equal(label({ hosts: ["h2"], projects: [] }), "h2");
    assert.equal(label({ hosts: ["h2"], projects: ["h2:api"] }), "h2 · api");
    assert.equal(label({ hosts: ["h1", "h2"], projects: ["h2:api", ""] }), "2 hosts · 2 projects");
  });

  it("ignores picks that no longer exist", () => {
    assert.equal(withFilter(makeSidebar(), { hosts: ["gone"] }).filter, null);
  });

  it("applies a project pick to host copies that connect later", () => {
    const rows = buildRows(withFilter(makeSidebar(), { projects: ["h1:app"] }));
    assert.deepEqual(threadKeys(rows), ["h1:t-app", "h2:t-app"]);
  });
});

describe("buildRows with a filter", () => {
  for (const groupBy of ["project", "status", "host", "recent"] as const) {
    it(`matches any picked host or project, and both together, by ${groupBy}`, () => {
      const input = makeSidebar({ layout: makeLayout({ groupBy }) });
      const keys = (filter: Partial<SidebarFilter>) =>
        threadKeys(buildRows(withFilter(input, filter)));
      assert.deepEqual(keys({ hosts: ["h2"] }), ["h2:t-api", "h2:t-app", "h2:t-chat"]);
      assert.deepEqual(keys({ hosts: ["h2"], projects: ["h1:app", "h2:app"] }), ["h2:t-app"]);
      assert.deepEqual(keys({ projects: ["h2:api", ""] }), ["h1:t-chat", "h2:t-api", "h2:t-chat"]);
    });
  }

  it("drops host headings for one host but keeps project actions on every host", () => {
    const rows = buildRows(withFilter(makeSidebar(), { hosts: ["h2"] }));
    assert.equal(rows.some((row) => row.kind === "host"), false);
    const project = rows.find((row) => row.kind === "project" && row.name === "app");
    assert.ok(project?.kind === "project");
    assert.equal(project.count, 1);
    assert.equal(project.defaultRef.hostId, "h2");
    assert.deepEqual(project.placements.map((p) => p.key), ["h1:app", "h2:app"]);
  });

  it("leaves out groups, pins, and hidden projects outside the filter", () => {
    const input = makeSidebar({
      hiddenSectionOpen: true,
      layout: makeLayout({
        groups: [{ id: "g", name: "Group", projects: ["h2:api"] }],
        pins: ["h1:t-chat", "h2:t-chat"],
        hiddenProjects: ["h2:api"],
      }),
    });
    const kinds = (filter: Partial<SidebarFilter>) =>
      buildRows(withFilter(input, filter)).map((row) => row.kind);
    assert.deepEqual(kinds({ hosts: ["h1"] }), ["pinned", "thread", "project", "thread"]);
    assert.ok(kinds({ hosts: ["h2"] }).includes("hidden_project"));
  });

  it("keeps the thread title when a filter leaves one of a workspace's threads", () => {
    const input = makeSidebar({
      workspaces: [
        makeWorkspace("w1", "h1:app", "h1", { title: "Workspace title" }),
        makeWorkspace("w2", "h2:app", "h2"),
      ],
      threads: [
        makeThread("parent", "h1:w1", "h1"),
        makeThread("other", "h1:w1", "h1"),
        makeThread("child", "h2:w2", "h2", { parentKey: "h1:parent" }),
      ],
    });
    const parent = buildRows(withFilter(input, { hosts: ["h2"] })).find(
      (row) => row.key === "h1:parent",
    );
    assert.ok(parent?.kind === "thread");
    assert.equal(parent.title, "parent");
  });
});

describe("a parent outside the filter", () => {
  const input = withFilter(
    makeSidebar({
      threads: [
        makeThread("parent", "h1:w-app", "h1", { status: "running" }),
        makeThread("child", "h2:w-api", "h2", { parentKey: "h1:parent" }),
        makeThread("sibling", "h1:w-app", "h1", { parentKey: "h1:parent" }),
      ],
    }),
    { hosts: ["h2"] },
  );

  it("is dimmed and opened to show its matching subagent only", () => {
    const threads = buildRows(input).filter((row) => row.kind === "thread");
    assert.deepEqual(
      threads.map((row) => [row.key, row.dimmed]),
      [
        ["h1:parent", true],
        ["h2:child", false],
      ],
    );
    assert.equal(threads[0].subagents?.total, 1);
  });

  it("can still be folded by hand", () => {
    const layout = makeLayout({ foldedThreads: ["h1:parent"] });
    assert.deepEqual(threadKeys(buildRows({ ...input, layout })), ["h1:parent"]);
  });

  it("does not count or match for attention chips and search", () => {
    const counts = computeAttentionCounts(
      input.threads,
      input.workspaces,
      input.projects,
      input.projectKeys,
      input.layout,
      input.hosts,
      input.filter,
    );
    assert.equal(counts.running, 0);
    assert.deepEqual(filterRowsForAttention(buildRows(input), "running"), []);
    assert.deepEqual(threadKeys(filterRowsForSearch(input, "parent")), []);
  });
});
