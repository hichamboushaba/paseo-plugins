import type { PluginTheme } from "@getpaseo/plugin";
import {
  openExternalUrl,
  useActionHandler,
  usePaseo,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import {
  FlatList,
  Icon,
  Loading,
  copyText,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type FlatList as NativeFlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  type GroupBy,
  type LayoutDensity,
  type LayoutSort,
} from "../shared/layout.js";
import {
  archiveThread,
  archiveWorkspace,
  clearThreadAttention,
  clearWorkspaceAttention,
  markWorkspaceUnread,
  removeProject,
  renameProject,
  renameThread,
  renameWorkspace,
  startNewThreadForProject,
  startNewThreadInWorkspace,
} from "./actions.js";
import { AttentionFilterBar } from "./attention-filter.js";
import { BulkArchiveModal } from "./bulk-archive.js";
import {
  DesktopDialogHost,
  type ArchivePromptDecision,
  type DialogState,
} from "./dialogs.js";
import { DisplayOptionsBody, GROUP_BY_LABELS } from "./display-options.js";
import { FilterBar, FilterPanelBody } from "./filter-panel.js";
import type { GroupEditorValue } from "./group-editor.js";
import { useHostData } from "./host-data.js";
import { JumpToActivePill, type JumpDirection } from "./jump-to-active.js";
import {
  collectCascadeArchivedKeys,
  getArchiveDecision,
  getMenuItems,
  getRowReadState,
  type GetMenuItemsOptions,
} from "./menu-items.js";
import { RowMenu, type MenuState } from "./menu.js";
import {
  buildItemLayouts,
  FOOTER_HEIGHT,
  getFontSizes,
  headerHeight,
  ICON_SLOT_WIDTH,
  LIST_PADDING_TOP,
  ROW_PADDING_RIGHT,
  rowBranch,
  rowDiffStat,
  sectionTopGap,
  type FontSizes,
  type ItemLayouts,
} from "./metrics.js";
import {
  computeAttentionCounts,
  filterRowsForAttention,
  type AttentionFilter,
} from "./model/attention-filter.js";
import { buildBulkArchiveItems } from "./model/bulk-archive.js";
import {
  EMPTY_FILTER,
  filterLabel,
  getFilterOptions,
  resolveFilter,
  toggleFilterOption,
  type SidebarFilter,
} from "./model/filter.js";
import {
  FOOTER_TARGET,
  getOrderScopeKeys,
  PIN_BAR_TARGET,
  resolveDrop,
  type DropIndicator,
} from "./model/drop.js";
import {
  collapseAll,
  createGroup,
  deleteGroup,
  expandAll,
  hideProject,
  moveProject,
  pinThread,
  removeProjectFromLayout,
  renameGroup,
  resetDisplayOptions,
  setCollapsed,
  setDensity,
  setDisplayOption,
  setGroupBy,
  setShowSearch,
  setSort,
  setThreadFolded,
  stepGroup,
  stepInOrder,
  stepPin,
  stepProject,
  unhideAllProjects,
  unhideProject,
  unpinThread,
  updateGroup,
  type DisplayBooleanKey,
} from "./model/layout.js";
import { buildRemoveProjectInfo, type RemoveProjectInfo } from "./model/project-ops.js";
import { pickAdjacentThread, pickNextAttentionThread } from "./model/navigation.js";
import { buildRows, getHiddenKeysForWorkspace, getHiddenProjects } from "./model/rows.js";
import { filterRowsForSearch } from "./model/search.js";
import { nestThreads, threadState } from "./model/threads.js";
import type {
  BuildRowsInput,
  HeldReadStatus,
  Project,
  Row,
  Thread,
  ThreadState,
  Workspace,
} from "./model/types.js";
import { OptionsPopover, type PopoverAnchor } from "./options-popover.js";
import { SidebarRowItem } from "./rows.js";
import { SearchBox } from "./search-box.js";
import {
  ACTION_FOCUS_SEARCH,
  ACTION_NEXT_ATTENTION,
  ACTION_NEXT_THREAD,
  ACTION_PREV_THREAD,
} from "./shortcuts.js";
import { useSidebarSnapshots, useWorkspaceDiffStats } from "./snapshots.js";
import { useMinuteNow } from "./time.js";
import { useLayout } from "./use-layout.js";
import {
  attachContextMenuHandler,
  attachListHandlers,
  registerRowElement,
} from "./web.js";

const IS_WEB = Platform.OS === "web";
const RENAME_TIMEOUT_MS = 10_000;
const REMOVE_PROJECT_TIMEOUT_MS = 60_000;
const THREAD_START_CLOCK_SKEW_MS = 2_000;

function computeOffscreen(
  rowIndex: number,
  layouts: ItemLayouts,
  scrollY: number,
  viewportHeight: number,
): "above" | "below" | null {
  if (rowIndex < 0 || viewportHeight <= 0) return null;
  const offset = layouts.offsets[rowIndex] ?? 0;
  const length = layouts.lengths[rowIndex] ?? 0;
  const center = offset + length / 2;
  if (center < scrollY) return "above";
  if (center > scrollY + viewportHeight) return "below";
  return null;
}

function findActiveRowIndex(
  rows: readonly Row[],
  activeKey: string | null,
  activeWorkspaceKey: string | null,
): number {
  if (activeKey !== null) {
    return rows.findIndex((row) => row.kind === "thread" && row.thread.key === activeKey);
  }
  if (activeWorkspaceKey !== null) {
    return rows.findIndex(
      (row) => row.kind === "workspace" && row.empty && row.workspace.key === activeWorkspaceKey,
    );
  }
  return -1;
}

function makeGroupId(): string {
  return `g_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function collectParentThreadKeys(threadKey: string, threads: readonly Thread[]): string[] {
  const byKey = new Map<string, Thread>();
  for (const thread of threads) {
    if (!thread.background) {
      byKey.set(thread.key, thread);
    }
  }
  const parents: string[] = [];
  const visited = new Set<string>([threadKey]);
  let current = byKey.get(threadKey);
  while (current && current.parentKey !== null) {
    const parentKey = current.parentKey;
    if (visited.has(parentKey)) break;
    visited.add(parentKey);
    const parent = byKey.get(parentKey);
    if (!parent) break;
    parents.push(parentKey);
    current = parent;
  }
  return parents;
}

function getRowLabel(
  row: Row,
  pendingTitles: Readonly<Record<string, string>>,
  pendingProjectNames?: Readonly<Record<string, string>>,
): string {
  switch (row.kind) {
    case "thread":
      return pendingTitles[row.thread.key] ?? row.title;
    case "project": {
      if (pendingProjectNames) {
        for (const placement of row.placements) {
          const pending = pendingProjectNames[placement.key];
          if (pending !== undefined) return pending;
        }
      }
      return row.name;
    }
    case "group":
    case "workspace":
      return row.name;
    case "host":
      return row.label;
    case "pinned":
      return "Pinned";
    case "no_project":
      return "No project";
    case "status_section":
    case "host_section":
      return row.label;
    case "divider":
      return "";
    case "fold":
      return row.label;
    case "empty_fold":
      return `${row.count} ${row.count === 1 ? "empty workspace" : "empty workspaces"}`;
    case "hidden_section":
      return "Hidden";
    case "hidden_project":
      return row.name;
  }
}

function HeaderIconButton({
  iconName,
  label,
  color,
  activeColor,
  hoverBg,
  active,
  disabled,
  compact,
  onPress,
}: {
  iconName: string;
  label: string;
  color: string;
  activeColor: string;
  hoverBg: string;
  active?: boolean;
  disabled?: boolean;
  compact: boolean;
  onPress: (x?: number, y?: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={compact ? 6 : 2}
      onPress={(event) => {
        if (disabled) return;
        const native = (event as { nativeEvent?: { pageX?: number; pageY?: number } })?.nativeEvent;
        onPress(native?.pageX, native?.pageY);
      }}
      onHoverIn={IS_WEB && !compact && !disabled ? () => setHovered(true) : undefined}
      onHoverOut={IS_WEB && !compact && !disabled ? () => setHovered(false) : undefined}
      style={[
        styles.headerButton,
        compact ? styles.headerButtonCompact : undefined,
        disabled ? styles.headerButtonDisabled : undefined,
        !disabled && (active || hovered) ? { backgroundColor: hoverBg } : undefined,
      ]}
    >
      <Icon name={iconName} size={16} color={active && !disabled ? activeColor : color} />
    </Pressable>
  );
}

function GroupByPill({
  label,
  compact,
  theme,
  fontSizes,
  onPress,
}: {
  label: string;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (x?: number, y?: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Grouped by ${label}. Open display options`}
      hitSlop={compact ? 10 : 2}
      onPress={(event) => onPress(event.nativeEvent?.pageX, event.nativeEvent?.pageY)}
      onHoverIn={IS_WEB && !compact ? () => setHovered(true) : undefined}
      onHoverOut={IS_WEB && !compact ? () => setHovered(false) : undefined}
      style={[
        styles.groupByPill,
        compact ? styles.groupByPillCompact : undefined,
        { borderColor: theme.colors.border, backgroundColor: theme.colors.surface2 },
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          color: hovered ? theme.colors.foreground : theme.colors.foregroundMuted,
          fontSize: compact ? Math.round(12 * (fontSizes.base / 14)) : fontSizes.xs,
          fontWeight: "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** Outlives a closed sidebar, but not an app restart. */
let sessionFilter = EMPTY_FILTER;

export function ThreadlineView(view: PluginSidebarViewProps) {
  const { navigation, dismiss } = view;
  const themeKey = JSON.stringify(view.theme);
  const theme = useMemo(() => view.theme, [themeKey]);
  const fontSizes = useMemo(() => getFontSizes(theme), [theme]);
  const compact = view.layout.compact;

  const paseo = usePaseo();
  const toast = useToast();
  const { layout, loading, error, edit, reload } = useLayout();
  const { threads: rawThreads, workspaces, projects, hosts } = useSidebarSnapshots();
  const { pullRequests, projectKeys, agentRuntime, gitStatus } = useHostData(hosts);
  const threads = useMemo(() => {
    if (Object.keys(agentRuntime).length === 0) return rawThreads;
    let changed = false;
    const next = rawThreads.map((thread) => {
      const overlay = agentRuntime[thread.key];
      if (!overlay) return thread;
      changed = true;
      return {
        ...thread,
        hasPendingPermission: overlay.hasPendingPermission,
        waitingOn: overlay.waitingOn,
      };
    });
    return changed ? next : rawThreads;
  }, [rawThreads, agentRuntime]);
  const diffStats = useWorkspaceDiffStats(layout.showDiffStats);
  const minuteNow = useMinuteNow(layout.showActivityTime);

  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedEmptyScopes, setExpandedEmptyScopes] = useState<Set<string>>(() => new Set());
  const [attentionFilter, setAttentionFilter] = useState<AttentionFilter>(null);
  const [hiddenSectionOpen, setHiddenSectionOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const isSearching = searchQuery.trim().length > 0;
  const isFiltering = isSearching || attentionFilter !== null;
  const [filter, setFilterState] = useState(sessionFilter);
  const setFilter = useCallback((next: SidebarFilter) => {
    sessionFilter = next;
    setFilterState(next);
  }, []);
  const filterOptions = useMemo(
    () => getFilterOptions({ projects, workspaces, hosts, projectKeys, layout }, filter),
    [projects, workspaces, hosts, projectKeys, layout, filter],
  );
  const filterMatches = useMemo(
    () => resolveFilter(filterOptions, projects, workspaces),
    [filterOptions, projects, workspaces],
  );
  const [filterAnchor, setFilterAnchor] = useState<PopoverAnchor | null>(null);
  /** Moving rows in a partial list would scramble the saved order. */
  const reorderLocked = isFiltering || filterMatches !== null;
  const canDrag = IS_WEB && !compact && !reorderLocked;
  const [displayAnchor, setDisplayAnchor] = useState<PopoverAnchor | null>(null);
  const displayOpen = displayAnchor !== null;
  const [ownHost, setOwnHost] = useState<{ serverId: string; label: string } | null>(null);
  const ownHostLabel =
    hosts.find((host) => host.id === ownHost?.serverId)?.label ?? ownHost?.label ?? null;
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [bulkArchiveScope, setBulkArchiveScope] = useState<{
    title: string;
    projectKeys?: readonly string[];
  } | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(null);
  const [draggingThread, setDraggingThread] = useState(false);
  const [editing, setEditing] = useState<{
    rowKey: string;
    renameTarget?: "thread" | "workspace";
  } | null>(null);
  const [pendingTitles, setPendingTitles] = useState<Readonly<Record<string, string>>>({});
  const [pendingProjectNames, setPendingProjectNames] = useState<Readonly<Record<string, string>>>({});
  const [removingProjects, setRemovingProjects] = useState<Readonly<Record<string, boolean>>>({});
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollOffscreen, setScrollOffscreen] = useState<"above" | "below" | null>(null);

  const rootRef = useRef<View | null>(null);
  const flatListRef = useRef<NativeFlatList<Row> | null>(null);
  const scrollYRef = useRef(0);
  const pendingScrollTargetKeyRef = useRef<string | null>(null);
  const activeDragKeyRef = useRef<string | null>(null);
  const creatingWorkspacesRef = useRef<Set<string>>(new Set());
  const pendingTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingTitlesRef = useRef<Readonly<Record<string, string>>>(pendingTitles);
  pendingTitlesRef.current = pendingTitles;
  const pendingProjectTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pendingProjectNamesRef = useRef<Readonly<Record<string, string>>>(pendingProjectNames);
  pendingProjectNamesRef.current = pendingProjectNames;
  const removingOpsRef = useRef<
    Map<
      string,
      {
        threadKeys: readonly string[];
        workspaceKeys: readonly string[];
        timer: ReturnType<typeof setTimeout>;
      }
    >
  >(new Map());
  const prevActiveKeyRef = useRef<string | null>(null);
  const revealedForActiveRef = useRef<string | null>(null);
  const prevShowSearchRef = useRef(layout.showSearch);
  const mountedAtRef = useRef(Date.now());
  const knownThreadKeysRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    if (prevShowSearchRef.current && !layout.showSearch) {
      setSearchFocusToken(0);
    }
    prevShowSearchRef.current = layout.showSearch;
    if (!layout.showSearch && searchQuery.length > 0) {
      setSearchQuery("");
    }
  }, [layout.showSearch, searchQuery.length]);

  const showAttentionFilters = layout.showAttentionFilters && layout.groupBy !== "status";
  useEffect(() => {
    if (!showAttentionFilters && attentionFilter !== null) {
      setAttentionFilter(null);
    }
  }, [showAttentionFilters, attentionFilter]);

  const activeKey = view.active.agent?.key ?? null;
  const activeWorkspaceKey = view.active.workspace?.key ?? null;

  const heldRef = useRef<HeldReadStatus | null>(null);
  const unreadRef = useRef<Map<string, boolean>>(new Map());
  const stateRef = useRef<Map<string, ThreadState>>(new Map());
  if (activeKey === null) {
    heldRef.current = null;
  } else if (heldRef.current?.key !== activeKey) {
    const current = threads.find((thread) => thread.key === activeKey);
    const unread = unreadRef.current.get(activeKey) ?? current?.requiresAttention ?? false;
    const state =
      stateRef.current.get(activeKey) ??
      (current ? threadState(current, current.parentKey !== null) : "none");
    heldRef.current = { key: activeKey, unread, state };
  } else if (heldRef.current.state === "unread" || heldRef.current.state === "failed") {
    const current = threads.find((thread) => thread.key === activeKey);
    const live = current ? threadState(current, current.parentKey !== null) : "none";
    if (live === "running" || live === "waiting" || live === "needs_input") {
      heldRef.current = { ...heldRef.current, state: "none" };
    }
  }
  const held = heldRef.current;

  useEffect(() => {
    const nextUnread = new Map<string, boolean>();
    const nextState = new Map<string, ThreadState>();
    for (const thread of threads) {
      nextUnread.set(thread.key, thread.requiresAttention);
      nextState.set(thread.key, threadState(thread, thread.parentKey !== null));
    }
    unreadRef.current = nextUnread;
    stateRef.current = nextState;
  }, [threads]);

  useEffect(() => {
    if (activeKey !== prevActiveKeyRef.current) {
      if (
        pendingScrollTargetKeyRef.current !== null &&
        activeKey !== pendingScrollTargetKeyRef.current
      ) {
        pendingScrollTargetKeyRef.current = null;
      }
      prevActiveKeyRef.current = activeKey;
      revealedForActiveRef.current = null;
      setRevealed((prev) => (prev.size === 0 ? prev : new Set()));
    }
    if (activeKey === null || revealedForActiveRef.current === activeKey) return;
    const found = threads.some((thread) => !thread.background && thread.key === activeKey);
    if (!found) return;
    revealedForActiveRef.current = activeKey;
    const parents = collectParentThreadKeys(activeKey, threads);
    setRevealed((prev) => {
      if (parents.length === 0 && prev.size === 0) return prev;
      if (parents.length === prev.size && parents.every((key) => prev.has(key))) return prev;
      return new Set(parents);
    });
  }, [activeKey, threads]);

  const buildRowsInput = useMemo<BuildRowsInput>(
    () => ({
      threads,
      workspaces,
      projects,
      hosts,
      projectKeys,
      pullRequests,
      layout,
      expanded,
      revealed,
      expandedEmptyScopes,
      disableEmptyFold: isFiltering || !layout.foldEmptyWorkspaces,
      hiddenSectionOpen,
      filter: filterMatches,
      active: activeKey,
      activeWorkspace: activeWorkspaceKey,
      held,
    }),
    [
      threads,
      workspaces,
      projects,
      hosts,
      projectKeys,
      pullRequests,
      layout,
      expanded,
      revealed,
      expandedEmptyScopes,
      isFiltering,
      hiddenSectionOpen,
      filterMatches,
      activeKey,
      activeWorkspaceKey,
      held,
    ],
  );

  const hiddenProjects = useMemo(
    () => getHiddenProjects(projects, hosts, projectKeys, layout),
    [projects, hosts, projectKeys, layout],
  );

  useEffect(() => {
    if (hiddenProjects.length === 0 && hiddenSectionOpen) {
      setHiddenSectionOpen(false);
    }
  }, [hiddenProjects.length, hiddenSectionOpen]);

  const hiddenPlacementKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const summary of hiddenProjects) {
      for (const key of summary.placementKeys) {
        keys.add(key);
      }
    }
    return keys;
  }, [hiddenProjects]);

  useEffect(() => {
    const known = knownThreadKeysRef.current;
    if (known === null) {
      knownThreadKeysRef.current = new Set(threads.map((thread) => thread.key));
      return;
    }
    const workspaceByKey = new Map<string, Workspace>();
    for (const workspace of workspaces) {
      if (!workspace.background) workspaceByKey.set(workspace.key, workspace);
    }
    const keysToUnhide = new Set<string>();
    for (const thread of threads) {
      if (known.has(thread.key)) continue;
      const workspace = workspaceByKey.get(thread.workspaceKey);
      if (!workspace) continue;
      known.add(thread.key);
      if (thread.createdAt < mountedAtRef.current - THREAD_START_CLOCK_SKEW_MS) continue;
      for (const key of getHiddenKeysForWorkspace(hiddenProjects, workspace.projectKey)) {
        keysToUnhide.add(key);
      }
    }
    if (keysToUnhide.size > 0) {
      edit((current) => unhideProject(current, [...keysToUnhide]));
    }
  }, [threads, workspaces, hiddenProjects, edit]);

  const attentionCounts = useMemo(
    () =>
      computeAttentionCounts(
        threads,
        workspaces,
        projects,
        projectKeys,
        layout,
        hosts,
        filterMatches,
      ),
    [threads, workspaces, projects, projectKeys, layout, hosts, filterMatches],
  );

  const rows = useMemo(() => buildRows(buildRowsInput), [buildRowsInput]);
  const unfilteredRows = useMemo(
    () => (filterMatches === null ? rows : buildRows({ ...buildRowsInput, filter: null })),
    [filterMatches, rows, buildRowsInput],
  );

  const displayedRows = useMemo(() => {
    if (isSearching) {
      const searched = filterRowsForSearch(buildRowsInput, searchQuery);
      return attentionFilter !== null ? filterRowsForAttention(searched, attentionFilter) : searched;
    }
    if (attentionFilter !== null) {
      const expandedRows = buildRows({
        ...buildRowsInput,
        layout: { ...buildRowsInput.layout, collapsed: [], foldedThreads: [] },
        expanded: new Set(threads.map((thread) => thread.key)),
        disableEmptyFold: true,
        showAllIdle: true,
      });
      return filterRowsForAttention(expandedRows, attentionFilter);
    }
    return rows;
  }, [isSearching, attentionFilter, buildRowsInput, searchQuery, threads, rows]);

  useEffect(() => {
    if (displayedRows.length === 0) {
      scrollYRef.current = 0;
    }
  }, [displayedRows.length]);

  const allCollapsibleKeys = useMemo(() => {
    const keys: string[] = [];
    for (const row of rows) {
      if ("collapseKeys" in row && row.collapseKeys.length > 0) {
        for (const key of row.collapseKeys) {
          keys.push(key);
        }
      }
    }
    return keys;
  }, [rows]);

  const hasExpandedSection = useMemo(() => {
    const collapsedSet = new Set(layout.collapsed);
    return allCollapsibleKeys.some((key) => !collapsedSet.has(key));
  }, [allCollapsibleKeys, layout.collapsed]);

  const rowsByKey = useMemo(() => {
    const map = new Map<string, Row>();
    for (const row of displayedRows) {
      map.set(row.key, row);
    }
    return map;
  }, [displayedRows]);

  const hasPinnedSection = useMemo(
    () => displayedRows.some((row) => row.kind === "pinned"),
    [displayedRows],
  );

  const shownUngroupedPlacements = useMemo(() => {
    const list: string[] = [];
    for (const row of unfilteredRows) {
      if (row.kind === "project" && row.group === null) {
        for (const placement of row.placements) {
          list.push(placement.key);
        }
      }
    }
    return list;
  }, [unfilteredRows]);

  const rowMetaOptions = useMemo(
    () => ({
      showBranches: layout.showBranches,
      showPullRequests: layout.showPullRequests,
      ...(layout.showDiffStats ? { showDiffStats: true, diffStats } : {}),
    }),
    [layout.showBranches, layout.showPullRequests, layout.showDiffStats, diffStats],
  );

  const itemLayouts = useMemo(
    () => buildItemLayouts(displayedRows, compact, fontSizes, layout.density, rowMetaOptions),
    [displayedRows, compact, fontSizes, layout.density, rowMetaOptions],
  );

  const activeRowIndex = useMemo(
    () => findActiveRowIndex(displayedRows, activeKey, activeWorkspaceKey),
    [displayedRows, activeKey, activeWorkspaceKey],
  );

  const activeExistsInSidebar = useMemo(() => {
    const pinnedSet = new Set(layout.pins);
    const presentProjectKeys = new Set(projects.map((project) => project.key));
    if (activeKey !== null) {
      const threadByKey = new Map<string, Thread>();
      for (const entry of threads) {
        if (!entry.background) threadByKey.set(entry.key, entry);
      }
      const wsByKey = new Map<string, Workspace>();
      for (const entry of workspaces) {
        if (!entry.background) wsByKey.set(entry.key, entry);
      }
      let current = threadByKey.get(activeKey);
      const visited = new Set<string>();
      while (current) {
        if (visited.has(current.key)) return false;
        visited.add(current.key);
        if (!wsByKey.has(current.workspaceKey)) return false;
        if (current.parentKey === null) break;
        current = threadByKey.get(current.parentKey);
      }
      if (!current) return false;
      const rootWs = wsByKey.get(current.workspaceKey);
      if (!rootWs) return false;
      if (pinnedSet.has(current.key)) return true;
      if (rootWs.projectKey === "") return true;
      return presentProjectKeys.has(rootWs.projectKey) && !hiddenPlacementKeys.has(rootWs.projectKey);
    }
    if (activeWorkspaceKey !== null) {
      if (layout.groupBy === "status" || layout.groupBy === "recent") return false;
      const wsByKey = new Map<string, Workspace>();
      for (const entry of workspaces) {
        if (!entry.background) wsByKey.set(entry.key, entry);
      }
      const workspace = wsByKey.get(activeWorkspaceKey);
      if (!workspace) return false;
      if (
        workspace.projectKey !== "" &&
        (!presentProjectKeys.has(workspace.projectKey) ||
          hiddenPlacementKeys.has(workspace.projectKey))
      ) {
        return false;
      }
      const { visible } = nestThreads(threads, wsByKey);
      return !visible.some((t) => t.workspaceKey === activeWorkspaceKey);
    }
    return false;
  }, [
    activeKey,
    activeWorkspaceKey,
    threads,
    workspaces,
    projects,
    layout.groupBy,
    layout.pins,
    hiddenPlacementKeys,
  ]);

  const activeWorkspaceOfRow =
    activeKey !== null
      ? (threads.find((thread) => thread.key === activeKey)?.workspaceKey ?? null)
      : activeWorkspaceKey;
  const activeMatchesFilter =
    filterMatches === null ||
    (activeWorkspaceOfRow !== null && filterMatches.workspaceKeys.has(activeWorkspaceOfRow));

  const jumpDirection: JumpDirection =
    activeRowIndex >= 0
      ? scrollOffscreen
      : !isFiltering && activeMatchesFilter && activeExistsInSidebar
        ? "hidden"
        : null;

  useEffect(() => {
    setScrollOffscreen(
      computeOffscreen(activeRowIndex, itemLayouts, scrollYRef.current, viewportHeight),
    );
  }, [activeRowIndex, itemLayouts, viewportHeight]);

  useEffect(() => {
    const targetKey = pendingScrollTargetKeyRef.current;
    if (targetKey === null || activeRowIndex < 0 || viewportHeight <= 0) {
      return;
    }
    const activeRow = displayedRows[activeRowIndex];
    if (!activeRow) {
      return;
    }
    const matchesTarget =
      activeRow.kind === "thread"
        ? activeRow.thread.key === targetKey
        : activeRow.kind === "workspace"
          ? activeRow.workspace.key === targetKey || activeRow.key === targetKey
          : activeRow.key === targetKey;
    if (!matchesTarget) {
      return;
    }
    pendingScrollTargetKeyRef.current = null;
    const offset = itemLayouts.offsets[activeRowIndex] ?? 0;
    const length = itemLayouts.lengths[activeRowIndex] ?? 0;
    flatListRef.current?.scrollToOffset({
      offset: Math.max(0, offset - (viewportHeight - length) / 2),
      animated: true,
    });
  }, [activeRowIndex, displayedRows, itemLayouts, viewportHeight]);

  const bulkArchiveItems = useMemo(() => {
    if (!bulkArchiveScope) return [];
    const candidateWorkspaces = workspaces.filter(
      (ws) =>
        !hiddenPlacementKeys.has(ws.projectKey) &&
        (filterMatches === null || filterMatches.workspaceKeys.has(ws.key)),
    );
    return buildBulkArchiveItems({
      workspaces: candidateWorkspaces,
      threads,
      projects,
      pullRequests,
      gitStatus,
      pinnedKeys: new Set(layout.pins),
      activeWorkspaceKey,
      now: Date.now(),
      scope: bulkArchiveScope.projectKeys
        ? { projectKeys: bulkArchiveScope.projectKeys }
        : null,
    });
  }, [
    bulkArchiveScope,
    workspaces,
    hiddenPlacementKeys,
    filterMatches,
    threads,
    projects,
    pullRequests,
    gitStatus,
    layout.pins,
    activeWorkspaceKey,
  ]);

  const rowsListRef = useRef(displayedRows);
  const unfilteredRowsRef = useRef(unfilteredRows);
  const rowsRef = useRef(rowsByKey);
  const threadsRef = useRef(threads);
  const workspacesRef = useRef(workspaces);
  const projectsRef = useRef(projects);
  const hostsRef = useRef(hosts);
  const layoutRef = useRef(layout);
  const hiddenPlacementKeysRef = useRef(hiddenPlacementKeys);
  const activeKeyRef = useRef(activeKey);
  const activeWorkspaceKeyRef = useRef(activeWorkspaceKey);
  const buildRowsInputRef = useRef(buildRowsInput);
  const expandedRef = useRef(expanded);
  const revealedRef = useRef(revealed);
  const activeRowIndexRef = useRef(activeRowIndex);
  const itemLayoutsRef = useRef(itemLayouts);
  const viewportHeightRef = useRef(viewportHeight);
  const navigationRef = useRef(navigation);
  const dismissRef = useRef(dismiss);
  const compactRef = useRef(compact);
  const toastRef = useRef(toast);
  const shownUngroupedRef = useRef(shownUngroupedPlacements);
  rowsListRef.current = displayedRows;
  unfilteredRowsRef.current = unfilteredRows;
  rowsRef.current = rowsByKey;
  threadsRef.current = threads;
  workspacesRef.current = workspaces;
  projectsRef.current = projects;
  hostsRef.current = hosts;
  layoutRef.current = layout;
  hiddenPlacementKeysRef.current = hiddenPlacementKeys;
  activeKeyRef.current = activeKey;
  activeWorkspaceKeyRef.current = activeWorkspaceKey;
  buildRowsInputRef.current = buildRowsInput;
  expandedRef.current = expanded;
  revealedRef.current = revealed;
  activeRowIndexRef.current = activeRowIndex;
  itemLayoutsRef.current = itemLayouts;
  viewportHeightRef.current = viewportHeight;
  navigationRef.current = navigation;
  dismissRef.current = dismiss;
  compactRef.current = compact;
  toastRef.current = toast;
  shownUngroupedRef.current = shownUngroupedPlacements;

  const clearPendingTitle = useCallback((threadKey: string) => {
    const timer = pendingTimersRef.current.get(threadKey);
    if (timer !== undefined) {
      clearTimeout(timer);
      pendingTimersRef.current.delete(threadKey);
    }
    setPendingTitles((prev) => {
      if (!(threadKey in prev)) return prev;
      const next = { ...prev };
      delete next[threadKey];
      return next;
    });
  }, []);

  const clearPendingProjectName = useCallback((placementKey: string) => {
    const timer = pendingProjectTimersRef.current.get(placementKey);
    if (timer !== undefined) {
      clearTimeout(timer);
      pendingProjectTimersRef.current.delete(placementKey);
    }
    setPendingProjectNames((prev) => {
      if (!(placementKey in prev)) return prev;
      const next = { ...prev };
      delete next[placementKey];
      return next;
    });
  }, []);

  useEffect(() => {
    const titleTimers = pendingTimersRef.current;
    const projectTimers = pendingProjectTimersRef.current;
    const removeOps = removingOpsRef.current;
    return () => {
      for (const timer of titleTimers.values()) {
        clearTimeout(timer);
      }
      titleTimers.clear();
      for (const timer of projectTimers.values()) {
        clearTimeout(timer);
      }
      projectTimers.clear();
      for (const op of removeOps.values()) {
        clearTimeout(op.timer);
      }
      removeOps.clear();
    };
  }, []);

  useEffect(() => {
    const keys = Object.keys(pendingProjectNames);
    if (keys.length === 0) return;
    const byKey = new Map<string, Project>();
    for (const project of projects) {
      byKey.set(project.key, project);
    }
    for (const key of keys) {
      const target = pendingProjectNames[key];
      const project = byKey.get(key);
      if (!project || project.name.trim() === target) {
        clearPendingProjectName(key);
      }
    }
  }, [projects, pendingProjectNames, clearPendingProjectName]);

  useEffect(() => {
    const ops = removingOpsRef.current;
    if (ops.size === 0) return;
    const present = new Set(projects.map((project) => project.key));
    const finished: {
      placementKey: string;
      threadKeys: readonly string[];
      workspaceKeys: readonly string[];
    }[] = [];
    for (const [placementKey, op] of ops.entries()) {
      if (!present.has(placementKey)) {
        clearTimeout(op.timer);
        ops.delete(placementKey);
        finished.push({
          placementKey,
          threadKeys: op.threadKeys,
          workspaceKeys: op.workspaceKeys,
        });
      }
    }
    if (finished.length === 0) return;
    setRemovingProjects((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const item of finished) {
        if (item.placementKey in next) {
          delete next[item.placementKey];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    edit((current) => {
      let next = current;
      for (const item of finished) {
        next = removeProjectFromLayout(
          next,
          [item.placementKey],
          item.threadKeys,
          item.workspaceKeys,
        );
      }
      return next;
    });
  }, [projects, edit]);

  useEffect(() => {
    const keys = Object.keys(pendingTitles);
    if (keys.length === 0) return;
    const byKey = new Map<string, Thread>();
    for (const thread of threads) {
      byKey.set(thread.key, thread);
    }
    for (const key of keys) {
      const target = pendingTitles[key];
      const thread = byKey.get(key);
      if (!thread || (thread.title?.trim() ?? "") === target) {
        clearPendingTitle(key);
      }
    }
  }, [threads, pendingTitles, clearPendingTitle]);

  useEffect(() => {
    if (!displayOpen || ownHost !== null) return;
    let active = true;
    paseo.hosts.list().then(
      ({ self }) => {
        if (active) setOwnHost(self);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [displayOpen, ownHost, paseo]);

  useEffect(() => {
    if (!menu) return;
    if (!rowsByKey.has(menu.rowKey)) {
      setMenu(null);
    }
  }, [menu, rowsByKey]);

  const getMenuOptionsForRow = useCallback(
    (row: Row | null): GetMenuItemsOptions => {
      const currentLayout = layoutRef.current;
      const groups = currentLayout.groups.map((g) => ({ id: g.id, name: g.name }));
      if (!row) {
        return { canDrag, isSearching: reorderLocked, groups };
      }
      const base: GetMenuItemsOptions = {
        canDrag,
        isSearching: reorderLocked,
        groups,
        ...getRowReadState(row, threadsRef.current, activeKeyRef.current),
      };
      if (row.kind === "thread" && row.pinned && !row.isSubagent) {
        const visiblePinnedKeys = rowsListRef.current
          .filter(
            (candidate): candidate is Extract<Row, { kind: "thread" }> =>
              candidate.kind === "thread" && candidate.pinned && !candidate.isSubagent,
          )
          .map((candidate) => candidate.thread.key);
        const idx = visiblePinnedKeys.indexOf(row.thread.key);
        return {
          ...base,
          canMoveUp: idx > 0,
          canMoveDown: idx !== -1 && idx < visiblePinnedKeys.length - 1,
        };
      }
      if ("order" in row && row.order !== null) {
        const siblingKeys = getOrderScopeKeys(rowsListRef.current, row.order);
        const idx = siblingKeys.indexOf(row.order.key);
        return {
          ...base,
          canMoveUp: idx > 0,
          canMoveDown: idx !== -1 && idx < siblingKeys.length - 1,
        };
      }
      if (row.kind === "group") {
        const idx = currentLayout.groups.findIndex((g) => g.id === row.groupId);
        return {
          ...base,
          canMoveUp: idx > 0,
          canMoveDown: idx !== -1 && idx < currentLayout.groups.length - 1,
        };
      }
      if (row.kind === "project") {
        const sectionProjects = rowsListRef.current.filter(
          (candidate): candidate is Extract<Row, { kind: "project" }> =>
            candidate.kind === "project" && candidate.group === row.group,
        );
        const idx = sectionProjects.findIndex((candidate) => candidate.entry === row.entry);
        return {
          ...base,
          canMoveUp: idx > 0,
          canMoveDown: idx !== -1 && idx < sectionProjects.length - 1,
        };
      }
      return base;
    },
    [canDrag, reorderLocked],
  );

  const toggleExpand = useCallback((parentKey: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(parentKey)) next.delete(parentKey);
      else next.add(parentKey);
      return next;
    });
  }, []);

  const handleToggleThreadFold = useCallback(
    (threadKey: string) => {
      if (isFiltering) return;
      const row = rowsRef.current.get(threadKey);
      if (!row || row.kind !== "thread" || row.subagents === null) return;
      if (row.subagents.childrenVisible) {
        setExpanded((prev) => {
          if (!prev.has(threadKey)) return prev;
          const next = new Set(prev);
          next.delete(threadKey);
          return next;
        });
        setRevealed((prev) => {
          if (!prev.has(threadKey)) return prev;
          const next = new Set(prev);
          next.delete(threadKey);
          return next;
        });
        edit((current) => setThreadFolded(current, threadKey, true));
      } else {
        edit((current) => setThreadFolded(current, threadKey, false));
        setExpanded((prev) => {
          if (prev.has(threadKey)) return prev;
          const next = new Set(prev);
          next.add(threadKey);
          return next;
        });
      }
    },
    [isFiltering, edit],
  );

  const handleRowPress = useCallback(
    (rowKey: string) => {
      const row = rowsRef.current.get(rowKey);
      if (!row) return;
      if (row.kind === "thread") {
        navigation.openAgent(row.thread.ref);
        if (compact) dismiss();
        return;
      }
      if (row.kind === "workspace" && row.empty) {
        navigation.openWorkspace(row.workspace.ref);
        if (compact) dismiss();
        return;
      }
      if (row.kind === "fold") {
        toggleExpand(row.parentKey);
        return;
      }
      if (row.kind === "empty_fold") {
        setExpandedEmptyScopes((prev) => {
          const next = new Set(prev);
          if (next.has(row.scopeKey)) next.delete(row.scopeKey);
          else next.add(row.scopeKey);
          return next;
        });
        return;
      }
      if (row.kind === "hidden_section") {
        setHiddenSectionOpen((prev) => !prev);
        return;
      }
      if (row.kind === "hidden_project" || row.kind === "divider") return;
      if (isFiltering) return;
      if ("collapseKeys" in row && row.collapseKeys.length > 0) {
        const nextCollapsed = !row.collapsed;
        edit((current) => setCollapsed(current, row.collapseKeys, nextCollapsed));
      }
    },
    [navigation, dismiss, compact, edit, toggleExpand, isFiltering],
  );

  const handleNewThread = useCallback(
    (rowKey: string) => {
      const row = rowsRef.current.get(rowKey);
      if (!row) return;
      if (row.kind === "project") {
        const result = startNewThreadForProject({
          navigation,
          projectRef: row.defaultRef,
          hosts: hostsRef.current,
          dismiss,
        });
        if (!result.ok) toast.error(result.error);
        return;
      }
      if (row.kind === "host") {
        if (row.placement === null) return;
        const result = startNewThreadForProject({
          navigation,
          projectRef: row.placement.ref,
          hosts: hostsRef.current,
          dismiss,
        });
        if (!result.ok) toast.error(result.error);
        return;
      }
      if (row.kind === "hidden_project") {
        const result = startNewThreadForProject({
          navigation,
          projectRef: row.defaultRef,
          hosts: hostsRef.current,
          dismiss,
        });
        if (!result.ok) toast.error(result.error);
        return;
      }
      if (row.kind === "workspace") {
        const wsKey = row.workspace.key;
        if (creatingWorkspacesRef.current.has(wsKey)) return;
        creatingWorkspacesRef.current.add(wsKey);
        const workspaceByKey = new Map<string, Workspace>();
        for (const ws of workspacesRef.current) {
          if (!ws.background) workspaceByKey.set(ws.key, ws);
        }
        const { topLevel } = nestThreads(threadsRef.current, workspaceByKey);
        let sourceThread: Thread | null = null;
        for (const thread of topLevel) {
          if (thread.workspaceKey !== wsKey || !thread.model) continue;
          if (!sourceThread || thread.createdAt > sourceThread.createdAt) {
            sourceThread = thread;
          }
        }
        void startNewThreadInWorkspace({
          paseo,
          navigation,
          workspace: row.workspace,
          sourceThread,
          hosts: hostsRef.current,
          dismiss,
        })
          .then((result) => {
            if (!result.ok) toast.error(result.error);
          })
          .finally(() => {
            creatingWorkspacesRef.current.delete(wsKey);
          });
        return;
      }
      if (row.kind === "thread") {
        void startNewThreadInWorkspace({
          paseo,
          navigation,
          workspace: row.workspace,
          sourceThread: row.thread,
          hosts: hostsRef.current,
          dismiss,
        }).then((result) => {
          if (!result.ok) toast.error(result.error);
        });
      }
    },
    [paseo, toast, navigation, dismiss],
  );

  const commitThreadRename = useCallback(
    (thread: Thread, rawTitle: string) => {
      const trimmed = rawTitle.trim();
      const current = thread.title?.trim() ?? "";
      if (trimmed.length === 0 || trimmed === current) return;

      const existingTimer = pendingTimersRef.current.get(thread.key);
      if (existingTimer !== undefined) {
        clearTimeout(existingTimer);
        pendingTimersRef.current.delete(thread.key);
      }

      setPendingTitles((prev) => ({ ...prev, [thread.key]: trimmed }));

      void renameThread({
        thread,
        title: trimmed,
        workspaces: workspacesRef.current,
        activeWorkspaceKey: activeWorkspaceKeyRef.current,
        hosts: hostsRef.current,
      }).then((result) => {
        if (!result.ok) {
          clearPendingTitle(thread.key);
          toast.error(result.error);
          return;
        }
        if (result.skipped) {
          clearPendingTitle(thread.key);
          return;
        }
        if (pendingTitlesRef.current[thread.key] !== trimmed) return;
        const latest = threadsRef.current.find((entry) => entry.key === thread.key);
        if (latest && (latest.title?.trim() ?? "") === trimmed) {
          clearPendingTitle(thread.key);
          return;
        }
        const timer = setTimeout(() => {
          pendingTimersRef.current.delete(thread.key);
          clearPendingTitle(thread.key);
          toast.error("Renaming thread timed out");
        }, RENAME_TIMEOUT_MS);
        pendingTimersRef.current.set(thread.key, timer);
      });
    },
    [clearPendingTitle, toast],
  );

  const commitWorkspaceRename = useCallback(
    (workspace: Workspace, rawTitle: string) => {
      void renameWorkspace({
        paseo,
        workspace,
        title: rawTitle,
        hosts: hostsRef.current,
      }).then((result) => {
        if (!result.ok) toast.error(result.error);
      });
    },
    [paseo, toast],
  );

  const commitProjectRename = useCallback(
    (placements: readonly Project[], rawName: string) => {
      const trimmed = rawName.trim();
      if (trimmed.length === 0) return;

      const onlineKeys: string[] = [];
      for (const placement of placements) {
        const host = hostsRef.current.find((entry) => entry.id === placement.hostId);
        if (host && host.online) {
          onlineKeys.push(placement.key);
        }
      }
      if (onlineKeys.length > 0) {
        for (const key of onlineKeys) {
          const existingTimer = pendingProjectTimersRef.current.get(key);
          if (existingTimer !== undefined) {
            clearTimeout(existingTimer);
            pendingProjectTimersRef.current.delete(key);
          }
        }
        setPendingProjectNames((prev) => {
          const next = { ...prev };
          for (const key of onlineKeys) {
            next[key] = trimmed;
          }
          return next;
        });
      }

      void renameProject({
        placements,
        title: trimmed,
        workspaces: workspacesRef.current,
        activeWorkspaceKey: activeWorkspaceKeyRef.current,
        hosts: hostsRef.current,
      }).then((result) => {
        if (!result.ok) {
          for (const key of onlineKeys) {
            clearPendingProjectName(key);
          }
          toast.error(result.error);
          return;
        }
        if (result.skipped) {
          for (const key of onlineKeys) {
            clearPendingProjectName(key);
          }
          return;
        }
        if (result.skippedOfflineHosts && result.skippedOfflineHosts.length > 0) {
          toast.show(
            `Renamed on online hosts. Skipped offline: ${result.skippedOfflineHosts.join(", ")}.`,
            { variant: "warning" },
          );
        }
        for (const key of onlineKeys) {
          if (pendingProjectNamesRef.current[key] !== trimmed) continue;
          const latest = projectsRef.current.find((entry) => entry.key === key);
          if (!latest || latest.name.trim() === trimmed) {
            clearPendingProjectName(key);
            continue;
          }
          const timer = setTimeout(() => {
            pendingProjectTimersRef.current.delete(key);
            clearPendingProjectName(key);
            toast.error("Renaming project timed out");
          }, RENAME_TIMEOUT_MS);
          pendingProjectTimersRef.current.set(key, timer);
        }
      });
    },
    [clearPendingProjectName, toast],
  );

  const commitGroupRename = useCallback(
    (groupId: string, rawName: string) => {
      const trimmed = rawName.trim();
      if (trimmed.length === 0) return;
      edit((current) => renameGroup(current, groupId, trimmed));
    },
    [edit],
  );

  const editingRef = useRef(editing);
  editingRef.current = editing;

  const handleStartInlineRename = useCallback(
    (rowKey: string, renameTarget?: "thread" | "workspace") => {
      const row = rowsRef.current.get(rowKey);
      const captured =
        renameTarget ??
        (row?.kind === "thread"
          ? row.renameTarget
          : row?.kind === "workspace"
            ? "workspace"
            : undefined);
      setEditing({ rowKey, renameTarget: captured });
    },
    [],
  );

  const handleEditCommit = useCallback(
    (rowKey: string, rawTitle: string) => {
      const capturedTarget =
        editingRef.current?.rowKey === rowKey ? editingRef.current.renameTarget : undefined;
      setEditing(null);
      const row = rowsRef.current.get(rowKey);
      if (!row) return;
      if (row.kind === "thread") {
        const target = capturedTarget ?? row.renameTarget;
        if (target === "workspace") {
          commitWorkspaceRename(row.workspace, rawTitle);
        } else {
          commitThreadRename(row.thread, rawTitle);
        }
      } else if (row.kind === "workspace") {
        commitWorkspaceRename(row.workspace, rawTitle);
      } else if (row.kind === "project") {
        const trimmed = rawTitle.trim();
        if (trimmed.length > 0 && trimmed !== row.name.trim()) {
          commitProjectRename(row.placements, trimmed);
        }
      } else if (row.kind === "group") {
        const trimmed = rawTitle.trim();
        if (trimmed.length > 0 && trimmed !== row.name) {
          commitGroupRename(row.groupId, trimmed);
        }
      }
    },
    [commitThreadRename, commitWorkspaceRename, commitProjectRename, commitGroupRename],
  );

  const handleEditCancel = useCallback(() => {
    setEditing(null);
  }, []);

  const handleArchiveThreadImmediate = useCallback(
    (thread: Thread) => {
      const foldedKeysToRemove = [
        ...collectCascadeArchivedKeys(thread, threadsRef.current, thread.workspaceKey),
      ];
      void archiveThread({
        paseo,
        thread,
        foldedKeysToRemove,
        hosts: hostsRef.current,
        editLayout: edit,
      }).then((result) => {
        if (!result.ok) toast.error(result.error);
      });
    },
    [paseo, edit, toast],
  );

  const getArchiveThreadDecision = useCallback(
    (thread: Thread, workspace: Workspace): ArchivePromptDecision | null => {
      const decision = getArchiveDecision(thread, threadsRef.current, workspace);
      return decision.kind === "immediate" ? null : decision;
    },
    [],
  );

  const handleQuickArchive = useCallback(
    (rowKey: string) => {
      const row = rowsRef.current.get(rowKey);
      if (!row || row.kind !== "thread") return;
      const decision = getArchiveThreadDecision(row.thread, row.workspace);
      if (decision === null) {
        handleArchiveThreadImmediate(row.thread);
        return;
      }
      setDialog({
        kind: "archive_thread",
        thread: row.thread,
        workspace: row.workspace,
        threadTitle: getRowLabel(row, pendingTitlesRef.current, pendingProjectNamesRef.current),
        decision,
      });
    },
    [getArchiveThreadDecision, handleArchiveThreadImmediate],
  );

  const getWorkspaceArchiveInfo = useCallback((workspace: Workspace) => {
    const inWorkspace = threadsRef.current.filter(
      (thread) => thread.workspaceKey === workspace.key && !thread.background,
    );
    const threadKeys = inWorkspace.map((thread) => thread.key);
    const inWorkspaceKeys = new Set(threadKeys);
    const pinnedKeys = layoutRef.current.pins.filter((key) => inWorkspaceKeys.has(key));
    const foldedKeys = layoutRef.current.foldedThreads.filter((key) => inWorkspaceKeys.has(key));
    return { threadCount: inWorkspace.length, pinnedKeys, foldedKeys, threadKeys };
  }, []);

  const handleArchiveWorkspaceConfirm = useCallback(
    (
      workspace: Workspace,
      pinnedKeys: readonly string[],
      foldedKeys?: readonly string[],
      threadKeys?: readonly string[],
      force?: boolean,
    ) => {
      const info =
        foldedKeys === undefined || threadKeys === undefined
          ? getWorkspaceArchiveInfo(workspace)
          : null;
      const resolvedFoldedKeys = foldedKeys ?? info!.foldedKeys;
      const resolvedThreadKeys = threadKeys ?? info!.threadKeys;
      void archiveWorkspace({
        paseo,
        workspace,
        pinnedKeysToRemove: pinnedKeys,
        foldedKeysToRemove: resolvedFoldedKeys,
        threadKeysToRemove: resolvedThreadKeys,
        force,
        hosts: hostsRef.current,
        editLayout: edit,
      }).then((result) => {
        if (result.ok) return;
        if (!("warnings" in result)) {
          toast.error(result.error);
          return;
        }
        const { warnings } = result;
        const openDialog = () => setDialog({ kind: "archive_blocked", workspace, warnings });
        // iOS can't present this while the confirmation is still being dismissed.
        if (Platform.OS === "ios") {
          setTimeout(openDialog, 250);
        } else {
          openDialog();
        }
      });
    },
    [paseo, edit, toast, getWorkspaceArchiveInfo],
  );

  const handleArchiveThreadAndWorkspace = useCallback(
    (workspace: Workspace) => {
      const { pinnedKeys, foldedKeys, threadKeys } = getWorkspaceArchiveInfo(workspace);
      handleArchiveWorkspaceConfirm(workspace, pinnedKeys, foldedKeys, threadKeys);
    },
    [getWorkspaceArchiveInfo, handleArchiveWorkspaceConfirm],
  );

  const handleForceArchiveWorkspace = useCallback(
    (workspace: Workspace) => {
      const { pinnedKeys, foldedKeys, threadKeys } = getWorkspaceArchiveInfo(workspace);
      handleArchiveWorkspaceConfirm(workspace, pinnedKeys, foldedKeys, threadKeys, true);
    },
    [getWorkspaceArchiveInfo, handleArchiveWorkspaceConfirm],
  );

  const handleOpenMenu = useCallback(
    (rowKey: string, x?: number, y?: number) => {
      const row = rowsRef.current.get(rowKey);
      if (!row) return;
      const options = getMenuOptionsForRow(row);
      if (getMenuItems(row, options).length === 0) return;
      setMenu({
        rowKey,
        x: typeof x === "number" && Number.isFinite(x) ? x : 16,
        y: typeof y === "number" && Number.isFinite(y) ? y : 80,
      });
    },
    [getMenuOptionsForRow],
  );

  const handleLongPress = useCallback(
    (rowKey: string, x?: number, y?: number) => {
      handleOpenMenu(rowKey, x, y);
    },
    [handleOpenMenu],
  );

  const handleCloseMenu = useCallback(() => {
    setMenu(null);
  }, []);

  const handlePin = useCallback(
    (threadKey: string) => {
      edit((current) => pinThread(current, threadKey));
    },
    [edit],
  );

  const handleMarkThreadRead = useCallback(
    (thread: Thread) => {
      if (heldRef.current?.key === thread.key) {
        heldRef.current = { key: thread.key, unread: false, state: "none" };
      }
      void clearThreadAttention({ paseo, thread, hosts: hostsRef.current }).then((r) => {
        if (!r.ok) toast.error(r.error);
      });
    },
    [paseo, toast],
  );

  const handleMarkWorkspaceRead = useCallback(
    (workspace: Workspace) => {
      const heldKey = heldRef.current?.key ?? null;
      if (
        heldKey !== null &&
        threadsRef.current.some((t) => t.key === heldKey && t.workspaceKey === workspace.key)
      ) {
        heldRef.current = { key: heldKey, unread: false, state: "none" };
      }
      void clearWorkspaceAttention({ paseo, workspace, hosts: hostsRef.current }).then((r) => {
        if (!r.ok) toast.error(r.error);
      });
    },
    [paseo, toast],
  );

  const handleMarkWorkspaceUnread = useCallback(
    (workspace: Workspace) => {
      void markWorkspaceUnread({ paseo, workspace, hosts: hostsRef.current }).then((r) => {
        if (!r.ok) toast.error(r.error);
      });
    },
    [paseo, toast],
  );

  const handleUnpin = useCallback(
    (threadKey: string) => {
      edit((current) => unpinThread(current, threadKey));
    },
    [edit],
  );

  const handleMoveProjectToGroup = useCallback(
    (placementKeys: readonly string[], groupId: string | null) => {
      edit((current) =>
        moveProject(current, placementKeys, { groupId }, shownUngroupedRef.current),
      );
    },
    [edit],
  );

  const handleCreateGroup = useCallback(
    (value: GroupEditorValue, movePlacements?: readonly string[]) => {
      const trimmed = value.name.trim();
      if (trimmed.length === 0) return;
      const id = makeGroupId();
      edit((current) => {
        const created = createGroup(current, id, trimmed, {
          color: value.color,
          icon: value.icon,
        });
        if (!movePlacements || movePlacements.length === 0) return created;
        return moveProject(created, movePlacements, { groupId: id }, shownUngroupedRef.current);
      });
    },
    [edit],
  );

  const handleEditGroup = useCallback(
    (groupId: string, value: GroupEditorValue) => {
      const trimmed = value.name.trim();
      if (trimmed.length === 0) return;
      edit((current) =>
        updateGroup(current, groupId, {
          name: trimmed,
          color: value.color,
          icon: value.icon,
        }),
      );
    },
    [edit],
  );

  const handleDeleteGroup = useCallback(
    (groupId: string) => {
      edit((current) => deleteGroup(current, groupId));
    },
    [edit],
  );

  const handleCopyBranch = useCallback(
    (branch: string) => {
      void copyText(branch).then(
        () => toast.show("Copied branch", { variant: "success" }),
        (err: unknown) => toast.error(err instanceof Error ? err.message : String(err)),
      );
    },
    [toast],
  );

  const handleCopyPath = useCallback(
    (path: string) => {
      void copyText(path).then(
        () => toast.show("Copied path", { variant: "success" }),
        (err: unknown) => toast.error(err instanceof Error ? err.message : String(err)),
      );
    },
    [toast],
  );

  const getGroupProjectKeys = useCallback((groupId: string): readonly string[] => {
    const keys = new Set<string>();
    const hidden = hiddenPlacementKeysRef.current;
    const group = layoutRef.current.groups.find((entry) => entry.id === groupId);
    if (group) {
      for (const key of group.projects) {
        if (!hidden.has(key)) keys.add(key);
      }
    }
    for (const row of unfilteredRowsRef.current) {
      if (row.kind === "project" && row.group === groupId) {
        for (const placement of row.placements) {
          if (!hidden.has(placement.key)) keys.add(placement.key);
        }
      }
    }
    return [...keys];
  }, []);

  const handleBulkArchiveWorkspace = useCallback(
    (workspace: Workspace, force: boolean) => {
      const { pinnedKeys, foldedKeys, threadKeys } = getWorkspaceArchiveInfo(workspace);
      return archiveWorkspace({
        paseo,
        workspace,
        pinnedKeysToRemove: pinnedKeys,
        foldedKeysToRemove: foldedKeys,
        threadKeysToRemove: threadKeys,
        force,
        hosts: hostsRef.current,
        editLayout: edit,
      });
    },
    [paseo, getWorkspaceArchiveInfo, edit],
  );

  const getRemoveProjectInfo = useCallback(
    (
      placements: readonly Project[],
      fallbackName: string,
      scope: "project" | "host",
      iconRef?: ProjectRef,
    ): RemoveProjectInfo => {
      return buildRemoveProjectInfo({
        name: fallbackName,
        iconRef,
        scope,
        placements,
        workspaces: workspacesRef.current,
        threads: threadsRef.current,
        hosts: hostsRef.current,
        activeWorkspaceKey: activeWorkspaceKeyRef.current,
      });
    },
    [],
  );

  const handleRemoveProject = useCallback(
    (info: RemoveProjectInfo) => {
      const snapshotByPlacement = new Map<
        string,
        { threadKeys: readonly string[]; workspaceKeys: readonly string[] }
      >();
      for (const placement of info.placements) {
        const wsKeys = workspacesRef.current
          .filter((ws) => ws.projectKey === placement.key)
          .map((ws) => ws.key);
        const wsKeySet = new Set(wsKeys);
        const threadKeys = threadsRef.current
          .filter((thread) => wsKeySet.has(thread.workspaceKey))
          .map((thread) => thread.key);
        snapshotByPlacement.set(placement.key, { threadKeys, workspaceKeys: wsKeys });
      }

      void removeProject({
        placements: info.placements,
        workspaces: workspacesRef.current,
        activeWorkspaceKey: activeWorkspaceKeyRef.current,
        hosts: hostsRef.current,
      }).then((result) => {
        if (result.blockedLastProjectHosts.length > 0) {
          toast.error(
            `Paseo can't remove the last project on ${result.blockedLastProjectHosts.join(", ")} from here. Use Settings, then Projects.`,
          );
        }
        for (const err of result.errors) {
          toast.error(err);
        }
        if (result.startedKeys.length === 0) return;

        const present = new Set(projectsRef.current.map((project) => project.key));
        const alreadyGone: {
          placementKey: string;
          threadKeys: readonly string[];
          workspaceKeys: readonly string[];
        }[] = [];
        const stillPresent: string[] = [];

        for (const placementKey of result.startedKeys) {
          const snap = snapshotByPlacement.get(placementKey) ?? {
            threadKeys: [],
            workspaceKeys: [],
          };
          if (!present.has(placementKey)) {
            alreadyGone.push({
              placementKey,
              threadKeys: snap.threadKeys,
              workspaceKeys: snap.workspaceKeys,
            });
          } else {
            stillPresent.push(placementKey);
          }
        }

        if (alreadyGone.length > 0) {
          edit((current) => {
            let next = current;
            for (const item of alreadyGone) {
              next = removeProjectFromLayout(
                next,
                [item.placementKey],
                item.threadKeys,
                item.workspaceKeys,
              );
            }
            return next;
          });
        }

        if (stillPresent.length === 0) return;

        setRemovingProjects((prev) => {
          const next = { ...prev };
          for (const key of stillPresent) {
            next[key] = true;
          }
          return next;
        });

        for (const placementKey of stillPresent) {
          const existing = removingOpsRef.current.get(placementKey);
          if (existing) {
            clearTimeout(existing.timer);
          }
          const snap = snapshotByPlacement.get(placementKey) ?? {
            threadKeys: [],
            workspaceKeys: [],
          };
          const timer = setTimeout(() => {
            removingOpsRef.current.delete(placementKey);
            setRemovingProjects((prev) => {
              if (!(placementKey in prev)) return prev;
              const next = { ...prev };
              delete next[placementKey];
              return next;
            });
            toast.error(
              "Paseo didn't remove the project. Check for running threads or uncommitted changes in its worktrees.",
            );
          }, REMOVE_PROJECT_TIMEOUT_MS);
          removingOpsRef.current.set(placementKey, {
            threadKeys: snap.threadKeys,
            workspaceKeys: snap.workspaceKeys,
            timer,
          });
        }
      });
    },
    [toast, edit],
  );

  const handleHideProject = useCallback(
    (placementKeys: readonly string[]) => {
      edit((current) => hideProject(current, placementKeys));
    },
    [edit],
  );

  const handleUnhideProject = useCallback(
    (placementKeys: readonly string[]) => {
      edit((current) => unhideProject(current, placementKeys));
    },
    [edit],
  );

  const handleUnhideAllProjects = useCallback(() => {
    edit(unhideAllProjects);
  }, [edit]);

  const handleToggleCollapseAll = useCallback(() => {
    if (isFiltering) return;
    if (hasExpandedSection) {
      setHiddenSectionOpen(false);
      setExpandedEmptyScopes(new Set());
      edit((current) => collapseAll(current, allCollapsibleKeys));
    } else {
      edit(expandAll);
    }
  }, [isFiltering, hasExpandedSection, allCollapsibleKeys, edit]);

  const revealAncestorsForTarget = useCallback(
    (targetKey: string | null, targetWorkspaceKey: string | null): boolean => {
      const currentInput = buildRowsInputRef.current;
      const currentLayout = layoutRef.current;
      const currentThreads = threadsRef.current;
      const uncollapsedRows = buildRows({
        ...currentInput,
        layout: { ...currentLayout, collapsed: [] },
        expanded: new Set(currentThreads.map((thread) => thread.key)),
        showAllIdle: true,
      });
      const targetIdx = findActiveRowIndex(uncollapsedRows, targetKey, targetWorkspaceKey);
      if (targetIdx < 0) return false;

      const uncollapseKeys: string[] = [];
      let depth = uncollapsedRows[targetIdx].depth;
      for (let i = targetIdx - 1; i >= 0 && depth > 0; i -= 1) {
        const candidate = uncollapsedRows[i];
        if (candidate.depth >= depth) continue;
        depth = candidate.depth;
        if ("collapseKeys" in candidate && candidate.collapseKeys.length > 0) {
          for (const key of candidate.collapseKeys) {
            uncollapseKeys.push(key);
          }
        }
      }

      const nextLayout =
        uncollapseKeys.length > 0 ? setCollapsed(currentLayout, uncollapseKeys, false) : currentLayout;
      if (uncollapseKeys.length > 0) {
        editRef.current((current) => setCollapsed(current, uncollapseKeys, false));
      }

      if (targetKey !== null) {
        const afterUncollapse = buildRows({
          ...currentInput,
          layout: nextLayout,
          expanded: expandedRef.current,
          revealed: revealedRef.current,
        });
        if (findActiveRowIndex(afterUncollapse, targetKey, targetWorkspaceKey) < 0) {
          const parentKeys = collectParentThreadKeys(targetKey, currentThreads);
          if (parentKeys.length > 0) {
            setRevealed((prev) => {
              const next = new Set(prev);
              for (const key of parentKeys) next.add(key);
              return next;
            });
          }
          const rootKey = parentKeys[parentKeys.length - 1] ?? targetKey;
          if (
            currentLayout.groupBy === "status" &&
            findActiveRowIndex(afterUncollapse, rootKey, null) < 0
          ) {
            setExpanded((prev) => new Set(prev).add("status:idle"));
          }
        }
      }
      return true;
    },
    [],
  );

  const handleJumpToActive = useCallback(() => {
    if (activeRowIndex >= 0) {
      const offset = itemLayouts.offsets[activeRowIndex] ?? 0;
      const length = itemLayouts.lengths[activeRowIndex] ?? 0;
      flatListRef.current?.scrollToOffset({
        offset: Math.max(0, offset - (viewportHeight - length) / 2),
        animated: true,
      });
      return;
    }

    if (jumpDirection !== "hidden") return;

    pendingScrollTargetKeyRef.current =
      activeKey ?? (activeWorkspaceKey ? `workspace:${activeWorkspaceKey}` : null);
    setSearchQuery("");
    setAttentionFilter(null);

    if (!revealAncestorsForTarget(activeKey, activeWorkspaceKey)) {
      pendingScrollTargetKeyRef.current = null;
    }
  }, [
    activeRowIndex,
    itemLayouts,
    viewportHeight,
    jumpDirection,
    revealAncestorsForTarget,
    activeKey,
    activeWorkspaceKey,
  ]);

  const handleMoveStep = useCallback(
    (row: Row, direction: "up" | "down") => {
      if (row.kind === "thread" && row.pinned && !row.isSubagent) {
        const visiblePinnedKeys = rowsListRef.current
          .filter(
            (candidate): candidate is Extract<Row, { kind: "thread" }> =>
              candidate.kind === "thread" && candidate.pinned && !candidate.isSubagent,
          )
          .map((candidate) => candidate.thread.key);
        edit((current) => stepPin(current, row.thread.key, direction, visiblePinnedKeys));
        return;
      }
      if ("order" in row && row.order !== null) {
        const { list, key } = row.order;
        const siblingKeys = getOrderScopeKeys(rowsListRef.current, row.order);
        edit((current) => stepInOrder(current, list, key, direction, siblingKeys));
        return;
      }
      if (row.kind === "group") {
        edit((current) => stepGroup(current, row.groupId, direction));
        return;
      }
      if (row.kind === "project") {
        const sectionEntries = rowsListRef.current
          .filter(
            (candidate): candidate is Extract<Row, { kind: "project" }> =>
              candidate.kind === "project" && candidate.group === row.group,
          )
          .map((candidate) => candidate.placements.map((placement) => placement.key));
        const keys = row.placements.map((placement) => placement.key);
        edit((current) =>
          stepProject(current, keys, direction, sectionEntries, shownUngroupedRef.current),
        );
      }
    },
    [edit],
  );

  const openMenuRef = useRef(handleOpenMenu);
  const editRef = useRef(edit);
  openMenuRef.current = handleOpenMenu;
  editRef.current = edit;

  const openAdjacentThread = useCallback((direction: 1 | -1) => {
    const target = pickAdjacentThread(rowsListRef.current, activeKeyRef.current, direction);
    if (!target) return;
    pendingScrollTargetKeyRef.current = target.key;
    navigationRef.current.openAgent(target.ref);
    if (compactRef.current) dismissRef.current();
  }, []);

  const shortcutsEnabled = !displayOpen && filterAnchor === null && menu === null && editing === null;

  useActionHandler(
    ACTION_NEXT_THREAD,
    () => {
      openAdjacentThread(1);
    },
    { enabled: shortcutsEnabled },
  );

  useActionHandler(
    ACTION_PREV_THREAD,
    () => {
      openAdjacentThread(-1);
    },
    { enabled: shortcutsEnabled },
  );

  useActionHandler(
    ACTION_NEXT_ATTENTION,
    () => {
      const currentInput = buildRowsInputRef.current;
      const expandedRows = buildRows({
        ...currentInput,
        layout: { ...currentInput.layout, collapsed: [], foldedThreads: [] },
        expanded: new Set(threadsRef.current.map((thread) => thread.key)),
        disableEmptyFold: true,
        showAllIdle: true,
      });
      const target = pickNextAttentionThread(expandedRows, activeKeyRef.current);
      if (!target) {
        toastRef.current.show(
          currentInput.filter
            ? "No threads need attention in this filter"
            : "No threads need attention",
        );
        return;
      }

      const visibleInCurrent = rowsListRef.current.some(
        (row) => row.kind === "thread" && row.thread.key === target.key,
      );
      if (!visibleInCurrent) {
        setSearchQuery("");
        setAttentionFilter(null);
        revealAncestorsForTarget(target.key, target.workspaceKey);
      }

      pendingScrollTargetKeyRef.current = target.key;
      if (target.key === activeKeyRef.current) {
        const idx = activeRowIndexRef.current;
        const vh = viewportHeightRef.current;
        if (idx >= 0 && vh > 0) {
          pendingScrollTargetKeyRef.current = null;
          const layouts = itemLayoutsRef.current;
          const offset = layouts.offsets[idx] ?? 0;
          const length = layouts.lengths[idx] ?? 0;
          flatListRef.current?.scrollToOffset({
            offset: Math.max(0, offset - (vh - length) / 2),
            animated: true,
          });
        }
      } else {
        navigationRef.current.openAgent(target.ref);
      }
      if (compactRef.current) dismissRef.current();
    },
    { enabled: shortcutsEnabled },
  );

  useActionHandler(
    ACTION_FOCUS_SEARCH,
    () => {
      if (!layoutRef.current.showSearch) {
        editRef.current((current) => setShowSearch(current, true));
      }
      setSearchFocusToken((prev) => prev + 1);
    },
    { enabled: shortcutsEnabled },
  );

  useEffect(() => {
    if (!IS_WEB || compact) return;
    const node = rootRef.current;
    if (!node) return;
    return attachContextMenuHandler(node, (rowKey, x, y) => {
      openMenuRef.current(rowKey, x, y);
    });
  }, [compact]);

  useEffect(() => {
    if (!canDrag) return;
    const node = rootRef.current;
    if (!node) return;
    return attachListHandlers(node, {
      onDragStart(rowKey) {
        activeDragKeyRef.current = rowKey;
        const row = rowsRef.current.get(rowKey);
        setDraggingThread(Boolean(row && row.kind === "thread" && !row.isSubagent && !row.pinned));
        setDropIndicator(null);
      },
      canDrop(draggedKey, targetKey, lowerHalf) {
        return (
          resolveDrop(
            rowsListRef.current,
            draggedKey,
            targetKey,
            lowerHalf,
            shownUngroupedRef.current,
          ) !== null
        );
      },
      onDragOver(targetKey, lowerHalf) {
        const draggedKey = activeDragKeyRef.current;
        const resolution = draggedKey
          ? resolveDrop(
              rowsListRef.current,
              draggedKey,
              targetKey,
              lowerHalf,
              shownUngroupedRef.current,
            )
          : null;
        const next = resolution ? resolution.indicator : null;
        setDropIndicator((prev) => {
          if (prev?.targetKey === next?.targetKey && prev?.position === next?.position) {
            return prev;
          }
          return next;
        });
      },
      onDrop(draggedKey, targetKey, lowerHalf) {
        const resolution = resolveDrop(
          rowsListRef.current,
          draggedKey,
          targetKey,
          lowerHalf,
          shownUngroupedRef.current,
        );
        activeDragKeyRef.current = null;
        setDraggingThread(false);
        setDropIndicator(null);
        if (resolution) {
          editRef.current(resolution.edit);
        }
      },
      onDragCancel() {
        activeDragKeyRef.current = null;
        setDraggingThread(false);
        setDropIndicator(null);
      },
    });
  }, [canDrag]);

  const handleOpenPullRequest = useCallback(
    (url: string) => {
      void openExternalUrl(url).catch((err: unknown) => {
        toast.error(err instanceof Error ? err.message : String(err));
      });
    },
    [toast],
  );

  const handleRegisterRow = useCallback(
    (node: unknown, key: string, draggable: boolean) => {
      registerRowElement(node, key, draggable && canDrag);
    },
    [canDrag],
  );

  const registerPinBar = useCallback((node: unknown) => {
    registerRowElement(node, PIN_BAR_TARGET, false);
  }, []);

  const registerFooter = useCallback((node: unknown) => {
    registerRowElement(node, FOOTER_TARGET, false);
  }, []);

  const handleSelectGroupBy = useCallback(
    (nextGroupBy: GroupBy) => {
      edit((current) => setGroupBy(current, nextGroupBy));
    },
    [edit],
  );

  const handleSelectSort = useCallback(
    (nextSort: LayoutSort) => {
      edit((current) => setSort(current, nextSort));
    },
    [edit],
  );

  const handleSelectDensity = useCallback(
    (nextDensity: LayoutDensity) => {
      edit((current) => setDensity(current, nextDensity));
    },
    [edit],
  );

  const handleToggleDisplayOption = useCallback(
    (key: DisplayBooleanKey) => {
      edit((current) => setDisplayOption(current, key, !current[key]));
    },
    [edit],
  );

  const handleResetDisplay = useCallback(() => {
    edit(resetDisplayOptions);
  }, [edit]);

  const getItemLayout = useCallback(
    (_data: ArrayLike<Row> | null | undefined, index: number) => ({
      length: itemLayouts.lengths[index] ?? 0,
      offset: itemLayouts.offsets[index] ?? 0,
      index,
    }),
    [itemLayouts],
  );

  const extraData = useMemo(
    () => ({
      compact,
      density: layout.density,
      showProjectIcons: layout.showProjectIcons,
      colorProviderIcons: layout.colorProviderIcons,
      showActivityTime: layout.showActivityTime,
      showHeadingCounts: layout.showHeadingCounts,
      showIndentGuides: layout.showIndentGuides,
      showPullRequests: layout.showPullRequests,
      showPrChecks: layout.showPrChecks,
      showPrReview: layout.showPrReview,
      showPrConflicts: layout.showPrConflicts,
      rowMetaOptions,
      minuteNow,
      theme,
      fontSizes,
      dropIndicator,
      editingKey: editing?.rowKey ?? null,
      pendingTitles,
      pendingProjectNames,
      removingProjects,
      isFiltering,
      reorderLocked,
    }),
    [
      displayedRows,
      compact,
      layout.density,
      layout.showProjectIcons,
      layout.colorProviderIcons,
      layout.showActivityTime,
      layout.showHeadingCounts,
      layout.showIndentGuides,
      layout.showPullRequests,
      layout.showPrChecks,
      layout.showPrReview,
      layout.showPrConflicts,
      rowMetaOptions,
      minuteNow,
      theme,
      fontSizes,
      dropIndicator,
      editing,
      pendingTitles,
      pendingProjectNames,
      removingProjects,
      isFiltering,
      reorderLocked,
    ],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: Row; index: number }) => {
      const dropPosition =
        dropIndicator && dropIndicator.targetKey === item.key
          ? dropIndicator.position
          : null;
      const branchName = rowBranch(item, rowMetaOptions);
      const diffStat = rowDiffStat(item, rowMetaOptions);
      const indentGuideWidths = Array.from({ length: item.depth }, (_, level) => {
        const ancestor = displayedRows
          .slice(0, index)
          .reverse()
          .find((candidate) => candidate.depth === level);
        if (ancestor?.kind === "project") {
          return layout.showProjectIcons ? (compact ? 22 : 18) : 0;
        }
        if (ancestor?.kind === "host_section") return compact ? 22 : 18;
        return ICON_SLOT_WIDTH;
      });
      let pendingProjectName: string | null = null;
      let removing = false;
      let partiallyRemoving = false;
      if (item.kind === "project") {
        for (const placement of item.placements) {
          if (pendingProjectName === null && pendingProjectNames[placement.key] !== undefined) {
            pendingProjectName = pendingProjectNames[placement.key];
          }
        }
        removing =
          item.placements.length > 0 &&
          item.placements.every((placement) => Boolean(removingProjects[placement.key]));
        partiallyRemoving =
          !removing &&
          item.placements.some((placement) => Boolean(removingProjects[placement.key]));
      } else if (item.kind === "host" && item.placement !== null) {
        removing = Boolean(removingProjects[item.placement.key]);
      }
      const hasMenu =
        item.kind === "host"
          ? item.placement !== null
          : item.kind !== "host_section" || (item.order !== null && !reorderLocked);
      return (
        <SidebarRowItem
          row={item}
          topGap={sectionTopGap(item, index, displayedRows[index - 1])}
          compact={compact}
          density={layout.density}
          showProjectIcons={layout.showProjectIcons}
          colorProviderIcons={layout.colorProviderIcons}
          showActivityTime={layout.showActivityTime}
          showHeadingCounts={layout.showHeadingCounts}
          showIndentGuides={layout.showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showPullRequests={layout.showPullRequests}
          showPrChecks={layout.showPrChecks}
          showPrReview={layout.showPrReview}
          showPrConflicts={layout.showPrConflicts}
          branchName={branchName}
          diffAdditions={diffStat?.additions ?? 0}
          diffDeletions={diffStat?.deletions ?? 0}
          minuteNow={minuteNow}
          theme={theme}
          fontSizes={fontSizes}
          dropPosition={dropPosition}
          isEditing={editing?.rowKey === item.key}
          pendingTitle={
            item.kind === "thread" ? (pendingTitles[item.thread.key] ?? null) : null
          }
          pendingProjectName={pendingProjectName}
          removing={removing}
          partiallyRemoving={partiallyRemoving}
          onPress={handleRowPress}
          onLongPress={IS_WEB || !hasMenu ? undefined : handleLongPress}
          onQuickArchive={handleQuickArchive}
          onNewThread={handleNewThread}
          onOpenMenu={hasMenu ? handleOpenMenu : undefined}
          onOpenPullRequest={handleOpenPullRequest}
          onToggleThreadFold={isFiltering ? undefined : handleToggleThreadFold}
          onEditCommit={handleEditCommit}
          onEditCancel={handleEditCancel}
          onUnhideProject={handleUnhideProject}
          onUnhideAllProjects={handleUnhideAllProjects}
          onRegisterRow={handleRegisterRow}
        />
      );
    },
    [
      displayedRows,
      compact,
      layout.density,
      layout.showProjectIcons,
      layout.colorProviderIcons,
      layout.showActivityTime,
      layout.showHeadingCounts,
      layout.showIndentGuides,
      layout.showPullRequests,
      layout.showPrChecks,
      layout.showPrReview,
      layout.showPrConflicts,
      rowMetaOptions,
      minuteNow,
      theme,
      fontSizes,
      dropIndicator,
      editing,
      pendingTitles,
      pendingProjectNames,
      removingProjects,
      isFiltering,
      reorderLocked,
      handleRowPress,
      handleLongPress,
      handleQuickArchive,
      handleNewThread,
      handleOpenMenu,
      handleOpenPullRequest,
      handleToggleThreadFold,
      handleEditCommit,
      handleEditCancel,
      handleUnhideProject,
      handleUnhideAllProjects,
      handleRegisterRow,
    ],
  );

  const topHeight = headerHeight(compact);
  const pinBarHighlighted = dropIndicator?.targetKey === PIN_BAR_TARGET;
  const footerHighlighted = dropIndicator?.targetKey === FOOTER_TARGET;
  const showPinHint = draggingThread && !hasPinnedSection;

  const toAnchor = (x?: number, y?: number): PopoverAnchor => ({
    x: typeof x === "number" && Number.isFinite(x) ? x : 240,
    y: typeof y === "number" && Number.isFinite(y) ? y : topHeight + 48,
  });
  const openDisplayOptions = (x?: number, y?: number) => setDisplayAnchor(toAnchor(x, y));
  const openFilter = (x?: number, y?: number) => setFilterAnchor(toAnchor(x, y));
  const closeDisplayOptions = useCallback(() => setDisplayAnchor(null), []);
  const closeFilter = useCallback(() => setFilterAnchor(null), []);
  const clearFilter = useCallback(() => setFilter(EMPTY_FILTER), [setFilter]);

  const listFooter = useMemo(
    () => (
      <View
        ref={registerFooter}
        style={[
          styles.footer,
          footerHighlighted
            ? {
                borderTopWidth: 2,
                borderTopColor: theme.colors.accent,
                backgroundColor: theme.colors.surface1,
              }
            : undefined,
        ]}
      />
    ),
    [registerFooter, footerHighlighted, theme],
  );

  const menuRow = menu ? (rowsByKey.get(menu.rowKey) ?? null) : null;
  const menuOptions = useMemo(
    () => getMenuOptionsForRow(menuRow),
    [getMenuOptionsForRow, menuRow, layout, displayedRows, threads, activeKey],
  );
  const menuRowLabel = menuRow ? getRowLabel(menuRow, pendingTitles, pendingProjectNames) : "";

  return (
    <View ref={rootRef} style={[styles.root, { backgroundColor: theme.colors.surface0 }]}>
      <View
        ref={registerPinBar}
        style={[
          styles.header,
          {
            height: topHeight,
            borderBottomWidth: pinBarHighlighted ? 1 : 0,
            borderBottomColor: pinBarHighlighted
              ? theme.colors.accent
              : "transparent",
            backgroundColor: pinBarHighlighted
              ? theme.colors.surface1
              : theme.colors.surface0,
          },
        ]}
      >
        <View style={styles.headerLead}>
          <Text
            numberOfLines={1}
            style={[
              styles.headerTitle,
              {
                color: showPinHint
                  ? theme.colors.accent
                  : theme.colors.foreground,
                fontSize: Math.round((compact ? 20 : 16) * (fontSizes.base / 14)),
              },
            ]}
          >
            {showPinHint ? "Drop here to pin" : "Threads"}
          </Text>
          {layout.groupBy !== "project" && !showPinHint ? (
            <GroupByPill
              label={GROUP_BY_LABELS[layout.groupBy]}
              compact={compact}
              theme={theme}
              fontSizes={fontSizes}
              onPress={openDisplayOptions}
            />
          ) : null}
        </View>
        <View style={styles.headerActions}>
          {layout.groupBy !== "recent" ? (
            <HeaderIconButton
              iconName={hasExpandedSection ? "ChevronsDownUp" : "ChevronsUpDown"}
              label={hasExpandedSection ? "Collapse all" : "Expand all"}
              color={theme.colors.foregroundMuted}
              activeColor={theme.colors.foreground}
              hoverBg={theme.colors.surface2}
              disabled={isFiltering}
              compact={compact}
              onPress={handleToggleCollapseAll}
            />
          ) : null}
          <HeaderIconButton
            iconName="ListChecks"
            label="Bulk archive"
            color={theme.colors.foregroundMuted}
            activeColor={theme.colors.foreground}
            hoverBg={theme.colors.surface2}
            active={bulkArchiveScope !== null}
            compact={compact}
            onPress={() => setBulkArchiveScope({ title: "Bulk archive" })}
          />
          {layout.groupBy === "project" ? (
            <HeaderIconButton
              iconName="FolderPlus"
              label="New group"
              color={theme.colors.foregroundMuted}
              activeColor={theme.colors.foreground}
              hoverBg={theme.colors.surface2}
              active={dialog?.kind === "new_group"}
              compact={compact}
              onPress={() => setDialog({ kind: "new_group" })}
            />
          ) : null}
          {filterOptions.hosts.length > 0 || filterOptions.projects.length > 1 ? (
            <HeaderIconButton
              iconName="ListFilter"
              label="Filter"
              color={
                filterMatches !== null ? theme.colors.foreground : theme.colors.foregroundMuted
              }
              activeColor={theme.colors.foreground}
              hoverBg={theme.colors.surface2}
              active={filterAnchor !== null || filterMatches !== null}
              compact={compact}
              onPress={openFilter}
            />
          ) : null}
          <HeaderIconButton
            iconName="SlidersHorizontal"
            label="Display options"
            color={theme.colors.foregroundMuted}
            activeColor={theme.colors.foreground}
            hoverBg={theme.colors.surface2}
            active={displayOpen}
            compact={compact}
            onPress={openDisplayOptions}
          />
        </View>
      </View>

      {layout.showSearch ? (
        <SearchBox
          value={searchQuery}
          onChange={setSearchQuery}
          theme={theme}
          fontSizes={fontSizes}
          compact={compact}
          focusToken={searchFocusToken}
        />
      ) : null}

      {filterMatches !== null ? (
        <FilterBar
          label={filterLabel(filterOptions)}
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onPress={openFilter}
          onClear={clearFilter}
        />
      ) : null}

      {showAttentionFilters ? (
        <AttentionFilterBar
          counts={attentionCounts}
          activeFilter={attentionFilter}
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onChange={setAttentionFilter}
        />
      ) : null}

      {error !== null ? (
        <View
          style={[
            styles.errorBanner,
            {
              borderBottomColor: theme.colors.border,
              backgroundColor: theme.colors.surface1,
            },
          ]}
        >
          <Text
            numberOfLines={2}
            style={[
              styles.errorText,
              { color: theme.colors.statusDanger, fontSize: fontSizes.xs },
            ]}
          >
            {error}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retry loading layout"
            onPress={() => void reload()}
            style={[
              styles.retryButton,
              { borderColor: theme.colors.border },
            ]}
          >
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: fontSizes.xs,
                fontWeight: "500",
              }}
            >
              Retry
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={styles.listContainer}
        onLayout={(event) => {
          const height = event.nativeEvent.layout.height;
          setViewportHeight((prev) => (Math.abs(prev - height) > 0.5 ? height : prev));
        }}
      >
        {loading ? (
          <View style={styles.centered}>
            <Loading />
          </View>
        ) : displayedRows.length === 0 ? (
          <>
            <View style={styles.centered}>
              <Text
                style={{
                  color: theme.colors.foregroundMuted,
                  fontSize: fontSizes.sm,
                }}
              >
                {isFiltering
                  ? "No matching threads"
                  : filterMatches !== null
                    ? "No threads match this filter"
                    : "No threads yet"}
              </Text>
              {attentionFilter !== null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Show all threads"
                  onPress={() => setAttentionFilter(null)}
                  style={[
                    styles.showAllFilterButton,
                    {
                      borderColor: theme.colors.border,
                      backgroundColor: theme.colors.surface1,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: theme.colors.foreground,
                      fontSize: fontSizes.xs,
                      fontWeight: "500",
                    }}
                  >
                    Show all
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <JumpToActivePill
              direction={jumpDirection}
              theme={theme}
              fontSizes={fontSizes}
              compact={compact}
              onPress={handleJumpToActive}
            />
          </>
        ) : (
          <>
            <FlatList
              ref={flatListRef}
              data={displayedRows}
              keyExtractor={(row) => row.key}
              renderItem={renderItem}
              getItemLayout={getItemLayout}
              extraData={extraData}
              ListFooterComponent={listFooter}
              contentContainerStyle={styles.listContent}
              removeClippedSubviews={false}
              scrollEventThrottle={32}
              onScroll={(event) => {
                const y = event.nativeEvent.contentOffset.y;
                scrollYRef.current = y;
                setScrollOffscreen(
                  computeOffscreen(activeRowIndex, itemLayouts, y, viewportHeight),
                );
              }}
            />
            <JumpToActivePill
              direction={jumpDirection}
              theme={theme}
              fontSizes={fontSizes}
              compact={compact}
              onPress={handleJumpToActive}
            />
          </>
        )}
      </View>

      <OptionsPopover
        title="Display"
        anchor={displayAnchor}
        compact={compact}
        theme={theme}
        fontSizes={fontSizes}
        onClose={closeDisplayOptions}
      >
        <DisplayOptionsBody
          layout={layout}
          theme={theme}
          fontSizes={fontSizes}
          compact={compact}
          variant="popover"
          hostLabel={ownHostLabel}
          onSelectGroupBy={handleSelectGroupBy}
          onSelectSort={handleSelectSort}
          onSelectDensity={handleSelectDensity}
          onToggleOption={handleToggleDisplayOption}
          onResetDisplay={handleResetDisplay}
        />
      </OptionsPopover>

      <OptionsPopover
        title="Filter"
        anchor={filterAnchor}
        compact={compact}
        theme={theme}
        fontSizes={fontSizes}
        onClose={closeFilter}
      >
        <FilterPanelBody
          options={filterOptions}
          active={filterMatches !== null}
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={(dimension, option) =>
            setFilter(toggleFilterOption(filter, dimension, option))
          }
          onClear={clearFilter}
        />
      </OptionsPopover>

      <RowMenu
        menu={menu}
        row={menuRow}
        rowLabel={menuRowLabel}
        menuOptions={menuOptions}
        compact={compact}
        theme={theme}
        fontSizes={fontSizes}
        onClose={handleCloseMenu}
        onStartInlineRename={handleStartInlineRename}
        onCommitThreadRename={commitThreadRename}
        onCommitWorkspaceRename={commitWorkspaceRename}
        onCommitProjectRename={commitProjectRename}
        onCommitGroupRename={commitGroupRename}
        onCommitGroupEdit={handleEditGroup}
        onCopyBranch={handleCopyBranch}
        onCopyPath={handleCopyPath}
        onMarkThreadRead={handleMarkThreadRead}
        onMarkWorkspaceRead={handleMarkWorkspaceRead}
        onMarkWorkspaceUnread={handleMarkWorkspaceUnread}
        onPin={handlePin}
        onUnpin={handleUnpin}
        onNewThread={handleNewThread}
        onMoveProjectToGroup={handleMoveProjectToGroup}
        onOpenCreateGroupDialog={(movePlacements) =>
          setDialog({ kind: "new_group", movePlacements })
        }
        onCreateGroupAndMove={handleCreateGroup}
        onOpenEditGroupDialog={(groupId, name, color, icon) =>
          setDialog({ kind: "edit_group", groupId, name, color, icon })
        }
        onHideProject={handleHideProject}
        onOpenBulkArchive={setBulkArchiveScope}
        getGroupProjectKeys={getGroupProjectKeys}
        getRemoveProjectInfo={getRemoveProjectInfo}
        onOpenRemoveProjectDialog={(info) => setDialog({ kind: "remove_project", info })}
        onRemoveProject={handleRemoveProject}
        onOpenDeleteGroupDialog={(groupId, groupName) =>
          setDialog({ kind: "delete_group", groupId, groupName })
        }
        onDeleteGroup={handleDeleteGroup}
        onMoveStep={handleMoveStep}
        getArchiveThreadDecision={getArchiveThreadDecision}
        onOpenArchiveThreadDialog={(thread, workspace, threadTitle, decision) =>
          setDialog({ kind: "archive_thread", thread, workspace, threadTitle, decision })
        }
        onArchiveThreadImmediate={handleArchiveThreadImmediate}
        onArchiveThreadOnly={handleArchiveThreadImmediate}
        onArchiveThreadAndWorkspace={handleArchiveThreadAndWorkspace}
        getWorkspaceArchiveInfo={getWorkspaceArchiveInfo}
        onOpenArchiveWorkspaceDialog={(workspace, workspaceName, threadCount, pinnedKeys) =>
          setDialog({
            kind: "archive_workspace",
            workspace,
            workspaceName,
            threadCount,
            pinnedKeys,
          })
        }
        onArchiveWorkspace={handleArchiveWorkspaceConfirm}
      />

      <DesktopDialogHost
        dialog={dialog}
        theme={theme}
        fontSizes={fontSizes}
        onClose={() => setDialog(null)}
        onCreateGroup={handleCreateGroup}
        onEditGroup={handleEditGroup}
        onDeleteGroup={handleDeleteGroup}
        onArchiveThreadOnly={handleArchiveThreadImmediate}
        onArchiveThreadAndWorkspace={handleArchiveThreadAndWorkspace}
        onArchiveWorkspace={handleArchiveWorkspaceConfirm}
        onForceArchiveWorkspace={handleForceArchiveWorkspace}
        onRemoveProject={handleRemoveProject}
        onHideInstead={handleHideProject}
      />

      <BulkArchiveModal
        open={bulkArchiveScope !== null}
        title={bulkArchiveScope?.title ?? "Bulk archive"}
        items={bulkArchiveItems}
        theme={theme}
        fontSizes={fontSizes}
        compact={compact}
        onArchiveWorkspace={handleBulkArchiveWorkspace}
        onClose={() => setBulkArchiveScope(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 12,
    paddingRight: ROW_PADDING_RIGHT,
  },
  headerLead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flexShrink: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontWeight: "600",
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  groupByPill: {
    height: 20,
    paddingHorizontal: 7,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: "center",
    flexShrink: 0,
  },
  groupByPillCompact: {
    height: 24,
    paddingHorizontal: 9,
    borderRadius: 12,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    flexShrink: 0,
  },
  headerButton: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  headerButtonCompact: {
    width: 32,
    height: 32,
  },
  headerButtonDisabled: {
    opacity: 0.5,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    paddingRight: ROW_PADDING_RIGHT,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
  errorText: {
    flex: 1,
  },
  retryButton: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
  },
  showAllFilterButton: {
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  listContainer: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    paddingTop: LIST_PADDING_TOP,
  },
  footer: {
    height: FOOTER_HEIGHT,
  },
});
