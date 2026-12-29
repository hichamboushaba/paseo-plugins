// Adapted from bb's thread list (https://github.com/get-bb/bb, MIT, Copyright (c) 2026 Michael Yong).
import type { LayoutSort } from "../../shared/layout.js";
import type { HeldReadStatus, Thread, ThreadState, Workspace } from "./types.js";

export const DEFAULT_THREAD_TITLE = "New thread";
export const MAX_VISIBLE_RUNNING_SUBAGENTS = 5;

const STATE_ORDER: readonly ThreadState[] = [
  "needs_input",
  "failed",
  "running",
  "waiting",
  "unread",
  "none",
];

export function compareKeys(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

export function compareManualOrder(
  leftKey: string,
  leftCreatedAt: number,
  rightKey: string,
  rightCreatedAt: number,
  savedIndex: ReadonlyMap<string, number>,
): number {
  const leftIdx = savedIndex.get(leftKey);
  const rightIdx = savedIndex.get(rightKey);
  if (leftIdx !== undefined && rightIdx !== undefined) return leftIdx - rightIdx;
  if (leftIdx !== undefined) return 1;
  if (rightIdx !== undefined) return -1;
  return rightCreatedAt - leftCreatedAt || compareKeys(leftKey, rightKey);
}

export function threadTitle(thread: Thread): string {
  return thread.title !== null && thread.title.trim().length > 0
    ? thread.title
    : DEFAULT_THREAD_TITLE;
}

export function singleThreadWorkspaceTitle(
  workspace: Workspace,
  projectName: string | null,
): string | null {
  const trimmed = workspace.title?.trim() ?? "";
  if (trimmed.length === 0) return null;
  const lower = trimmed.toLowerCase();
  if (
    workspace.branch !== null &&
    workspace.branch.trim().length > 0 &&
    lower === workspace.branch.trim().toLowerCase()
  ) {
    return null;
  }
  if (
    projectName !== null &&
    projectName.trim().length > 0 &&
    lower === projectName.trim().toLowerCase()
  ) {
    return null;
  }
  return trimmed;
}

export function isRunning(thread: Thread): boolean {
  return (
    thread.status === "running" ||
    thread.status === "initializing" ||
    thread.attentionReason === "permission" ||
    thread.hasPendingPermission === true
  );
}

export function threadState(thread: Thread, isSubagent = false): ThreadState {
  if (thread.hasPendingPermission === true || thread.attentionReason === "permission") {
    return "needs_input";
  }
  if (
    (thread.requiresAttention && thread.attentionReason === "error") ||
    (isSubagent && thread.status === "error")
  ) {
    return "failed";
  }
  if (thread.status === "running" || thread.status === "initializing") return "running";
  if ((thread.waitingOn ?? thread.backgroundWorkCount) > 0) return "waiting";
  if (thread.requiresAttention && !isSubagent) return "unread";
  return "none";
}

export function mostUrgentState(states: Iterable<ThreadState>): ThreadState {
  let best = STATE_ORDER.length - 1;
  for (const state of states) {
    const rank = STATE_ORDER.indexOf(state);
    if (rank !== -1 && rank < best) {
      best = rank;
    }
  }
  return STATE_ORDER[best] ?? "none";
}

function isUnreadFirst(thread: Thread, isTopLevel: boolean, held: HeldReadStatus | null): boolean {
  if (!isTopLevel || isRunning(thread)) return false;
  return held !== null && thread.key === held.key ? held.unread : thread.requiresAttention;
}

export function compareThreads(
  left: Thread,
  right: Thread,
  sort: LayoutSort,
  unreadFirst: boolean,
  isTopLevel: boolean,
  held: HeldReadStatus | null,
  getTitle: (thread: Thread) => string = threadTitle,
): number {
  if (unreadFirst && isTopLevel) {
    const unreadDelta =
      Number(isUnreadFirst(right, true, held)) - Number(isUnreadFirst(left, true, held));
    if (unreadDelta !== 0) return unreadDelta;
  }

  if (sort === "title") {
    return getTitle(left).localeCompare(getTitle(right)) || compareKeys(left.key, right.key);
  }
  if (sort === "created") {
    return right.createdAt - left.createdAt || compareKeys(left.key, right.key);
  }

  const leftRunning = isRunning(left);
  const rightRunning = isRunning(right);
  if (leftRunning !== rightRunning) return leftRunning ? -1 : 1;
  if (leftRunning) {
    return right.createdAt - left.createdAt || compareKeys(left.key, right.key);
  }
  return (
    right.lastActivityAt - left.lastActivityAt ||
    right.createdAt - left.createdAt ||
    compareKeys(left.key, right.key)
  );
}

export interface NestedThreads {
  visible: Thread[];
  threadByKey: Map<string, Thread>;
  topLevel: Thread[];
  childrenByParent: Map<string, Thread[]>;
}

export function nestThreads(
  threads: readonly Thread[],
  workspaceByKey: ReadonlyMap<string, Workspace>,
): NestedThreads {
  const rawVisible = threads.filter((thread) => {
    const workspace = workspaceByKey.get(thread.workspaceKey);
    return !thread.background && workspace !== undefined && !workspace.background;
  });
  const rawByKey = new Map<string, Thread>();
  for (const thread of rawVisible) {
    rawByKey.set(thread.key, thread);
  }

  const reachesRootCache = new Map<string, boolean>();
  const reachesLiveRoot = (thread: Thread): boolean => {
    const cached = reachesRootCache.get(thread.key);
    if (cached !== undefined) return cached;

    const chain: string[] = [];
    const visiting = new Set<string>();
    let current: Thread | undefined = thread;
    let alive = false;

    while (current) {
      const known = reachesRootCache.get(current.key);
      if (known !== undefined) {
        alive = known;
        break;
      }
      if (visiting.has(current.key)) {
        alive = false;
        break;
      }
      visiting.add(current.key);
      chain.push(current.key);
      if (current.parentKey === null) {
        alive = true;
        break;
      }
      current = rawByKey.get(current.parentKey);
    }

    for (const key of chain) {
      reachesRootCache.set(key, alive);
    }
    return alive;
  };

  const visible = rawVisible.filter(reachesLiveRoot);
  const threadByKey = new Map<string, Thread>();
  for (const thread of visible) {
    threadByKey.set(thread.key, thread);
  }

  const topLevel: Thread[] = [];
  const childrenByParent = new Map<string, Thread[]>();
  for (const thread of visible) {
    if (thread.parentKey === null) {
      topLevel.push(thread);
    } else {
      const list = childrenByParent.get(thread.parentKey);
      if (list) {
        list.push(thread);
      } else {
        childrenByParent.set(thread.parentKey, [thread]);
      }
    }
  }

  return { visible, threadByKey, topLevel, childrenByParent };
}

/** Keeps the threads in the given workspaces, plus the parents needed to reach them. */
export function filterNestedThreads(
  nested: NestedThreads,
  workspaceKeys: ReadonlySet<string>,
): Pick<NestedThreads, "topLevel" | "childrenByParent"> {
  const kept = new Set<string>();
  for (const thread of nested.visible) {
    if (!workspaceKeys.has(thread.workspaceKey)) continue;
    let current: Thread | undefined = thread;
    while (current && !kept.has(current.key)) {
      kept.add(current.key);
      current =
        current.parentKey !== null ? nested.threadByKey.get(current.parentKey) : undefined;
    }
  }
  const childrenByParent = new Map<string, Thread[]>();
  for (const [parentKey, children] of nested.childrenByParent) {
    const keptChildren = children.filter((child) => kept.has(child.key));
    if (keptChildren.length > 0) childrenByParent.set(parentKey, keptChildren);
  }
  return {
    topLevel: nested.topLevel.filter((thread) => kept.has(thread.key)),
    childrenByParent,
  };
}

export interface SubagentFoldResult {
  shown: Thread[];
  hidden: Thread[];
  hiddenRunning: number;
}

export function foldSubagents(
  sortedChildren: readonly Thread[],
  threadByKey: ReadonlyMap<string, Thread>,
  workspaceByKey: ReadonlyMap<string, Workspace>,
  childrenByParent: ReadonlyMap<string, readonly Thread[]>,
): SubagentFoldResult {
  function stays(thread: Thread): boolean {
    const parent = thread.parentKey !== null ? threadByKey.get(thread.parentKey) : undefined;
    if (
      parent !== undefined &&
      thread.workspaceKey !== parent.workspaceKey &&
      workspaceByKey.get(thread.workspaceKey)?.kind === "worktree"
    ) {
      return true;
    }
    return (childrenByParent.get(thread.key) ?? []).some(stays);
  }

  function subtreeRunning(thread: Thread): boolean {
    if (isRunning(thread)) return true;
    return (childrenByParent.get(thread.key) ?? []).some(subtreeRunning);
  }

  const shown: Thread[] = [];
  const hidden: Thread[] = [];
  let shownRunning = 0;
  let hiddenRunning = 0;

  for (const child of sortedChildren) {
    if (stays(child)) {
      shown.push(child);
      continue;
    }
    const running = subtreeRunning(child);
    if (running && shownRunning < MAX_VISIBLE_RUNNING_SUBAGENTS) {
      shownRunning += 1;
      shown.push(child);
    } else {
      if (running) hiddenRunning += 1;
      hidden.push(child);
    }
  }

  return { shown, hidden, hiddenRunning };
}
