// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import { compareKeys, mostUrgentState, nestThreads, threadState } from "./threads.js";
import type {
  Project,
  PullRequest,
  Thread,
  ThreadState,
  Workspace,
  WorkspaceGitStatus,
} from "./types.js";

export const BULK_IDLE_MS = 7 * 24 * 60 * 60 * 1000;

export type BulkHoldReason =
  | "running"
  | "needs_input"
  | "waiting"
  | "pinned"
  | "open"
  | "open_pr"
  | "dirty"
  | "unpushed";
export type BulkArchiveChip = "done" | "merged" | "idle" | "all" | "none";
export type BulkArchiveScope = { projectKeys: readonly string[] } | null;

export interface BulkArchiveItem {
  workspace: Workspace;
  projectName: string;
  title: string;
  status: ThreadState;
  threadCount: number;
  latestActivityAt: number;
  pullRequest: PullRequest | null;
  hasOpenPr: boolean;
  isMergedPr: boolean;
  hasPinnedThread: boolean;
  isOpen: boolean;
  isIdle7d: boolean;
  aheadOfOrigin: number;
  heldReasons: readonly BulkHoldReason[];
}

export interface BuildBulkArchiveItemsInput {
  workspaces: readonly Workspace[];
  threads: readonly Thread[];
  projects: readonly Project[];
  pullRequests: Readonly<Record<string, PullRequest>>;
  gitStatus?: Readonly<Record<string, WorkspaceGitStatus>>;
  pinnedKeys: ReadonlySet<string>;
  activeWorkspaceKey: string | null;
  now: number;
  scope?: BulkArchiveScope;
}

export function buildBulkArchiveItems(input: BuildBulkArchiveItemsInput): BulkArchiveItem[] {
  const {
    workspaces,
    threads,
    projects,
    pullRequests,
    gitStatus,
    pinnedKeys,
    activeWorkspaceKey,
    now,
    scope = null,
  } = input;

  const projectNames = new Map<string, string>();
  for (const project of projects) {
    projectNames.set(project.key, project.name);
  }

  const scopeKeys = scope ? new Set(scope.projectKeys) : null;
  const workspaceByKey = new Map<string, Workspace>();
  for (const workspace of workspaces) {
    if (!workspace.background) {
      workspaceByKey.set(workspace.key, workspace);
    }
  }
  const { visible, threadByKey } = nestThreads(threads, workspaceByKey);
  const threadsByWorkspace = new Map<string, Thread[]>();
  for (const thread of visible) {
    const list = threadsByWorkspace.get(thread.workspaceKey);
    if (list) {
      list.push(thread);
    } else {
      threadsByWorkspace.set(thread.workspaceKey, [thread]);
    }
  }
  // Keep workspaces with live orphaned subagents held so we never kill an active process.
  const activeOrphanWorkspaces = new Map<string, { running: boolean; needsInput: boolean }>();
  for (const thread of threads) {
    if (thread.background || threadByKey.has(thread.key)) continue;
    if (!workspaceByKey.has(thread.workspaceKey)) continue;
    const isNeedsInput =
      thread.hasPendingPermission === true || thread.attentionReason === "permission";
    const isActive = thread.status === "running" || thread.status === "initializing";
    if (!isNeedsInput && !isActive) continue;
    const existing = activeOrphanWorkspaces.get(thread.workspaceKey) ?? {
      running: false,
      needsInput: false,
    };
    if (isActive) existing.running = true;
    if (isNeedsInput) existing.needsInput = true;
    activeOrphanWorkspaces.set(thread.workspaceKey, existing);
  }

  const items: BulkArchiveItem[] = [];
  for (const workspace of workspaces) {
    if (workspace.background) continue;
    if (scopeKeys && !scopeKeys.has(workspace.projectKey)) continue;

    const wsThreads = threadsByWorkspace.get(workspace.key) ?? [];
    const states = wsThreads.map((thread) =>
      threadState(thread, thread.parentKey !== null && threadByKey.has(thread.parentKey)),
    );
    const status = mostUrgentState(states);

    let latestActivityAt = 0;
    let hasPinnedThread = false;
    const orphanHold = activeOrphanWorkspaces.get(workspace.key);
    let hasRunning = orphanHold?.running ?? false;
    let hasNeedsInput = orphanHold?.needsInput ?? false;
    let hasWaiting = false;
    for (let i = 0; i < wsThreads.length; i += 1) {
      const thread = wsThreads[i];
      const state = states[i];
      const activity = thread.lastActivityAt > 0 ? thread.lastActivityAt : thread.createdAt;
      if (activity > latestActivityAt) {
        latestActivityAt = activity;
      }
      if (pinnedKeys.has(thread.key)) {
        hasPinnedThread = true;
      }
      if (state === "running" || thread.status === "initializing") {
        hasRunning = true;
      }
      if (state === "needs_input") {
        hasNeedsInput = true;
      }
      if (state === "waiting") {
        hasWaiting = true;
      }
    }

    const pullRequest = pullRequests[workspace.key] ?? null;
    const hasOpenPr = pullRequest?.state === "open" || pullRequest?.state === "draft";
    const isMergedPr = pullRequest?.state === "merged";
    const isOpen = activeWorkspaceKey !== null && workspace.key === activeWorkspaceKey;
    const isIdle7d = latestActivityAt > 0 && now - latestActivityAt > BULK_IDLE_MS;
    const wsGit = gitStatus?.[workspace.key];
    const isDirty = wsGit?.isDirty === true;
    const aheadOfOrigin = wsGit?.aheadOfOrigin ?? 0;

    const heldReasons: BulkHoldReason[] = [];
    if (hasRunning) heldReasons.push("running");
    if (hasNeedsInput) heldReasons.push("needs_input");
    if (hasWaiting) heldReasons.push("waiting");
    if (hasPinnedThread) heldReasons.push("pinned");
    if (isOpen) heldReasons.push("open");
    if (hasOpenPr) heldReasons.push("open_pr");
    if (isDirty) heldReasons.push("dirty");
    if (aheadOfOrigin > 0) heldReasons.push("unpushed");

    const title =
      workspace.title !== null && workspace.title.trim().length > 0
        ? workspace.title
        : workspace.name;

    items.push({
      workspace,
      projectName: projectNames.get(workspace.projectKey) ?? "",
      title,
      status,
      threadCount: wsThreads.length,
      latestActivityAt,
      pullRequest,
      hasOpenPr,
      isMergedPr,
      hasPinnedThread,
      isOpen,
      isIdle7d,
      aheadOfOrigin,
      heldReasons,
    });
  }

  items.sort((a, b) => {
    const heldDelta = Number(a.heldReasons.length > 0) - Number(b.heldReasons.length > 0);
    if (heldDelta !== 0) return heldDelta;
    if (a.latestActivityAt !== b.latestActivityAt) return b.latestActivityAt - a.latestActivityAt;
    return a.title.localeCompare(b.title) || compareKeys(a.workspace.key, b.workspace.key);
  });

  return items;
}

export function pickBulkArchiveKeys(
  items: readonly BulkArchiveItem[],
  chip: BulkArchiveChip,
): Set<string> {
  const picked = new Set<string>();
  if (chip === "none") return picked;
  for (const item of items) {
    if (item.heldReasons.length > 0) continue;
    if (chip === "done" && item.status !== "none") continue;
    if (chip === "merged" && !item.isMergedPr) continue;
    if (chip === "idle" && !item.isIdle7d) continue;
    picked.add(item.workspace.key);
  }
  return picked;
}
