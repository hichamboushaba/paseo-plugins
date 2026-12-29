import {
  DEFAULT_LAYOUT,
  type GroupBy,
  type GroupColor,
  type Layout,
  type LayoutDensity,
  type LayoutSort,
  type ProjectGroup,
} from "../../shared/layout.js";

const COLLAPSE_MODE_PREFIXES = ["status/", "host/", "recent/"] as const;

export function collapseKey(groupBy: GroupBy, rawKey: string): string {
  return groupBy === "project" ? rawKey : `${groupBy}/${rawKey}`;
}

function stripCollapsePrefix(key: string): string {
  for (const prefix of COLLAPSE_MODE_PREFIXES) {
    if (key.startsWith(prefix)) return key.slice(prefix.length);
  }
  return key;
}

export type ManualOrderList = "workspaces" | "threads" | "hosts";

const ORDER_LIST_FIELD: Record<ManualOrderList, "workspaceOrder" | "threadOrder" | "hostOrder"> = {
  workspaces: "workspaceOrder",
  threads: "threadOrder",
  hosts: "hostOrder",
};

export type LayoutEdit = (layout: Layout) => Layout;

export type ProjectMoveTarget =
  | { groupId: string | null }
  | { groupId: string | null; anchorPlacements: readonly string[]; after: boolean };

export type LayoutReadResult =
  | { status: "ready"; values: Layout; revision: string }
  | { status: "invalid"; revision: string; error: string }
  | { status: "error"; error: string };

export type LayoutWriteResult =
  | { status: "saved"; values: Layout; revision: string }
  | { status: "conflict"; error: string }
  | { status: "invalid"; error: string }
  | { status: "error"; error: string };

export interface LayoutSaverOptions {
  initial?: { values: Layout; revision: string | null };
  read: () => Promise<LayoutReadResult>;
  write: (revision: string, values: Layout) => Promise<LayoutWriteResult>;
  onUpdate: (state: { values: Layout; revision: string | null }) => void;
  onError: (error: string) => void;
}

export interface LayoutSaver {
  setSaved(values: Layout, revision: string | null): void;
  edit(edit: LayoutEdit): Promise<void>;
  getDisplayed(): Layout;
}

function uniqueKeys(keys: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const key of keys) {
    if (!seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

function insertPlacements(
  list: readonly string[],
  keys: readonly string[],
  anchorPlacements?: readonly string[],
  after = false,
): string[] {
  if (!anchorPlacements || anchorPlacements.length === 0) {
    return [...list, ...keys];
  }
  const anchors = new Set(anchorPlacements);
  let insertAt = -1;
  if (after) {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      if (anchors.has(list[i])) {
        insertAt = i + 1;
        break;
      }
    }
  } else {
    for (let i = 0; i < list.length; i += 1) {
      if (anchors.has(list[i])) {
        insertAt = i;
        break;
      }
    }
  }
  if (insertAt === -1) {
    return [...list, ...keys];
  }
  return [...list.slice(0, insertAt), ...keys, ...list.slice(insertAt)];
}

export function setGroupBy(layout: Layout, groupBy: GroupBy): Layout {
  if (layout.groupBy === groupBy) return layout;
  return { ...layout, groupBy };
}

export function setSort(layout: Layout, sort: LayoutSort): Layout {
  if (layout.sort === sort) return layout;
  return { ...layout, sort };
}

export function setUnreadFirst(layout: Layout, value: boolean): Layout {
  if (layout.unreadFirst === value) return layout;
  return { ...layout, unreadFirst: value };
}

export function setHideEmptyProjects(layout: Layout, value: boolean): Layout {
  if (layout.hideEmptyProjects === value) return layout;
  return { ...layout, hideEmptyProjects: value };
}

export function hideProject(layout: Layout, placementKeys: readonly string[]): Layout {
  const targets = uniqueKeys(placementKeys);
  if (targets.length === 0) return layout;
  const existing = new Set(layout.hiddenProjects);
  const toAdd = targets.filter((key) => !existing.has(key));
  if (toAdd.length === 0) return layout;
  return { ...layout, hiddenProjects: [...layout.hiddenProjects, ...toAdd] };
}

export function unhideProject(layout: Layout, placementKeys: readonly string[]): Layout {
  if (placementKeys.length === 0 || layout.hiddenProjects.length === 0) return layout;
  const targetSet = new Set(placementKeys);
  const next = layout.hiddenProjects.filter((key) => !targetSet.has(key));
  if (next.length === layout.hiddenProjects.length) return layout;
  return { ...layout, hiddenProjects: next };
}

export function unhideAllProjects(layout: Layout): Layout {
  if (layout.hiddenProjects.length === 0) return layout;
  return { ...layout, hiddenProjects: [] };
}

export function setDensity(layout: Layout, density: LayoutDensity): Layout {
  if (layout.density === density) return layout;
  return { ...layout, density };
}

export function setShowActivityTime(layout: Layout, value: boolean): Layout {
  if (layout.showActivityTime === value) return layout;
  return { ...layout, showActivityTime: value };
}

export function setShowDiffStats(layout: Layout, value: boolean): Layout {
  if (layout.showDiffStats === value) return layout;
  return { ...layout, showDiffStats: value };
}

export function setShowProjectIcons(layout: Layout, value: boolean): Layout {
  if (layout.showProjectIcons === value) return layout;
  return { ...layout, showProjectIcons: value };
}

export function setShowSearch(layout: Layout, value: boolean): Layout {
  if (layout.showSearch === value) return layout;
  return { ...layout, showSearch: value };
}

export type DisplayBooleanKey =
  | "unreadFirst"
  | "hideEmptyProjects"
  | "showActivityTime"
  | "showDiffStats"
  | "showProjectIcons"
  | "showSearch"
  | "showBranches"
  | "showAttentionFilters"
  | "foldEmptyWorkspaces"
  | "colorProviderIcons"
  | "showHeadingCounts"
  | "showIndentGuides"
  | "showPullRequests"
  | "showPrChecks"
  | "showPrReview"
  | "showPrConflicts";

const DISPLAY_BOOLEAN_KEYS: readonly DisplayBooleanKey[] = [
  "unreadFirst",
  "hideEmptyProjects",
  "showActivityTime",
  "showDiffStats",
  "showProjectIcons",
  "showSearch",
  "showBranches",
  "showAttentionFilters",
  "foldEmptyWorkspaces",
  "colorProviderIcons",
  "showHeadingCounts",
  "showIndentGuides",
  "showPullRequests",
  "showPrChecks",
  "showPrReview",
  "showPrConflicts",
];

export function setDisplayOption<K extends DisplayBooleanKey>(
  layout: Layout,
  key: K,
  value: boolean,
): Layout {
  if (layout[key] === value) return layout;
  return { ...layout, [key]: value };
}

export function setShowAttentionFilters(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showAttentionFilters", value);
}

export function setFoldEmptyWorkspaces(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "foldEmptyWorkspaces", value);
}

export function setColorProviderIcons(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "colorProviderIcons", value);
}

export function setShowHeadingCounts(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showHeadingCounts", value);
}

export function setShowIndentGuides(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showIndentGuides", value);
}

export function setShowPullRequests(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showPullRequests", value);
}

export function setShowPrChecks(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showPrChecks", value);
}

export function setShowPrReview(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showPrReview", value);
}

export function setShowPrConflicts(layout: Layout, value: boolean): Layout {
  return setDisplayOption(layout, "showPrConflicts", value);
}

export function isDefaultDisplayOptions(layout: Layout): boolean {
  if (
    layout.groupBy !== DEFAULT_LAYOUT.groupBy ||
    layout.sort !== DEFAULT_LAYOUT.sort ||
    layout.density !== DEFAULT_LAYOUT.density
  ) {
    return false;
  }
  for (const key of DISPLAY_BOOLEAN_KEYS) {
    if (layout[key] !== DEFAULT_LAYOUT[key]) return false;
  }
  return true;
}

export function resetDisplayOptions(layout: Layout): Layout {
  if (isDefaultDisplayOptions(layout)) return layout;
  return {
    ...layout,
    groupBy: DEFAULT_LAYOUT.groupBy,
    sort: DEFAULT_LAYOUT.sort,
    density: DEFAULT_LAYOUT.density,
    unreadFirst: DEFAULT_LAYOUT.unreadFirst,
    hideEmptyProjects: DEFAULT_LAYOUT.hideEmptyProjects,
    showActivityTime: DEFAULT_LAYOUT.showActivityTime,
    showDiffStats: DEFAULT_LAYOUT.showDiffStats,
    showProjectIcons: DEFAULT_LAYOUT.showProjectIcons,
    showSearch: DEFAULT_LAYOUT.showSearch,
    showBranches: DEFAULT_LAYOUT.showBranches,
    showAttentionFilters: DEFAULT_LAYOUT.showAttentionFilters,
    foldEmptyWorkspaces: DEFAULT_LAYOUT.foldEmptyWorkspaces,
    colorProviderIcons: DEFAULT_LAYOUT.colorProviderIcons,
    showHeadingCounts: DEFAULT_LAYOUT.showHeadingCounts,
    showIndentGuides: DEFAULT_LAYOUT.showIndentGuides,
    showPullRequests: DEFAULT_LAYOUT.showPullRequests,
    showPrChecks: DEFAULT_LAYOUT.showPrChecks,
    showPrReview: DEFAULT_LAYOUT.showPrReview,
    showPrConflicts: DEFAULT_LAYOUT.showPrConflicts,
  };
}

export function setShowBranches(layout: Layout, enabled: boolean): Layout {
  if (layout.showBranches === enabled) return layout;
  return { ...layout, showBranches: enabled };
}

export function setThreadFolded(layout: Layout, threadKey: string, folded: boolean): Layout {
  if (folded) {
    if (layout.foldedThreads.includes(threadKey)) return layout;
    return { ...layout, foldedThreads: [...layout.foldedThreads, threadKey] };
  }
  const next = layout.foldedThreads.filter((key) => key !== threadKey);
  if (next.length === layout.foldedThreads.length) return layout;
  return { ...layout, foldedThreads: next };
}

export function removeFoldedThreads(layout: Layout, threadKeys: readonly string[]): Layout {
  if (threadKeys.length === 0 || layout.foldedThreads.length === 0) return layout;
  const targetSet = new Set(threadKeys);
  const next = layout.foldedThreads.filter((key) => !targetSet.has(key));
  if (next.length === layout.foldedThreads.length) return layout;
  return { ...layout, foldedThreads: next };
}

export function removeFromOrder(
  layout: Layout,
  workspaceKeys: readonly string[],
  threadKeys: readonly string[],
): Layout {
  let workspaceOrder = layout.workspaceOrder;
  if (workspaceKeys.length > 0 && layout.workspaceOrder.length > 0) {
    const wsSet = new Set(workspaceKeys);
    const next = layout.workspaceOrder.filter((key) => !wsSet.has(key));
    if (next.length !== layout.workspaceOrder.length) workspaceOrder = next;
  }
  let threadOrder = layout.threadOrder;
  if (threadKeys.length > 0 && layout.threadOrder.length > 0) {
    const threadSet = new Set(threadKeys);
    const next = layout.threadOrder.filter((key) => !threadSet.has(key));
    if (next.length !== layout.threadOrder.length) threadOrder = next;
  }
  if (workspaceOrder === layout.workspaceOrder && threadOrder === layout.threadOrder) {
    return layout;
  }
  return { ...layout, workspaceOrder, threadOrder };
}

export function moveInOrder(
  layout: Layout,
  list: ManualOrderList,
  key: string,
  anchorKey: string,
  after: boolean,
  scopeKeys: readonly string[],
): Layout {
  if (key === anchorKey) return layout;
  const ordered = scopeKeys.filter((candidate) => candidate !== key);
  if (!ordered.includes(anchorKey) || !scopeKeys.includes(key)) return layout;
  const anchorIndex = ordered.indexOf(anchorKey);
  const insertAt = after ? anchorIndex + 1 : anchorIndex;
  const nextScope = [...ordered.slice(0, insertAt), key, ...ordered.slice(insertAt)];

  const field = ORDER_LIST_FIELD[list];
  const scopeSet = new Set(scopeKeys);
  const rest = layout[field].filter((candidate) => !scopeSet.has(candidate));
  const next = [...rest, ...nextScope];
  if (next.length === layout[field].length && next.every((val, i) => val === layout[field][i])) {
    return layout;
  }
  return { ...layout, [field]: next };
}

export function stepInOrder(
  layout: Layout,
  list: ManualOrderList,
  key: string,
  direction: "up" | "down",
  scopeKeys: readonly string[],
): Layout {
  const index = scopeKeys.indexOf(key);
  if (index === -1) return layout;
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= scopeKeys.length) return layout;
  return moveInOrder(layout, list, key, scopeKeys[targetIndex], direction === "down", scopeKeys);
}

export function removeProjectFromLayout(
  layout: Layout,
  placementKeys: readonly string[],
  extraThreadKeys?: readonly string[],
  workspaceKeys?: readonly string[],
): Layout {
  const placements = new Set(placementKeys);
  const collapsedTargets = new Set<string>();
  for (const key of placements) {
    collapsedTargets.add(key);
    collapsedTargets.add(`host:${key}`);
  }
  const workspacePrefixes =
    workspaceKeys && workspaceKeys.length > 0
      ? workspaceKeys.map((wsKey) => `workspace:${wsKey}`)
      : [];
  const threadTargets =
    extraThreadKeys && extraThreadKeys.length > 0 ? new Set(extraThreadKeys) : null;

  let changed = false;

  const groups = layout.groups.map((group) => {
    const nextProjects = group.projects.filter((key) => !placements.has(key));
    if (nextProjects.length === group.projects.length) return group;
    changed = true;
    return { ...group, projects: nextProjects };
  });

  const projects = layout.projects.filter((key) => !placements.has(key));
  if (projects.length !== layout.projects.length) changed = true;

  const hiddenProjects = layout.hiddenProjects.filter((key) => !placements.has(key));
  if (hiddenProjects.length !== layout.hiddenProjects.length) changed = true;

  const collapsed = layout.collapsed.filter((key) => {
    const raw = stripCollapsePrefix(key);
    if (collapsedTargets.has(raw)) return false;
    for (const prefix of workspacePrefixes) {
      if (raw === prefix || raw.startsWith(`${prefix}@`)) return false;
    }
    return true;
  });
  if (collapsed.length !== layout.collapsed.length) changed = true;

  let pins = layout.pins;
  let foldedThreads = layout.foldedThreads;
  if (threadTargets) {
    const nextPins = layout.pins.filter((key) => !threadTargets.has(key));
    if (nextPins.length !== layout.pins.length) {
      pins = nextPins;
      changed = true;
    }
    const nextFolded = layout.foldedThreads.filter((key) => !threadTargets.has(key));
    if (nextFolded.length !== layout.foldedThreads.length) {
      foldedThreads = nextFolded;
      changed = true;
    }
  }

  const orderCleaned = removeFromOrder(
    layout,
    workspaceKeys ?? [],
    extraThreadKeys ?? [],
  );
  if (orderCleaned !== layout) changed = true;

  if (!changed) return layout;
  return {
    ...layout,
    groups,
    projects,
    hiddenProjects,
    collapsed,
    pins,
    foldedThreads,
    workspaceOrder: orderCleaned.workspaceOrder,
    threadOrder: orderCleaned.threadOrder,
  };
}

export function setCollapsed(
  layout: Layout,
  keys: readonly string[],
  collapsed: boolean,
): Layout {
  const targets = uniqueKeys(keys);
  if (targets.length === 0) return layout;
  if (collapsed) {
    const existing = new Set(layout.collapsed);
    const toAdd = targets.filter((key) => !existing.has(key));
    if (toAdd.length === 0) return layout;
    return { ...layout, collapsed: [...layout.collapsed, ...toAdd] };
  }
  const targetSet = new Set(targets);
  const next = layout.collapsed.filter((key) => !targetSet.has(key));
  if (next.length === layout.collapsed.length) return layout;
  return { ...layout, collapsed: next };
}

export function collapseAll(layout: Layout, keys: readonly string[]): Layout {
  return setCollapsed(layout, keys, true);
}

export function expandAll(layout: Layout, groupBy: GroupBy = layout.groupBy): Layout {
  const next = layout.collapsed.filter(
    (key) => key !== collapseKey(groupBy, stripCollapsePrefix(key)),
  );
  if (next.length === layout.collapsed.length) return layout;
  return { ...layout, collapsed: next };
}

export interface GroupAppearance {
  color?: GroupColor | null;
  icon?: string | null;
}

export function createGroup(
  layout: Layout,
  id: string,
  name: string,
  appearance?: GroupAppearance,
): Layout {
  const nextGroup: ProjectGroup = {
    id,
    name,
    projects: [],
    ...(appearance?.color !== undefined ? { color: appearance.color } : {}),
    ...(appearance?.icon !== undefined ? { icon: appearance.icon } : {}),
  };
  return { ...layout, groups: [...layout.groups, nextGroup] };
}

export interface GroupPatch {
  name?: string;
  color?: GroupColor | null;
  icon?: string | null;
}

export function updateGroup(layout: Layout, id: string, patch: GroupPatch): Layout {
  let changed = false;
  const groups = layout.groups.map((group) => {
    if (group.id !== id) return group;
    const nextName = patch.name !== undefined ? patch.name : group.name;
    const nextColor = patch.color !== undefined ? patch.color : group.color;
    const nextIcon = patch.icon !== undefined ? patch.icon : group.icon;
    if (nextName === group.name && nextColor === group.color && nextIcon === group.icon) {
      return group;
    }
    changed = true;
    const updated: ProjectGroup = {
      id: group.id,
      name: nextName,
      projects: group.projects,
      ...(nextColor !== undefined ? { color: nextColor } : {}),
      ...(nextIcon !== undefined ? { icon: nextIcon } : {}),
    };
    return updated;
  });
  return changed ? { ...layout, groups } : layout;
}

export function renameGroup(layout: Layout, id: string, name: string): Layout {
  return updateGroup(layout, id, { name });
}

export function deleteGroup(layout: Layout, id: string): Layout {
  const groups = layout.groups.filter((group) => group.id !== id);
  if (groups.length === layout.groups.length) return layout;
  return { ...layout, groups };
}

export function moveGroup(
  layout: Layout,
  groupId: string,
  targetGroupId: string,
  after: boolean,
): Layout {
  if (groupId === targetGroupId) return layout;
  const moving = layout.groups.find((group) => group.id === groupId);
  if (!moving) return layout;
  const rest = layout.groups.filter((group) => group.id !== groupId);
  const targetIndex = rest.findIndex((group) => group.id === targetGroupId);
  if (targetIndex === -1) return layout;
  const insertAt = after ? targetIndex + 1 : targetIndex;
  return {
    ...layout,
    groups: [...rest.slice(0, insertAt), moving, ...rest.slice(insertAt)],
  };
}

export function stepGroup(layout: Layout, groupId: string, direction: "up" | "down"): Layout {
  const index = layout.groups.findIndex((group) => group.id === groupId);
  if (index === -1) return layout;
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= layout.groups.length) return layout;
  return moveGroup(layout, groupId, layout.groups[targetIndex].id, direction === "down");
}

export function moveProject(
  layout: Layout,
  placementKeys: readonly string[],
  target: ProjectMoveTarget,
  shownUngroupedPlacements: readonly string[] = [],
): Layout {
  const moving = uniqueKeys(placementKeys);
  if (moving.length === 0) return layout;
  const movingSet = new Set(moving);

  if (
    "anchorPlacements" in target &&
    target.anchorPlacements.some((key) => movingSet.has(key))
  ) {
    return layout;
  }

  if (target.groupId !== null && !layout.groups.some((group) => group.id === target.groupId)) {
    return layout;
  }

  const groupedKeys = new Set<string>();
  for (const group of layout.groups) {
    for (const key of group.projects) groupedKeys.add(key);
  }
  const movingFromUngrouped = moving.some((key) => !groupedKeys.has(key));
  const shouldSeedUngrouped = target.groupId === null || movingFromUngrouped;

  let ungrouped = [...layout.projects];
  if (shouldSeedUngrouped && shownUngroupedPlacements.length > 0) {
    const existing = new Set(ungrouped);
    for (const key of shownUngroupedPlacements) {
      if (!existing.has(key) && !groupedKeys.has(key)) {
        existing.add(key);
        ungrouped.push(key);
      }
    }
  }

  const anchorPlacements = "anchorPlacements" in target ? target.anchorPlacements : undefined;
  const after = "anchorPlacements" in target ? target.after : false;

  const groups = layout.groups.map((group) => {
    const stripped = group.projects.filter((key) => !movingSet.has(key));
    if (group.id === target.groupId) {
      return { ...group, projects: insertPlacements(stripped, moving, anchorPlacements, after) };
    }
    return stripped.length === group.projects.length ? group : { ...group, projects: stripped };
  });

  const strippedUngrouped = ungrouped.filter((key) => !movingSet.has(key));
  const projects =
    target.groupId === null
      ? insertPlacements(strippedUngrouped, moving, anchorPlacements, after)
      : strippedUngrouped;

  return { ...layout, groups, projects };
}

export function stepProject(
  layout: Layout,
  placementKeys: readonly string[],
  direction: "up" | "down",
  sectionEntries: readonly (readonly string[])[],
  shownUngroupedPlacements: readonly string[] = [],
): Layout {
  const movingSet = new Set(placementKeys);
  const index = sectionEntries.findIndex((entry) => entry.some((key) => movingSet.has(key)));
  if (index === -1) return layout;
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= sectionEntries.length) return layout;

  const ownerGroup = layout.groups.find((group) =>
    group.projects.some((key) => movingSet.has(key)),
  );
  return moveProject(
    layout,
    placementKeys,
    {
      groupId: ownerGroup ? ownerGroup.id : null,
      anchorPlacements: sectionEntries[targetIndex],
      after: direction === "down",
    },
    shownUngroupedPlacements,
  );
}

export function pinThread(layout: Layout, threadKey: string, index?: number): Layout {
  const rest = layout.pins.filter((key) => key !== threadKey);
  if (index === undefined) {
    return { ...layout, pins: [...rest, threadKey] };
  }
  const insertAt = Math.max(0, Math.min(index, rest.length));
  return {
    ...layout,
    pins: [...rest.slice(0, insertAt), threadKey, ...rest.slice(insertAt)],
  };
}

export function unpinThread(layout: Layout, threadKey: string): Layout {
  const pins = layout.pins.filter((key) => key !== threadKey);
  if (pins.length === layout.pins.length) return layout;
  return { ...layout, pins };
}

export function movePin(
  layout: Layout,
  threadKey: string,
  targetThreadKey: string,
  after: boolean,
): Layout {
  if (threadKey === targetThreadKey) return layout;
  const rest = layout.pins.filter((key) => key !== threadKey);
  const targetIndex = rest.indexOf(targetThreadKey);
  if (targetIndex === -1) return layout;
  const insertAt = after ? targetIndex + 1 : targetIndex;
  return {
    ...layout,
    pins: [...rest.slice(0, insertAt), threadKey, ...rest.slice(insertAt)],
  };
}

export function stepPin(
  layout: Layout,
  threadKey: string,
  direction: "up" | "down",
  visiblePinnedKeys?: readonly string[],
): Layout {
  const keys = visiblePinnedKeys ?? layout.pins;
  const index = keys.indexOf(threadKey);
  if (index === -1) return layout;
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (targetIndex < 0 || targetIndex >= keys.length) return layout;
  return movePin(layout, threadKey, keys[targetIndex], direction === "down");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createLayoutSaver(options: LayoutSaverOptions): LayoutSaver {
  let saved: { values: Layout; revision: string | null } = options.initial ?? {
    values: DEFAULT_LAYOUT,
    revision: null,
  };
  let needsRead = saved.revision === null;
  const queue: LayoutEdit[] = [];
  let activeFlush: Promise<void> | null = null;
  let isFlushing = false;
  let savedVersion = 0;
  let pendingRemote: { values: Layout; revision: string | null; version: number } | null = null;

  function computeDisplayed(): Layout {
    let current = saved.values;
    for (const edit of queue) {
      current = edit(current);
    }
    return current;
  }

  function emit(): void {
    options.onUpdate({ values: computeDisplayed(), revision: saved.revision });
  }

  async function flush(): Promise<void> {
    isFlushing = true;
    try {
      while (queue.length > 0) {
        if (needsRead || saved.revision === null) {
          let readResult: LayoutReadResult;
          try {
            readResult = await options.read();
          } catch (error) {
            queue.shift();
            emit();
            options.onError(errorMessage(error));
            continue;
          }
          if (readResult.status !== "ready") {
            queue.shift();
            emit();
            options.onError(readResult.error);
            continue;
          }
          saved = { values: readResult.values, revision: readResult.revision };
          savedVersion += 1;
          needsRead = false;
          emit();
        }

        const revision = saved.revision;
        if (revision === null) {
          needsRead = true;
          continue;
        }

        const currentEdit = queue[0];
        const next = currentEdit(saved.values);
        if (next === saved.values) {
          queue.shift();
          emit();
          continue;
        }

        let writeResult: LayoutWriteResult;
        try {
          writeResult = await options.write(revision, next);
        } catch (error) {
          queue.shift();
          emit();
          options.onError(errorMessage(error));
          continue;
        }

        if (writeResult.status === "saved") {
          queue.shift();
          saved = { values: writeResult.values, revision: writeResult.revision };
          savedVersion += 1;
          emit();
          continue;
        }

        if (writeResult.status === "conflict") {
          needsRead = true;
          continue;
        }

        queue.shift();
        emit();
        options.onError(writeResult.error);
      }
    } finally {
      isFlushing = false;
      const remote = pendingRemote;
      pendingRemote = null;
      if (remote && remote.version === savedVersion) {
        saved = { values: remote.values, revision: remote.revision };
        needsRead = remote.revision === null;
        emit();
      }
    }
  }

  return {
    setSaved(values, revision) {
      if (isFlushing) {
        pendingRemote = { values, revision, version: savedVersion };
        return;
      }
      if (saved.revision === revision && saved.values === values) {
        return;
      }
      saved = { values, revision };
      needsRead = revision === null;
      emit();
    },
    edit(edit) {
      queue.push(edit);
      emit();
      if (!activeFlush) {
        activeFlush = flush().finally(() => {
          activeFlush = null;
        });
      }
      return activeFlush;
    },
    getDisplayed: computeDisplayed,
  };
}
