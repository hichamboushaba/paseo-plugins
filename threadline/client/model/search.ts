import { buildRows } from "./rows.js";
import type { BuildRowsInput, Row } from "./types.js";

function includes(value: string | null | undefined, needle: string): boolean {
  return value !== null && value !== undefined && value.toLowerCase().includes(needle);
}

function matchesRow(
  row: Row,
  needle: string,
  projectNames: ReadonlyMap<string, string>,
): boolean {
  switch (row.kind) {
    case "thread":
      if (row.dimmed) return false;
      return (
        includes(row.title, needle) ||
        includes(row.thread.title, needle) ||
        includes(row.workspace.name, needle) ||
        includes(row.workspace.title, needle) ||
        includes(row.workspace.branch, needle) ||
        includes(row.projectName, needle)
      );
    case "workspace":
      return (
        includes(row.name, needle) ||
        includes(row.workspace.name, needle) ||
        includes(row.workspace.title, needle) ||
        includes(row.workspace.branch, needle) ||
        includes(projectNames.get(row.workspace.projectKey), needle)
      );
    case "project":
      return includes(row.name, needle);
    case "host":
    case "host_section":
      return includes(row.label, needle);
    case "group":
      return includes(row.name, needle);
    case "pinned":
    case "no_project":
    case "status_section":
    case "divider":
    case "fold":
    case "empty_fold":
    case "hidden_section":
    case "hidden_project":
      return false;
  }
}

export function filterRowsForSearch(input: BuildRowsInput, query: string): Row[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return buildRows(input);
  }

  const allRows = buildRows({
    ...input,
    layout: { ...input.layout, collapsed: [], foldedThreads: [] },
    expanded: new Set(input.threads.map((thread) => thread.key)),
    disableEmptyFold: true,
    showAllIdle: true,
  });

  const projectNames = new Map<string, string>();
  for (const project of input.projects) {
    projectNames.set(project.key, project.name);
  }

  const keep = new Set<number>();
  const matchedGroupOrHost = new Set<number>();
  const ancestors: number[] = [];

  for (let i = 0; i < allRows.length; i += 1) {
    const row = allRows[i];
    if (
      row.kind === "divider" ||
      row.kind === "fold" ||
      row.kind === "empty_fold" ||
      row.kind === "hidden_section" ||
      row.kind === "hidden_project"
    ) {
      continue;
    }
    while (ancestors.length > 0 && allRows[ancestors[ancestors.length - 1]].depth >= row.depth) {
      ancestors.pop();
    }
    const directMatch = matchesRow(row, needle, projectNames);
    const insideMatchedGroupOrHost = ancestors.some((idx) => matchedGroupOrHost.has(idx));
    if (directMatch || insideMatchedGroupOrHost) {
      keep.add(i);
      for (const ancestorIndex of ancestors) {
        keep.add(ancestorIndex);
      }
    }
    if (
      directMatch &&
      (row.kind === "group" ||
        row.kind === "project" ||
        row.kind === "host" ||
        row.kind === "host_section")
    ) {
      matchedGroupOrHost.add(i);
    }
    ancestors.push(i);
  }

  return allRows.filter((_, index) => keep.has(index));
}
