import type { ProjectRef } from "@getpaseo/plugin/client";
import { isRunning } from "./threads.js";
import type { Host, Project, Thread, Workspace } from "./types.js";

export interface RemoveProjectInfo {
  readonly name: string;
  readonly iconRef: ProjectRef;
  readonly scope: "project" | "host";
  readonly placements: readonly Project[];
  readonly workspaceCount: number;
  readonly threadCount: number;
  readonly runningCount: number;
  readonly worktreeCount: number;
  readonly onlineHosts: readonly string[];
  readonly offlineHosts: readonly string[];
  readonly blockedHosts: readonly string[];
  readonly removablePlacementKeys: readonly string[];
  readonly threadKeys: readonly string[];
  readonly canRemove: boolean;
}

export function pickProjectCommandWorkspaceId(
  hostId: string,
  excludeProjectKey: string | null,
  workspaces: readonly Workspace[],
  activeWorkspaceKey: string | null,
): string | null {
  const candidates = workspaces.filter(
    (workspace) =>
      !workspace.background &&
      workspace.hostId === hostId &&
      (excludeProjectKey === null || workspace.projectKey !== excludeProjectKey),
  );
  if (candidates.length === 0) return null;
  const preferred = candidates.find((workspace) => workspace.key !== activeWorkspaceKey);
  return (preferred ?? candidates[0]).id;
}

export function buildRemoveProjectInfo(input: {
  name: string;
  iconRef?: ProjectRef;
  scope?: "project" | "host";
  placements: readonly Project[];
  workspaces: readonly Workspace[];
  threads: readonly Thread[];
  hosts: readonly Host[];
  activeWorkspaceKey: string | null;
}): RemoveProjectInfo {
  const hostById = new Map<string, Host>();
  for (const host of input.hosts) {
    hostById.set(host.id, host);
  }

  const onlineHosts: string[] = [];
  const offlineHosts: string[] = [];
  const blockedHosts: string[] = [];
  const removablePlacementKeys: string[] = [];

  for (const placement of input.placements) {
    const host = hostById.get(placement.hostId);
    const label = host ? host.label : placement.hostId;
    if (!host || !host.online) {
      offlineHosts.push(label);
      continue;
    }
    const workspaceId = pickProjectCommandWorkspaceId(
      placement.hostId,
      placement.key,
      input.workspaces,
      input.activeWorkspaceKey,
    );
    if (workspaceId === null) {
      blockedHosts.push(label);
      continue;
    }
    onlineHosts.push(label);
    removablePlacementKeys.push(placement.key);
  }

  const countedPlacementKeys =
    removablePlacementKeys.length > 0
      ? new Set(removablePlacementKeys)
      : new Set(input.placements.map((placement) => placement.key));
  const matchingWorkspaces = input.workspaces.filter(
    (workspace) => !workspace.background && countedPlacementKeys.has(workspace.projectKey),
  );
  const workspaceKeySet = new Set(matchingWorkspaces.map((workspace) => workspace.key));
  const matchingThreads = input.threads.filter(
    (thread) => !thread.background && workspaceKeySet.has(thread.workspaceKey),
  );

  let worktreeCount = 0;
  for (const workspace of matchingWorkspaces) {
    if (workspace.kind === "worktree") {
      worktreeCount += 1;
    }
  }

  let runningCount = 0;
  for (const thread of matchingThreads) {
    if (isRunning(thread) || thread.status === "initializing") {
      runningCount += 1;
    }
  }

  return {
    name: input.name,
    iconRef: input.iconRef ?? input.placements[0].ref,
    scope: input.scope ?? "project",
    placements: input.placements,
    workspaceCount: matchingWorkspaces.length,
    threadCount: matchingThreads.length,
    runningCount,
    worktreeCount,
    onlineHosts,
    offlineHosts,
    blockedHosts,
    removablePlacementKeys,
    threadKeys: matchingThreads.map((thread) => thread.key),
    canRemove: removablePlacementKeys.length > 0,
  };
}
