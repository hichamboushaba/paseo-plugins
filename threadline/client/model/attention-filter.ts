import type { Layout } from "../../shared/layout.js";
import { getHiddenProjects } from "./rows.js";
import { nestThreads, threadState } from "./threads.js";
import type { FilterMatches, Host, Project, Row, Thread, Workspace } from "./types.js";

export type AttentionFilter = "needs_you" | "running" | "unread" | null;

export interface AttentionCounts {
  needsYou: number;
  running: number;
  unread: number;
}

export function threadMatchesAttentionFilter(
  thread: Thread,
  isSubagent: boolean,
  filter: Exclude<AttentionFilter, null>,
): boolean {
  const s = threadState(thread, isSubagent);
  switch (filter) {
    case "needs_you":
      return s === "needs_input" || s === "failed";
    case "running":
      return s === "running";
    case "unread":
      return !isSubagent && s === "unread";
  }
}

export function computeAttentionCounts(
  threads: readonly Thread[],
  workspaces: readonly Workspace[],
  projects: readonly Project[],
  projectKeys: Readonly<Record<string, string>>,
  layout: Pick<Layout, "hiddenProjects" | "pins">,
  hosts: readonly Host[] = [],
  matches: FilterMatches | null = null,
): AttentionCounts {
  const workspaceByKey = new Map<string, Workspace>();
  for (const workspace of workspaces) {
    if (!workspace.background) {
      workspaceByKey.set(workspace.key, workspace);
    }
  }

  const hiddenProjects = getHiddenProjects(projects, hosts, projectKeys, layout);
  const hiddenPlacementKeys = new Set<string>();
  for (const summary of hiddenProjects) {
    for (const key of summary.placementKeys) {
      hiddenPlacementKeys.add(key);
    }
  }

  const pinnedKeys = new Set(layout.pins);
  const { visible, threadByKey } = nestThreads(threads, workspaceByKey);

  function findRoot(thread: Thread): Thread {
    let current = thread;
    const seen = new Set<string>([current.key]);
    while (current.parentKey !== null && !seen.has(current.parentKey)) {
      const parent = threadByKey.get(current.parentKey);
      if (!parent) break;
      seen.add(parent.key);
      current = parent;
    }
    return current;
  }

  let needsYou = 0;
  let running = 0;
  let unread = 0;

  for (const thread of visible) {
    if (matches !== null && !matches.workspaceKeys.has(thread.workspaceKey)) continue;
    const root = findRoot(thread);
    const rootWorkspace = workspaceByKey.get(root.workspaceKey);
    if (!rootWorkspace) continue;
    if (hiddenPlacementKeys.has(rootWorkspace.projectKey) && !pinnedKeys.has(root.key)) {
      continue;
    }

    const isSubagent = thread.parentKey !== null;
    const state = threadState(thread, isSubagent);
    if (state === "needs_input" || state === "failed") {
      needsYou += 1;
    } else if (state === "running") {
      running += 1;
    } else if (!isSubagent && state === "unread") {
      unread += 1;
    }
  }

  return { needsYou, running, unread };
}

export function filterRowsForAttention(
  rows: readonly Row[],
  filter: Exclude<AttentionFilter, null>,
): Row[] {
  const keep = new Set<number>();
  const ancestors: number[] = [];

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (
      row.kind === "divider" ||
      row.kind === "fold" ||
      row.kind === "empty_fold" ||
      row.kind === "hidden_section" ||
      row.kind === "hidden_project"
    ) {
      continue;
    }
    while (ancestors.length > 0 && rows[ancestors[ancestors.length - 1]].depth >= row.depth) {
      ancestors.pop();
    }
    if (row.kind === "thread" && !row.dimmed && threadMatchesAttentionFilter(row.thread, row.isSubagent, filter)) {
      keep.add(i);
      for (const ancestorIndex of ancestors) {
        keep.add(ancestorIndex);
      }
    }
    ancestors.push(i);
  }

  return rows.filter((_, index) => keep.has(index));
}
