// Adapted from bb's thread list (https://github.com/get-bb/bb, MIT, Copyright (c) 2026 Michael Yong).
import type { ProjectRef } from "@getpaseo/plugin/client";
import type { GroupColor, Layout, LayoutSort } from "../../shared/layout.js";
import { collapseKey } from "./layout.js";
import {
  compareKeys,
  compareManualOrder,
  compareThreads,
  filterNestedThreads,
  foldSubagents,
  mostUrgentState,
  nestThreads,
  singleThreadWorkspaceTitle,
  threadState,
  threadTitle,
} from "./threads.js";
import type {
  BuildRowsInput,
  Host,
  ManualOrderRef,
  Project,
  Row,
  StatusBucket,
  SubagentSummary,
  Thread,
  ThreadState,
  Workspace,
} from "./types.js";

export const IDLE_VISIBLE_LIMIT = 10;

const STATUS_BUCKETS: readonly { bucket: StatusBucket; label: string }[] = [
  { bucket: "needs_you", label: "Needs you" },
  { bucket: "running", label: "Running" },
  { bucket: "waiting", label: "Waiting" },
  { bucket: "unread", label: "Unread" },
  { bucket: "idle", label: "Idle" },
];

function indexMap(keys: readonly string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < keys.length; i += 1) {
    if (!map.has(keys[i])) map.set(keys[i], i);
  }
  return map;
}

function statusBucketForState(state: ThreadState): StatusBucket {
  if (state === "needs_input" || state === "failed") return "needs_you";
  if (state === "running") return "running";
  if (state === "waiting") return "waiting";
  if (state === "unread") return "unread";
  return "idle";
}

type PlacementItem =
  | { kind: "group"; workspace: Workspace; threads: Thread[] }
  | { kind: "thread"; workspace: Workspace; thread: Thread };

interface ProjectEntry {
  key: string;
  name: string;
  placements: Project[];
}

interface PlacementData {
  placement: Project;
  items: PlacementItem[];
  emptyWorkspaces: Workspace[];
  nonEmptyWorkspaceCount: number;
  states: ThreadState[];
  threadKeys: Set<string>;
  emptyWorkspaceKeys: Set<string>;
  topLevelCount: number;
  latestTopLevel: Thread | null;
}

export interface HiddenProjectSummary {
  key: string;
  name: string;
  iconRef: ProjectRef;
  defaultRef: ProjectRef;
  placementKeys: string[];
}

export function resolveSharedProjectKey(
  project: Project,
  projectKeys: Readonly<Record<string, string>>,
): string | undefined {
  const fromHost = projectKeys[project.key];
  if (typeof fromHost === "string" && fromHost.length > 0) return fromHost;
  if (project.id.startsWith("remote:")) return project.id;
  return undefined;
}

export function mergeProjectEntries(
  projects: readonly Project[],
  hosts: readonly Host[],
  projectKeys: Readonly<Record<string, string>>,
): { allEntries: ProjectEntry[]; entryByPlacementKey: Map<string, ProjectEntry> } {
  const hostIndex = new Map<string, number>();
  for (let i = 0; i < hosts.length; i += 1) {
    hostIndex.set(hosts[i].id, i);
  }

  const keyCountsByHost = new Map<string, Map<string, number>>();
  for (const project of projects) {
    const shared = resolveSharedProjectKey(project, projectKeys);
    if (!shared) continue;
    let counts = keyCountsByHost.get(project.hostId);
    if (!counts) {
      counts = new Map<string, number>();
      keyCountsByHost.set(project.hostId, counts);
    }
    counts.set(shared, (counts.get(shared) ?? 0) + 1);
  }

  const entriesByMergeKey = new Map<string, Project[]>();
  for (const project of projects) {
    const shared = resolveSharedProjectKey(project, projectKeys);
    const canMerge = shared !== undefined && keyCountsByHost.get(project.hostId)?.get(shared) === 1;
    const mergeKey = canMerge ? `shared:${shared}` : `placement:${project.key}`;
    const list = entriesByMergeKey.get(mergeKey);
    if (list) {
      list.push(project);
    } else {
      entriesByMergeKey.set(mergeKey, [project]);
    }
  }

  const allEntries: ProjectEntry[] = [];
  const entryByPlacementKey = new Map<string, ProjectEntry>();
  for (const placements of entriesByMergeKey.values()) {
    const orderedPlacements = [...placements].sort((a, b) => {
      const aIdx = hostIndex.get(a.hostId) ?? Number.MAX_SAFE_INTEGER;
      const bIdx = hostIndex.get(b.hostId) ?? Number.MAX_SAFE_INTEGER;
      return aIdx - bIdx;
    });
    const key = [...orderedPlacements]
      .map((p) => p.key)
      .sort(compareKeys)
      .join("|");
    const entry: ProjectEntry = {
      key,
      name: orderedPlacements[0].name,
      placements: orderedPlacements,
    };
    allEntries.push(entry);
    for (const placement of orderedPlacements) {
      entryByPlacementKey.set(placement.key, entry);
    }
  }

  return { allEntries, entryByPlacementKey };
}

function extractEntityId(key: string): string | null {
  if (key.startsWith("[")) {
    try {
      const parsed = JSON.parse(key) as unknown;
      if (Array.isArray(parsed) && typeof parsed[1] === "string") {
        return parsed[1];
      }
    } catch {
      return null;
    }
    return null;
  }
  const idx = key.indexOf(":");
  return idx >= 0 ? key.slice(idx + 1) : null;
}

export function getHiddenProjects(
  projects: readonly Project[],
  hosts: readonly Host[],
  projectKeys: Readonly<Record<string, string>>,
  layout: Pick<Layout, "hiddenProjects">,
): HiddenProjectSummary[] {
  if (layout.hiddenProjects.length === 0) return [];
  const hostById = new Map<string, boolean>();
  for (let i = 0; i < hosts.length; i += 1) {
    hostById.set(hosts[i].id, hosts[i].online);
  }
  const { allEntries } = mergeProjectEntries(projects, hosts, projectKeys);
  const summaries: HiddenProjectSummary[] = [];
  for (const entry of allEntries) {
    const placementKeySet = new Set(entry.placements.map((p) => p.key));
    const remoteIds = new Set<string>();
    for (const p of entry.placements) {
      const shared = resolveSharedProjectKey(p, projectKeys);
      if (shared && shared.startsWith("remote:")) {
        remoteIds.add(shared);
      }
      if (p.id.startsWith("remote:")) {
        remoteIds.add(p.id);
      }
    }
    const matchingHidden = layout.hiddenProjects.filter((key) => {
      if (placementKeySet.has(key)) return true;
      const id = extractEntityId(key);
      return id !== null && remoteIds.has(id);
    });
    if (matchingHidden.length === 0) continue;
    const allKeys = new Set<string>(placementKeySet);
    for (const key of matchingHidden) allKeys.add(key);
    const defaultPlacement =
      entry.placements.find((p) => hostById.get(p.hostId) === true) ??
      entry.placements[0];
    summaries.push({
      key: entry.key,
      name: entry.name,
      iconRef: resolveIconRef(defaultPlacement, entry.placements),
      defaultRef: defaultPlacement.ref,
      placementKeys: [...allKeys],
    });
  }
  summaries.sort((a, b) => a.name.localeCompare(b.name) || compareKeys(a.key, b.key));
  return summaries;
}

export function getHiddenKeysForWorkspace(
  hiddenProjects: readonly HiddenProjectSummary[],
  workspaceProjectKey: string,
): string[] {
  if (workspaceProjectKey.length === 0) return [];
  for (const summary of hiddenProjects) {
    if (summary.placementKeys.includes(workspaceProjectKey)) {
      return [...summary.placementKeys];
    }
  }
  return [];
}

function hasUsableIconRevision(revision: string | null): revision is string {
  return (
    revision !== null &&
    revision.length > 0 &&
    !revision.startsWith("automatic:none") &&
    !revision.endsWith(":none")
  );
}

export function resolveIconRef(
  defaultPlacement: Project,
  placements: readonly Project[],
): ProjectRef {
  if (hasUsableIconRevision(defaultPlacement.iconRevision)) {
    return defaultPlacement.ref;
  }
  for (const placement of placements) {
    if (hasUsableIconRevision(placement.iconRevision)) {
      return placement.ref;
    }
  }
  return defaultPlacement.ref;
}

function workspaceName(workspace: Workspace): string {
  return workspace.title !== null && workspace.title.trim().length > 0
    ? workspace.title
    : workspace.name;
}

export function buildRows(input: BuildRowsInput): Row[] {
  const {
    threads,
    workspaces,
    projects,
    hosts,
    projectKeys,
    pullRequests,
    layout,
    expanded,
    revealed,
    active,
    activeWorkspace,
    held,
  } = input;
  const filter = input.filter ?? null;

  const mode = layout.groupBy;
  const effectiveManual = layout.sort === "manual" && (mode === "project" || mode === "host");
  const effectiveSort: LayoutSort = layout.sort === "manual" ? "updated" : layout.sort;
  const effectiveUnreadFirst = mode === "status" || effectiveManual ? false : layout.unreadFirst;
  const workspaceOrderIndex = indexMap(layout.workspaceOrder);
  const threadOrderIndex = indexMap(layout.threadOrder);

  const hostById = new Map<string, { label: string; online: boolean }>();
  for (let i = 0; i < hosts.length; i += 1) {
    hostById.set(hosts[i].id, { label: hosts[i].label, online: hosts[i].online });
  }

  const collapsed = new Set(layout.collapsed);
  const foldedThreads = new Set(layout.foldedThreads);
  const workspaceByKey = new Map<string, Workspace>();
  for (const workspace of workspaces) {
    if (!workspace.background) {
      workspaceByKey.set(workspace.key, workspace);
    }
  }

  const nested = nestThreads(threads, workspaceByKey);
  const { visible, threadByKey } = nested;
  const { topLevel, childrenByParent } =
    filter === null ? nested : filterNestedThreads(nested, filter.workspaceKeys);

  const topLevelByKey = new Map<string, Thread>();
  for (const thread of topLevel) {
    topLevelByKey.set(thread.key, thread);
  }

  const pinnedKeys = new Set<string>();
  const pinnedThreads: Thread[] = [];
  for (const key of layout.pins) {
    const thread = topLevelByKey.get(key);
    if (thread && !pinnedKeys.has(key)) {
      pinnedKeys.add(key);
      pinnedThreads.push(thread);
    }
  }

  const anyThreadInWorkspace = new Set<string>();
  for (const thread of visible) {
    anyThreadInWorkspace.add(thread.workspaceKey);
  }

  const unpinnedTopLevelByWorkspace = new Map<string, Thread[]>();
  for (const thread of topLevel) {
    if (pinnedKeys.has(thread.key)) continue;
    const list = unpinnedTopLevelByWorkspace.get(thread.workspaceKey);
    if (list) {
      list.push(thread);
    } else {
      unpinnedTopLevelByWorkspace.set(thread.workspaceKey, [thread]);
    }
  }

  const workspacesByProject = new Map<string, Workspace[]>();
  for (const workspace of workspaceByKey.values()) {
    if (
      filter !== null &&
      !filter.workspaceKeys.has(workspace.key) &&
      !unpinnedTopLevelByWorkspace.has(workspace.key)
    ) {
      continue;
    }
    const list = workspacesByProject.get(workspace.projectKey);
    if (list) {
      list.push(workspace);
    } else {
      workspacesByProject.set(workspace.projectKey, [workspace]);
    }
  }

  const projectByKey = new Map<string, Project>();
  for (const project of projects) {
    projectByKey.set(project.key, project);
  }

  const topLevelCountByWorkspace = new Map<string, number>();
  for (const thread of nested.topLevel) {
    topLevelCountByWorkspace.set(
      thread.workspaceKey,
      (topLevelCountByWorkspace.get(thread.workspaceKey) ?? 0) + 1,
    );
  }

  const displayTitleForThread = (
    thread: Thread,
    isSubagent: boolean,
  ): { title: string; renameTarget: "thread" | "workspace" } => {
    if (!isSubagent && topLevelCountByWorkspace.get(thread.workspaceKey) === 1) {
      const workspace = workspaceByKey.get(thread.workspaceKey);
      if (workspace) {
        const projectName = projectByKey.get(workspace.projectKey)?.name ?? null;
        const wsTitle = singleThreadWorkspaceTitle(workspace, projectName);
        if (wsTitle !== null) {
          return { title: wsTitle, renameTarget: "workspace" };
        }
      }
    }
    return { title: threadTitle(thread), renameTarget: "thread" };
  };

  const compareSibling = (left: Thread, right: Thread, isTopLevel: boolean): number =>
    compareThreads(
      left,
      right,
      effectiveSort,
      isTopLevel ? effectiveUnreadFirst : false,
      isTopLevel,
      held,
      (thread) => displayTitleForThread(thread, !isTopLevel).title,
    );

  const compareStandalone = (left: Thread, right: Thread): number =>
    effectiveManual
      ? compareManualOrder(left.key, left.createdAt, right.key, right.createdAt, threadOrderIndex)
      : compareSibling(left, right, true);

  const hiddenProjects = getHiddenProjects(projects, hosts, projectKeys, layout);
  const hiddenEntryKeys = new Set(hiddenProjects.map((entry) => entry.key));
  const hiddenPlacementKeys = new Set<string>();
  for (const summary of hiddenProjects) {
    for (const key of summary.placementKeys) {
      hiddenPlacementKeys.add(key);
    }
  }

  const shownHiddenProjects =
    filter === null
      ? hiddenProjects
      : hiddenProjects.filter((entry) =>
          entry.placementKeys.some((key) => filter.projectKeys.has(key)),
        );

  function isPlacementShown(placement: Project): boolean {
    return (
      filter === null ||
      filter.projectKeys.has(placement.key) ||
      workspacesByProject.has(placement.key)
    );
  }

  function collectSubtree(thread: Thread, isSubagent: boolean, states: ThreadState[], keys: Set<string>): void {
    states.push(threadState(thread, isSubagent));
    keys.add(thread.key);
    for (const child of childrenByParent.get(thread.key) ?? []) {
      collectSubtree(child, true, states, keys);
    }
  }

  function collectDescendantStats(parentKey: string): {
    total: number;
    running: number;
    needsInput: number;
    failed: number;
    waiting: number;
    keys: Set<string>;
  } {
    const keys = new Set<string>();
    let total = 0;
    let running = 0;
    let needsInput = 0;
    let failed = 0;
    let waiting = 0;
    const walk = (nodes: readonly Thread[] | undefined): void => {
      if (!nodes) return;
      for (const child of nodes) {
        const s = threadState(child, true);
        total += 1;
        keys.add(child.key);
        if (s === "running") running += 1;
        else if (s === "needs_input") needsInput += 1;
        else if (s === "failed") failed += 1;
        else if (s === "waiting") waiting += 1;
        walk(childrenByParent.get(child.key));
      }
    };
    walk(childrenByParent.get(parentKey));
    return { total, running, needsInput, failed, waiting, keys };
  }

  const rows: Row[] = [];

  function emitThread(
    thread: Thread,
    depth: number,
    entryKey: string | null,
    groupId: string | null,
    isSubagent: boolean,
    pinned: boolean,
    showPullRequest: boolean,
    order: ManualOrderRef | null = null,
  ): void {
    const workspace = workspaceByKey.get(thread.workspaceKey);
    if (!workspace) return;
    const { title, renameTarget } = displayTitleForThread(thread, isSubagent);
    const projectName = projectByKey.get(workspace.projectKey)?.name ?? "";
    const showsProject = pinned || (!isSubagent && (mode === "status" || mode === "recent"));
    const dimmed = filter !== null && !filter.workspaceKeys.has(workspace.key);
    const projectLabel =
      mode === "project" ? projectName : projectName.slice(projectName.lastIndexOf("/") + 1);

    const rawChildren = childrenByParent.get(thread.key);
    if (!rawChildren || rawChildren.length === 0) {
      rows.push({
        kind: "thread",
        key: thread.key,
        depth,
        entry: entryKey,
        group: groupId,
        thread,
        workspace,
        projectName,
        projectLabel: showsProject && projectLabel.length > 0 ? projectLabel : null,
        title,
        renameTarget,
        provider: thread.provider,
        state: threadState(thread, isSubagent),
        pinned,
        isSubagent,
        dimmed,
        selected: active !== null && active === thread.key,
        selectedInside: false,
        pullRequest: showPullRequest ? (pullRequests[workspace.key] ?? null) : null,
        ownsWorkspaceLine: showPullRequest,
        subagents: null,
        order,
      });
      return;
    }

    const sortedChildren = [...rawChildren].sort((a, b) => compareSibling(a, b, false));
    const { shown, hidden, hiddenRunning } = foldSubagents(
      sortedChildren,
      threadByKey,
      workspaceByKey,
      childrenByParent,
    );
    const stats = collectDescendantStats(thread.key);
    const isExpandedByHand = expanded.has(thread.key);
    const isRevealed = revealed !== undefined && revealed.has(thread.key);
    const isManuallyFolded = foldedThreads.has(thread.key);

    let foldMode: SubagentSummary["foldMode"];
    let visibleChildren: Thread[];
    let emitFoldRow = false;

    if (isExpandedByHand || (dimmed && !isManuallyFolded)) {
      foldMode = "expanded";
      visibleChildren = sortedChildren;
      emitFoldRow = false;
    } else if (isManuallyFolded && !isRevealed) {
      foldMode = "folded";
      visibleChildren = [];
      emitFoldRow = false;
    } else if (isRevealed) {
      foldMode = isManuallyFolded ? "folded" : "auto";
      visibleChildren = sortedChildren;
      emitFoldRow = false;
    } else {
      foldMode = "auto";
      if (shown.length === 0) {
        visibleChildren = [];
        emitFoldRow = false;
      } else {
        visibleChildren = shown;
        emitFoldRow = hidden.length > 0;
      }
    }

    let childrenVisible: boolean;
    let hiddenCount: number;
    let hasSelectedHidden: boolean;
    const hiddenStates: ThreadState[] = [];
    const hiddenKeys = new Set<string>();

    if (visibleChildren.length === 0) {
      childrenVisible = false;
      hiddenCount = stats.total;
      hasSelectedHidden = active !== null && stats.keys.has(active);
    } else if (visibleChildren.length === sortedChildren.length) {
      childrenVisible = true;
      hiddenCount = 0;
      hasSelectedHidden = false;
    } else {
      for (const child of hidden) {
        collectSubtree(child, true, hiddenStates, hiddenKeys);
      }
      childrenVisible = true;
      hiddenCount = hidden.length;
      hasSelectedHidden = active !== null && hiddenKeys.has(active);
    }

    const subagents: SubagentSummary = {
      total: stats.total,
      running: stats.running,
      needsInput: stats.needsInput,
      failed: stats.failed,
      waiting: stats.waiting,
      foldMode,
      childrenVisible,
      hiddenCount,
      hasSelectedHidden,
    };

    const isDirectlySelected = active !== null && active === thread.key;
    rows.push({
      kind: "thread",
      key: thread.key,
      depth,
      entry: entryKey,
      group: groupId,
      thread,
      workspace,
      projectName,
      projectLabel: showsProject && projectLabel.length > 0 ? projectLabel : null,
      title,
      renameTarget,
      provider: thread.provider,
      state: threadState(thread, isSubagent),
      pinned,
      isSubagent,
      dimmed,
      selected: isDirectlySelected,
      selectedInside: !isDirectlySelected && !childrenVisible && hasSelectedHidden,
      pullRequest: showPullRequest ? (pullRequests[workspace.key] ?? null) : null,
      ownsWorkspaceLine: showPullRequest,
      subagents,
      order,
    });

    if (visibleChildren.length > 0) {
      const otherCounts = new Map<string, number>();
      for (const child of visibleChildren) {
        if (child.workspaceKey === thread.workspaceKey) continue;
        otherCounts.set(child.workspaceKey, (otherCounts.get(child.workspaceKey) ?? 0) + 1);
      }

      const emittedGroups = new Set<string>();
      for (const child of visibleChildren) {
        const childWorkspace = workspaceByKey.get(child.workspaceKey);
        if (!childWorkspace) continue;
        const inOtherWorkspace = child.workspaceKey !== thread.workspaceKey;
        const groupCount = inOtherWorkspace ? (otherCounts.get(child.workspaceKey) ?? 0) : 0;

        if (groupCount >= 2) {
          if (emittedGroups.has(child.workspaceKey)) continue;
          emittedGroups.add(child.workspaceKey);
          const members = visibleChildren.filter((c) => c.workspaceKey === child.workspaceKey);
          const wsRowKey = `workspace:${childWorkspace.key}@${thread.key}`;
          const wsCollapseKey = collapseKey(mode, wsRowKey);
          const wsCollapsed = collapsed.has(wsCollapseKey);
          const wsStates: ThreadState[] = [];
          const wsKeys = new Set<string>();
          for (const member of members) {
            collectSubtree(member, true, wsStates, wsKeys);
          }
          rows.push({
            kind: "workspace",
            key: wsRowKey,
            depth: depth + 1,
            entry: entryKey,
            group: groupId,
            workspace: childWorkspace,
            name: workspaceName(childWorkspace),
            empty: false,
            pullRequest: pullRequests[childWorkspace.key] ?? null,
            collapsed: wsCollapsed,
            collapseKeys: [wsCollapseKey],
            state: wsCollapsed ? mostUrgentState(wsStates) : "none",
            selected: wsCollapsed && active !== null && wsKeys.has(active),
            order: null,
          });
          if (!wsCollapsed) {
            for (const member of members) {
              emitThread(member, depth + 2, entryKey, groupId, true, false, false, null);
            }
          }
        } else {
          emitThread(child, depth + 1, entryKey, groupId, true, false, inOtherWorkspace, null);
        }
      }
    }

    if (emitFoldRow) {
      rows.push({
        kind: "fold",
        key: `fold:${thread.key}`,
        depth: depth + 1,
        entry: entryKey,
        group: groupId,
        parentKey: thread.key,
        expanded: false,
        hiddenCount: hidden.length,
        runningCount: hiddenRunning,
        label:
          hiddenRunning > 0
            ? `${hidden.length} more, ${hiddenRunning} running`
            : `${hidden.length} more`,
        state: mostUrgentState(hiddenStates),
        selected: active !== null && hiddenKeys.has(active),
      });
    }
  }

  function emitHiddenSection(): void {
    if (shownHiddenProjects.length === 0) return;
    const open = input.hiddenSectionOpen === true;
    rows.push({
      kind: "hidden_section",
      key: "hidden",
      depth: 0,
      entry: null,
      group: null,
      collapsed: !open,
      count: shownHiddenProjects.length,
    });
    if (open) {
      for (const entry of shownHiddenProjects) {
        rows.push({
          kind: "hidden_project",
          key: `hidden:${entry.key}`,
          depth: 1,
          entry: null,
          group: null,
          name: entry.name,
          iconRef: entry.iconRef,
          defaultRef: entry.defaultRef,
          hiddenKeys: entry.placementKeys,
        });
      }
    }
  }

  function collectStandaloneData(workspacesList: readonly Workspace[]) {
    const standaloneThreads: Thread[] = [];
    const standaloneEmpty: Workspace[] = [];
    const standaloneStates: ThreadState[] = [];
    const standaloneThreadKeys = new Set<string>();
    const standaloneEmptyKeys = new Set<string>();

    for (const workspace of workspacesList) {
      const wsThreads = unpinnedTopLevelByWorkspace.get(workspace.key) ?? [];
      if (wsThreads.length > 0) {
        for (const thread of wsThreads) {
          standaloneThreads.push(thread);
          collectSubtree(thread, false, standaloneStates, standaloneThreadKeys);
        }
      } else if (!anyThreadInWorkspace.has(workspace.key)) {
        standaloneEmpty.push(workspace);
        standaloneEmptyKeys.add(workspace.key);
      }
    }

    standaloneThreads.sort(compareStandalone);
    standaloneEmpty.sort(
      (a, b) => workspaceName(a).localeCompare(workspaceName(b)) || compareKeys(a.key, b.key),
    );

    return {
      standaloneThreads,
      standaloneEmpty,
      standaloneStates,
      standaloneThreadKeys,
      standaloneEmptyKeys,
      count: standaloneThreads.length + standaloneEmpty.length,
    };
  }

  function emitStandaloneSection(
    data: ReturnType<typeof collectStandaloneData>,
    depth: number,
    sectionKey: string,
    threadScope: string,
    dataByHost?: ReadonlyMap<string, ReturnType<typeof collectStandaloneData>>,
  ): void {
    if (data.count === 0) return;
    const sectionCollapseKey = collapseKey(mode, sectionKey);
    const standaloneCollapsed = collapsed.has(sectionCollapseKey);
    const standaloneSelected =
      standaloneCollapsed &&
      ((active !== null && data.standaloneThreadKeys.has(active)) ||
        (activeWorkspace !== null && data.standaloneEmptyKeys.has(activeWorkspace)));

    rows.push({
      kind: "no_project",
      key: sectionKey,
      depth,
      entry: null,
      group: null,
      collapsed: standaloneCollapsed,
      collapseKeys: [sectionCollapseKey],
      state: standaloneCollapsed ? mostUrgentState(data.standaloneStates) : "none",
      selected: standaloneSelected,
      count: data.count,
    });

    if (standaloneCollapsed) return;
    if (dataByHost === undefined || dataByHost.size < 2) {
      emitStandaloneContents(data, depth + 1, threadScope);
      return;
    }

    const orderedHostIds = new Set([...hosts.map((host) => host.id), ...dataByHost.keys()]);
    for (const hostId of orderedHostIds) {
      const hostData = dataByHost.get(hostId);
      if (!hostData) continue;
      const hostInfo = hostById.get(hostId) ?? { label: hostId, online: false };
      const hostRowKey = `${sectionKey}:${hostId}`;
      const hostCollapseKey = collapseKey(mode, hostRowKey);
      const hostCollapsed = collapsed.has(hostCollapseKey);
      rows.push({
        kind: "host",
        key: hostRowKey,
        depth: depth + 1,
        entry: null,
        group: null,
        placement: null,
        hostId,
        label: hostInfo.label,
        online: hostInfo.online,
        collapsed: hostCollapsed,
        collapseKeys: [hostCollapseKey],
        state: hostCollapsed ? mostUrgentState(hostData.standaloneStates) : "none",
        selected:
          hostCollapsed &&
          ((active !== null && hostData.standaloneThreadKeys.has(active)) ||
            (activeWorkspace !== null && hostData.standaloneEmptyKeys.has(activeWorkspace))),
      });
      if (!hostCollapsed) emitStandaloneContents(hostData, depth + 2, hostRowKey);
    }
  }

  function emitStandaloneContents(
    data: ReturnType<typeof collectStandaloneData>,
    depth: number,
    threadScope: string,
  ): void {
    for (const thread of data.standaloneThreads) {
      const order: ManualOrderRef | null = effectiveManual
        ? { list: "threads", scope: threadScope, key: thread.key }
        : null;
      emitThread(thread, depth, null, null, false, false, true, order);
    }
    for (const workspace of data.standaloneEmpty) {
      rows.push({
        kind: "workspace",
        key: `workspace:${workspace.key}`,
        depth,
        entry: null,
        group: null,
        workspace,
        name: workspaceName(workspace),
        empty: true,
        pullRequest: pullRequests[workspace.key] ?? null,
        collapsed: false,
        collapseKeys: [],
        state: "none",
        selected: activeWorkspace !== null && activeWorkspace === workspace.key,
        order: null,
      });
    }
  }

  if (pinnedThreads.length > 0) {
    const pinnedCollapseKey = collapseKey(mode, "pinned");
    const pinnedCollapsed = collapsed.has(pinnedCollapseKey);
    const pinnedStates: ThreadState[] = [];
    const pinnedSubtreeKeys = new Set<string>();
    for (const thread of pinnedThreads) {
      collectSubtree(thread, false, pinnedStates, pinnedSubtreeKeys);
    }
    rows.push({
      kind: "pinned",
      key: "pinned",
      depth: 0,
      entry: null,
      group: null,
      collapsed: pinnedCollapsed,
      collapseKeys: [pinnedCollapseKey],
      state: pinnedCollapsed ? mostUrgentState(pinnedStates) : "none",
      selected: pinnedCollapsed && active !== null && pinnedSubtreeKeys.has(active),
      count: pinnedThreads.length,
    });
    if (!pinnedCollapsed) {
      const shownPinnedPrWorkspaces = new Set<string>();
      for (const thread of pinnedThreads) {
        const hasUnpinnedInWorkspace =
          (unpinnedTopLevelByWorkspace.get(thread.workspaceKey)?.length ?? 0) > 0;
        const canShowPr =
          !hasUnpinnedInWorkspace && !shownPinnedPrWorkspaces.has(thread.workspaceKey);
        if (canShowPr) {
          shownPinnedPrWorkspaces.add(thread.workspaceKey);
        }
        emitThread(thread, 1, null, null, false, true, canShowPr, null);
      }
    }
  }

  if (mode === "status" || mode === "recent") {
    const unpinnedThreads: Thread[] = [];
    for (const thread of topLevel) {
      if (pinnedKeys.has(thread.key)) continue;
      const ws = workspaceByKey.get(thread.workspaceKey);
      if (!ws) continue;
      if (
        ws.projectKey.length > 0 &&
        (!projectByKey.has(ws.projectKey) || hiddenPlacementKeys.has(ws.projectKey))
      ) {
        continue;
      }
      unpinnedThreads.push(thread);
    }

    if (mode === "recent") {
      unpinnedThreads.sort((a, b) => compareSibling(a, b, true));
      if (pinnedThreads.length > 0 && unpinnedThreads.length > 0) {
        rows.push({
          kind: "divider",
          key: "divider:pinned",
          depth: 0,
          entry: null,
          group: null,
        });
      }
      for (const thread of unpinnedThreads) {
        emitThread(thread, 0, null, null, false, false, true, null);
      }
      emitHiddenSection();
      return rows;
    }

    const bucketThreads = new Map<StatusBucket, Thread[]>();
    const bucketSubtreeKeys = new Map<StatusBucket, Set<string>>();
    for (const { bucket } of STATUS_BUCKETS) {
      bucketThreads.set(bucket, []);
      bucketSubtreeKeys.set(bucket, new Set());
    }

    for (const thread of unpinnedThreads) {
      const states: ThreadState[] = [];
      const keys = new Set<string>();
      collectSubtree(thread, false, states, keys);
      if (
        held !== null &&
        thread.key === held.key &&
        states[0] === "none" &&
        (held.state === "unread" || held.state === "failed")
      ) {
        states[0] = held.state;
      }
      const bucket = statusBucketForState(mostUrgentState(states));
      bucketThreads.get(bucket)!.push(thread);
      const targetKeys = bucketSubtreeKeys.get(bucket)!;
      for (const key of keys) targetKeys.add(key);
    }

    for (const { bucket, label } of STATUS_BUCKETS) {
      const list = bucketThreads.get(bucket)!;
      if (list.length === 0) continue;
      list.sort((a, b) => compareSibling(a, b, true));
      const sectionKey = `status:${bucket}`;
      const sectionCollapseKey = collapseKey(mode, sectionKey);
      const sectionCollapsed = collapsed.has(sectionCollapseKey);
      const keys = bucketSubtreeKeys.get(bucket)!;
      rows.push({
        kind: "status_section",
        key: sectionKey,
        depth: 0,
        entry: null,
        group: null,
        bucket,
        label,
        count: list.length,
        collapsed: sectionCollapsed,
        collapseKeys: [sectionCollapseKey],
        selected: sectionCollapsed && active !== null && keys.has(active),
      });
      if (sectionCollapsed) continue;

      if (
        bucket === "idle" &&
        !input.showAllIdle &&
        !expanded.has("status:idle") &&
        list.length > IDLE_VISIBLE_LIMIT
      ) {
        const shownIdle = list.slice(0, IDLE_VISIBLE_LIMIT);
        const hiddenIdle = list.slice(IDLE_VISIBLE_LIMIT);
        for (const thread of shownIdle) {
          emitThread(thread, 1, null, null, false, false, true, null);
        }
        const hiddenStates: ThreadState[] = [];
        const hiddenKeys = new Set<string>();
        for (const thread of hiddenIdle) {
          collectSubtree(thread, false, hiddenStates, hiddenKeys);
        }
        rows.push({
          kind: "fold",
          key: "fold:status:idle",
          depth: 1,
          entry: null,
          group: null,
          parentKey: "status:idle",
          expanded: false,
          hiddenCount: hiddenIdle.length,
          runningCount: 0,
          label:
            hiddenIdle.length === 1
              ? "1 more idle thread"
              : `${hiddenIdle.length} more idle threads`,
          state: mostUrgentState(hiddenStates),
          selected: active !== null && hiddenKeys.has(active),
        });
      } else {
        for (const thread of list) {
          emitThread(thread, 1, null, null, false, false, true, null);
        }
      }
    }

    emitHiddenSection();
    return rows;
  }

  const standaloneWorkspaces = workspacesByProject.get("") ?? [];
  const standaloneByHost = new Map<string, Workspace[]>();
  for (const workspace of standaloneWorkspaces) {
    const list = standaloneByHost.get(workspace.hostId);
    if (list) {
      list.push(workspace);
    } else {
      standaloneByHost.set(workspace.hostId, [workspace]);
    }
  }
  const standaloneDataByHost = new Map<string, ReturnType<typeof collectStandaloneData>>();
  for (const [hostId, list] of standaloneByHost.entries()) {
    const data = collectStandaloneData(list);
    if (data.count > 0) standaloneDataByHost.set(hostId, data);
  }
  if (mode === "project" && standaloneWorkspaces.length > 0) {
    emitStandaloneSection(
      collectStandaloneData(standaloneWorkspaces),
      0,
      "no_project",
      "no_project",
      standaloneDataByHost,
    );
  }

  const { allEntries, entryByPlacementKey } = mergeProjectEntries(projects, hosts, projectKeys);

  const placementDataByKey = new Map<string, PlacementData>();
  for (const placement of projects) {
    const items: PlacementItem[] = [];
    const emptyWorkspaces: Workspace[] = [];
    const states: ThreadState[] = [];
    const threadKeys = new Set<string>();
    const emptyWorkspaceKeys = new Set<string>();
    let nonEmptyWorkspaceCount = 0;
    let topLevelCount = 0;
    let latestTopLevel: Thread | null = null;

    for (const workspace of workspacesByProject.get(placement.key) ?? []) {
      const wsThreads = unpinnedTopLevelByWorkspace.get(workspace.key) ?? [];
      if (wsThreads.length >= 2) {
        nonEmptyWorkspaceCount += 1;
        const sorted = [...wsThreads].sort((a, b) =>
          effectiveManual
            ? compareManualOrder(a.key, a.createdAt, b.key, b.createdAt, threadOrderIndex)
            : compareSibling(a, b, true),
        );
        items.push({ kind: "group", workspace, threads: sorted });
        topLevelCount += sorted.length;
        for (const thread of sorted) {
          collectSubtree(thread, false, states, threadKeys);
          if (!latestTopLevel || thread.createdAt > latestTopLevel.createdAt) {
            latestTopLevel = thread;
          }
        }
      } else if (wsThreads.length === 1) {
        nonEmptyWorkspaceCount += 1;
        const thread = wsThreads[0];
        items.push({ kind: "thread", workspace, thread });
        topLevelCount += 1;
        collectSubtree(thread, false, states, threadKeys);
        if (!latestTopLevel || thread.createdAt > latestTopLevel.createdAt) {
          latestTopLevel = thread;
        }
      } else if (anyThreadInWorkspace.has(workspace.key)) {
        nonEmptyWorkspaceCount += 1;
      } else {
        emptyWorkspaces.push(workspace);
        emptyWorkspaceKeys.add(workspace.key);
        topLevelCount += 1;
      }
    }

    items.sort((a, b) => {
      if (effectiveManual) {
        const leftCreatedAt =
          a.kind === "group"
            ? Math.max(...a.threads.map((thread) => thread.createdAt))
            : a.thread.createdAt;
        const rightCreatedAt =
          b.kind === "group"
            ? Math.max(...b.threads.map((thread) => thread.createdAt))
            : b.thread.createdAt;
        return compareManualOrder(
          a.workspace.key,
          leftCreatedAt,
          b.workspace.key,
          rightCreatedAt,
          workspaceOrderIndex,
        );
      }
      const left = a.kind === "group" ? a.threads[0] : a.thread;
      const right = b.kind === "group" ? b.threads[0] : b.thread;
      if (effectiveSort === "title") {
        return compareThreads(left, right, effectiveSort, effectiveUnreadFirst, true, held, (thread) => {
          if (thread === left && a.kind === "group") return workspaceName(a.workspace);
          if (thread === right && b.kind === "group") return workspaceName(b.workspace);
          return displayTitleForThread(thread, false).title;
        });
      }
      return compareSibling(left, right, true);
    });
    emptyWorkspaces.sort(
      (a, b) => workspaceName(a).localeCompare(workspaceName(b)) || compareKeys(a.key, b.key),
    );

    placementDataByKey.set(placement.key, {
      placement,
      items,
      emptyWorkspaces,
      nonEmptyWorkspaceCount,
      states,
      threadKeys,
      emptyWorkspaceKeys,
      topLevelCount,
      latestTopLevel,
    });
  }

  function isEntryShown(entry: ProjectEntry): boolean {
    return (
      !hiddenEntryKeys.has(entry.key) &&
      entry.placements.some(isPlacementShown) &&
      (!layout.hideEmptyProjects || !isEntryEmpty(entry))
    );
  }

  function isPlacementEmpty(data: PlacementData | undefined): boolean {
    return !data || (data.items.length === 0 && data.emptyWorkspaces.length === 0);
  }

  function isEntryEmpty(entry: ProjectEntry): boolean {
    return entry.placements.every((placement) =>
      isPlacementEmpty(placementDataByKey.get(placement.key)),
    );
  }

  function emitPlacementContents(
    data: PlacementData,
    depth: number,
    entryKey: string,
    groupId: string | null,
  ): void {
    const wsScope = data.placement.key;
    for (const item of data.items) {
      const wsOrder: ManualOrderRef | null = effectiveManual
        ? { list: "workspaces", scope: wsScope, key: item.workspace.key }
        : null;
      if (item.kind === "group") {
        const wsRowKey = `workspace:${item.workspace.key}`;
        const wsCollapseKey = collapseKey(mode, wsRowKey);
        const wsCollapsed = collapsed.has(wsCollapseKey);
        const wsStates: ThreadState[] = [];
        const wsKeys = new Set<string>();
        for (const thread of item.threads) {
          collectSubtree(thread, false, wsStates, wsKeys);
        }
        rows.push({
          kind: "workspace",
          key: wsRowKey,
          depth,
          entry: entryKey,
          group: groupId,
          workspace: item.workspace,
          name: workspaceName(item.workspace),
          empty: false,
          pullRequest: pullRequests[item.workspace.key] ?? null,
          collapsed: wsCollapsed,
          collapseKeys: [wsCollapseKey],
          state: wsCollapsed ? mostUrgentState(wsStates) : "none",
          selected: wsCollapsed && active !== null && wsKeys.has(active),
          order: wsOrder,
        });
        if (!wsCollapsed) {
          for (const thread of item.threads) {
            const threadOrder: ManualOrderRef | null = effectiveManual
              ? { list: "threads", scope: wsRowKey, key: thread.key }
              : null;
            emitThread(thread, depth + 1, entryKey, groupId, false, false, false, threadOrder);
          }
        }
      } else {
        emitThread(item.thread, depth, entryKey, groupId, false, false, true, wsOrder);
      }
    }

    const emptyWorkspaces = data.emptyWorkspaces;
    const shouldFoldEmpty =
      !input.disableEmptyFold &&
      emptyWorkspaces.length > 0 &&
      (data.nonEmptyWorkspaceCount > 0 || emptyWorkspaces.length >= 2);

    const pushEmptyWorkspace = (workspace: Workspace, wsDepth: number): void => {
      rows.push({
        kind: "workspace",
        key: `workspace:${workspace.key}`,
        depth: wsDepth,
        entry: entryKey,
        group: groupId,
        workspace,
        name: workspaceName(workspace),
        empty: true,
        pullRequest: pullRequests[workspace.key] ?? null,
        collapsed: false,
        collapseKeys: [],
        state: "none",
        selected: activeWorkspace !== null && activeWorkspace === workspace.key,
        order: null,
      });
    };

    if (!shouldFoldEmpty) {
      for (const workspace of emptyWorkspaces) {
        pushEmptyWorkspace(workspace, depth);
      }
      return;
    }

    const scopeKey = data.placement.key;
    const isExpanded = input.expandedEmptyScopes?.has(scopeKey) ?? false;
    if (isExpanded) {
      rows.push({
        kind: "empty_fold",
        key: `empty:${scopeKey}`,
        depth,
        entry: entryKey,
        group: groupId,
        scopeKey,
        count: emptyWorkspaces.length,
        expanded: true,
      });
      for (const workspace of emptyWorkspaces) {
        pushEmptyWorkspace(workspace, depth + 1);
      }
      return;
    }

    const foldedEmpty: Workspace[] = [];
    for (const workspace of emptyWorkspaces) {
      if (activeWorkspace !== null && workspace.key === activeWorkspace) {
        pushEmptyWorkspace(workspace, depth);
      } else {
        foldedEmpty.push(workspace);
      }
    }
    if (foldedEmpty.length > 0) {
      rows.push({
        kind: "empty_fold",
        key: `empty:${scopeKey}`,
        depth,
        entry: entryKey,
        group: groupId,
        scopeKey,
        count: foldedEmpty.length,
        expanded: false,
      });
    }
  }

  function emitEntry(entry: ProjectEntry, depth: number, groupId: string | null): void {
    const projectCollapseKeys = entry.placements.map((p) => collapseKey(mode, p.key));
    const projectCollapsed = projectCollapseKeys.some((key) => collapsed.has(key));
    const entryStates: ThreadState[] = [];
    let entrySelected = false;
    let entryCount = 0;
    let bestPlacement: Project | null = null;
    let bestCreatedAt = -Infinity;
    const placements = entry.placements.filter(isPlacementShown);

    for (const placement of placements) {
      const data = placementDataByKey.get(placement.key);
      if (!data) continue;
      entryCount += data.topLevelCount;
      for (const state of data.states) entryStates.push(state);
      if (
        (active !== null && data.threadKeys.has(active)) ||
        (activeWorkspace !== null && data.emptyWorkspaceKeys.has(activeWorkspace))
      ) {
        entrySelected = true;
      }
      if (data.latestTopLevel && data.latestTopLevel.createdAt > bestCreatedAt) {
        bestCreatedAt = data.latestTopLevel.createdAt;
        bestPlacement = placement;
      }
    }

    const defaultPlacement =
      bestPlacement ??
      placements.find((p) => hostById.get(p.hostId)?.online === true) ??
      placements[0];
    const iconRef = resolveIconRef(defaultPlacement, entry.placements);
    const singleHostOnline = hostById.get(placements[0].hostId)?.online ?? false;

    rows.push({
      kind: "project",
      key: `project:${entry.key}`,
      depth,
      entry: entry.key,
      group: groupId,
      name: entry.name,
      projectKind: entry.placements[0].kind,
      placements: entry.placements,
      defaultRef: defaultPlacement.ref,
      iconRef,
      count: entryCount,
      offline: placements.length === 1 && !singleHostOnline,
      hostScoped: false,
      collapsed: projectCollapsed,
      collapseKeys: projectCollapseKeys,
      state: projectCollapsed ? mostUrgentState(entryStates) : "none",
      selected: projectCollapsed && entrySelected,
    });

    if (projectCollapsed) return;

    if (placements.length >= 2) {
      for (const placement of placements) {
        const data = placementDataByKey.get(placement.key);
        if (!data) continue;
        const hostInfo = hostById.get(placement.hostId) ?? {
          label: placement.hostId,
          online: false,
        };
        const hostRowKey = `host:${placement.key}`;
        const hostCollapseKey = collapseKey(mode, hostRowKey);
        const hostCollapsed = collapsed.has(hostCollapseKey);
        const hostSelected =
          (active !== null && data.threadKeys.has(active)) ||
          (activeWorkspace !== null && data.emptyWorkspaceKeys.has(activeWorkspace));
        rows.push({
          kind: "host",
          key: hostRowKey,
          depth: depth + 1,
          entry: entry.key,
          group: groupId,
          placement,
          hostId: placement.hostId,
          label: hostInfo.label,
          online: hostInfo.online,
          collapsed: hostCollapsed,
          collapseKeys: [hostCollapseKey],
          state: hostCollapsed ? mostUrgentState(data.states) : "none",
          selected: hostCollapsed && hostSelected,
        });
        if (!hostCollapsed) {
          emitPlacementContents(data, depth + 2, entry.key, groupId);
        }
      }
    } else {
      const data = placementDataByKey.get(placements[0].key);
      if (data) {
        emitPlacementContents(data, depth + 1, entry.key, groupId);
      }
    }
  }

  const assignedEntries = new Set<string>();
  const groupedEntries: {
    id: string;
    name: string;
    color: GroupColor | null;
    icon: string | null;
    entries: ProjectEntry[];
  }[] = [];

  for (const group of layout.groups) {
    const entries: ProjectEntry[] = [];
    for (const placementKey of group.projects) {
      const entry = entryByPlacementKey.get(placementKey);
      if (entry && !assignedEntries.has(entry.key)) {
        assignedEntries.add(entry.key);
        entries.push(entry);
      }
    }
    groupedEntries.push({
      id: group.id,
      name: group.name,
      color: group.color ?? null,
      icon: group.icon ?? null,
      entries,
    });
  }

  const ungroupedSaved: ProjectEntry[] = [];
  for (const placementKey of layout.projects) {
    const entry = entryByPlacementKey.get(placementKey);
    if (entry && !assignedEntries.has(entry.key)) {
      assignedEntries.add(entry.key);
      ungroupedSaved.push(entry);
    }
  }
  const ungroupedRest = allEntries
    .filter((entry) => !assignedEntries.has(entry.key))
    .sort((a, b) => a.name.localeCompare(b.name) || compareKeys(a.key, b.key));
  const ungroupedEntries = [...ungroupedSaved, ...ungroupedRest];

  if (mode === "host") {
    const placementsByHost = new Map<string, PlacementData[]>();
    const seenHostIds = new Set<string>();

    const projectSequence = [
      ...groupedEntries.flatMap((group) => group.entries),
      ...ungroupedEntries,
    ];
    for (const entry of projectSequence) {
      if (hiddenEntryKeys.has(entry.key)) continue;
      for (const placement of entry.placements.filter(isPlacementShown)) {
        const data = placementDataByKey.get(placement.key);
        if (!data) continue;
        if (layout.hideEmptyProjects && isPlacementEmpty(data)) continue;
        seenHostIds.add(placement.hostId);
        const list = placementsByHost.get(placement.hostId);
        if (list) {
          list.push(data);
        } else {
          placementsByHost.set(placement.hostId, [data]);
        }
      }
    }

    for (const hostId of standaloneDataByHost.keys()) seenHostIds.add(hostId);

    const orderedHostIds = [
      ...new Set([...layout.hostOrder, ...hosts.map((host) => host.id), ...seenHostIds]),
    ].filter((hostId) => seenHostIds.has(hostId));

    for (const hostId of orderedHostIds) {
      const hostInfo = hostById.get(hostId) ?? { label: hostId, online: false };
      const hostPlacements = placementsByHost.get(hostId) ?? [];
      const hostStandalone = standaloneDataByHost.get(hostId);

      const hostStates: ThreadState[] = [];
      let hostCount = hostStandalone?.count ?? 0;
      let hostSelected =
        hostStandalone !== undefined &&
        ((active !== null && hostStandalone.standaloneThreadKeys.has(active)) ||
          (activeWorkspace !== null && hostStandalone.standaloneEmptyKeys.has(activeWorkspace)));
      if (hostStandalone) {
        for (const state of hostStandalone.standaloneStates) hostStates.push(state);
      }
      for (const data of hostPlacements) {
        hostCount += data.topLevelCount;
        for (const state of data.states) hostStates.push(state);
        if (
          (active !== null && data.threadKeys.has(active)) ||
          (activeWorkspace !== null && data.emptyWorkspaceKeys.has(activeWorkspace))
        ) {
          hostSelected = true;
        }
      }

      const sectionKey = `host_section:${hostId}`;
      const sectionCollapseKey = collapseKey(mode, sectionKey);
      const sectionCollapsed = collapsed.has(sectionCollapseKey);

      rows.push({
        kind: "host_section",
        key: sectionKey,
        depth: 0,
        entry: null,
        group: null,
        hostId,
        label: hostInfo.label,
        online: hostInfo.online,
        count: hostCount,
        collapsed: sectionCollapsed,
        collapseKeys: [sectionCollapseKey],
        state: sectionCollapsed ? mostUrgentState(hostStates) : "none",
        selected: sectionCollapsed && hostSelected,
        order: effectiveManual ? { list: "hosts", scope: "hosts", key: hostId } : null,
      });

      if (sectionCollapsed) continue;

      if (hostStandalone) {
        emitStandaloneSection(
          hostStandalone,
          1,
          `no_project:${hostId}`,
          `no_project:${hostId}`,
        );
      }

      for (const data of hostPlacements) {
        const placement = data.placement;
        const projCollapseKey = collapseKey(mode, placement.key);
        const projCollapsed = collapsed.has(projCollapseKey);
        const projSelected =
          (active !== null && data.threadKeys.has(active)) ||
          (activeWorkspace !== null && data.emptyWorkspaceKeys.has(activeWorkspace));
        rows.push({
          kind: "project",
          key: `project:${placement.key}`,
          depth: 1,
          entry: placement.key,
          group: null,
          name: placement.name,
          projectKind: placement.kind,
          placements: [placement],
          defaultRef: placement.ref,
          iconRef: resolveIconRef(placement, [placement]),
          count: data.topLevelCount,
          offline: false,
          hostScoped: true,
          collapsed: projCollapsed,
          collapseKeys: [projCollapseKey],
          state: projCollapsed ? mostUrgentState(data.states) : "none",
          selected: projCollapsed && projSelected,
        });
        if (!projCollapsed) {
          emitPlacementContents(data, 2, placement.key, null);
        }
      }
    }

    emitHiddenSection();
    return rows;
  }

  for (const group of groupedEntries) {
    const visibleEntries = group.entries.filter(isEntryShown);
    if (filter !== null && visibleEntries.length === 0) continue;
    const groupRowKey = `group:${group.id}`;
    const groupCollapseKey = collapseKey(mode, groupRowKey);
    const groupCollapsed = collapsed.has(groupCollapseKey);
    const groupStates: ThreadState[] = [];
    let groupSelected = false;
    let groupCount = 0;
    for (const entry of visibleEntries) {
      for (const placement of entry.placements) {
        const data = placementDataByKey.get(placement.key);
        if (!data) continue;
        groupCount += data.topLevelCount;
        for (const state of data.states) groupStates.push(state);
        if (
          (active !== null && data.threadKeys.has(active)) ||
          (activeWorkspace !== null && data.emptyWorkspaceKeys.has(activeWorkspace))
        ) {
          groupSelected = true;
        }
      }
    }
    rows.push({
      kind: "group",
      key: groupRowKey,
      depth: 0,
      entry: null,
      group: group.id,
      groupId: group.id,
      name: group.name,
      color: group.color,
      icon: group.icon,
      count: groupCount,
      collapsed: groupCollapsed,
      collapseKeys: [groupCollapseKey],
      state: groupCollapsed ? mostUrgentState(groupStates) : "none",
      selected: groupCollapsed && groupSelected,
    });
    if (!groupCollapsed) {
      for (const entry of visibleEntries) {
        emitEntry(entry, 1, group.id);
      }
    }
  }

  for (const entry of ungroupedEntries.filter(isEntryShown)) {
    emitEntry(entry, 0, null);
  }

  emitHiddenSection();
  return rows;
}
