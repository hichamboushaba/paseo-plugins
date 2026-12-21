import { getPaseoClient } from "@getpaseo/plugin/client";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import {
  entityKey,
  extractAgentRuntime,
  extractGitStatus,
  extractPullRequest,
  type AgentRuntimeOverlay,
  type RawAgentRuntime,
  type RawGitRuntime,
  type RawPullRequest,
} from "./model/paseo.js";
import type { Host, PullRequest, WorkspaceGitStatus } from "./model/types.js";

const EMPTY_AGENT_RUNTIME: Record<string, AgentRuntimeOverlay> = {};
const EMPTY_GIT_STATUS: Record<string, WorkspaceGitStatus> = {};

const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 15_000, 30_000] as const;

function retryDelay(attempt: number): number {
  const index = Math.min(attempt, RETRY_DELAYS_MS.length - 1);
  return RETRY_DELAYS_MS[index];
}

function clearTimer(timer: ReturnType<typeof setTimeout> | null): void {
  if (timer !== null) clearTimeout(timer);
}

function samePullRequest(left: PullRequest | undefined, right: PullRequest | null): boolean {
  if (!left && !right) return true;
  if (!left || !right) return false;
  return (
    left.number === right.number &&
    left.url === right.url &&
    left.state === right.state &&
    left.checks === right.checks &&
    left.failedChecks === right.failedChecks &&
    left.reviewDecision === right.reviewDecision &&
    left.hasConflicts === right.hasConflicts
  );
}

function sameGitStatus(
  left: WorkspaceGitStatus | undefined,
  right: WorkspaceGitStatus | null,
): boolean {
  if (!left && !right) return true;
  if (!left || !right) return false;
  return left.isDirty === right.isDirty && left.aheadOfOrigin === right.aheadOfOrigin;
}

function sameGitStatusMap(
  left: Readonly<Record<string, WorkspaceGitStatus>> | undefined,
  right: Readonly<Record<string, WorkspaceGitStatus>>,
): boolean {
  if (!left) return Object.keys(right).length === 0;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!sameGitStatus(left[key], right[key] ?? null)) return false;
  }
  return true;
}

function sameStringMap(
  left: Readonly<Record<string, string>> | undefined,
  right: Readonly<Record<string, string>>,
): boolean {
  if (!left) return Object.keys(right).length === 0;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

function samePullRequestMap(
  left: Readonly<Record<string, PullRequest>> | undefined,
  right: Readonly<Record<string, PullRequest>>,
): boolean {
  if (!left) return Object.keys(right).length === 0;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!samePullRequest(left[key], right[key] ?? null)) return false;
  }
  return true;
}

interface WorkspaceLike {
  id: string;
  githubRuntime?: {
    pullRequest?: RawPullRequest | null;
  } | null;
  gitRuntime?: RawGitRuntime | null;
}

type WorkspaceUpdateLike =
  | { kind: "upsert"; workspace: WorkspaceLike }
  | { kind: "remove"; id: string };

function sameAgentRuntime(
  left: AgentRuntimeOverlay | undefined,
  right: AgentRuntimeOverlay,
): boolean {
  if (!left) return false;
  return (
    left.hasPendingPermission === right.hasPendingPermission &&
    left.waitingOn === right.waitingOn
  );
}

function sameAgentRuntimeMap(
  left: Readonly<Record<string, AgentRuntimeOverlay>> | undefined,
  right: Readonly<Record<string, AgentRuntimeOverlay>>,
): boolean {
  if (!left) return Object.keys(right).length === 0;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (!sameAgentRuntime(left[key], right[key])) return false;
  }
  return true;
}

interface AgentRuntimeLike extends RawAgentRuntime {
  id: string;
}

interface AgentListEntryLike {
  agent: AgentRuntimeLike;
}

type AgentUpdateLike =
  | { kind: "upsert"; agent: AgentRuntimeLike }
  | { kind: "remove"; agentId: string };

interface HostConnectionDeps {
  hostId: string;
  hasWorkspaceSnapshotRef: { current: Set<string> };
  hasAgentSnapshotRef: { current: Set<string> };
  setPullRequestsByHost: Dispatch<SetStateAction<Record<string, Record<string, PullRequest>>>>;
  setGitStatusByHost: Dispatch<SetStateAction<Record<string, Record<string, WorkspaceGitStatus>>>>;
  setProjectKeysByHost: Dispatch<SetStateAction<Record<string, Record<string, string>>>>;
  setAgentRuntimeByHost: Dispatch<
    SetStateAction<Record<string, Record<string, AgentRuntimeOverlay>>>
  >;
}

/**
 * Lives outside the `for...of` loop in `useHostData` so Hermes source-eval
 * never has to capture per-iteration `let`/`const` bindings inside closures.
 */
function createHostConnection({
  hostId,
  hasWorkspaceSnapshotRef,
  hasAgentSnapshotRef,
  setPullRequestsByHost,
  setGitStatusByHost,
  setProjectKeysByHost,
  setAgentRuntimeByHost,
}: HostConnectionDeps): { start: () => void; teardown: () => void } {
  let disposed = false;
  let unsubWsSnapshot: (() => void) | undefined;
  let unsubAgentSnapshot: (() => void) | undefined;
  let unsubProjects: (() => void) | undefined;
  let wsSubscription: { release(): Promise<void> } | null = null;
  let agentSubscription: { release(): Promise<void> } | null = null;
  let clientRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let wsRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let agentRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let projectRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let clientAttempt = 0;
  let wsAttempt = 0;
  let agentAttempt = 0;
  let projectAttempt = 0;
  let wsFeedGen = 0;
  let agentFeedGen = 0;
  let projectGen = 0;

      const releaseWsFeed = () => {
        unsubWsSnapshot?.();
        unsubWsSnapshot = undefined;
        const sub = wsSubscription;
        wsSubscription = null;
        if (sub) {
          void sub.release().catch((err) => {
            console.warn(`[threadline] workspace feed release failed for ${hostId}`, err);
          });
        }
      };

      const releaseAgentFeed = () => {
        unsubAgentSnapshot?.();
        unsubAgentSnapshot = undefined;
        const sub = agentSubscription;
        agentSubscription = null;
        if (sub) {
          void sub.release().catch((err) => {
            console.warn(`[threadline] agent feed release failed for ${hostId}`, err);
          });
        }
      };

      const applyWorkspaceSnapshot = (
        entries: readonly WorkspaceLike[],
        preservePrKeys?: ReadonlySet<string>,
        preserveGitKeys?: ReadonlySet<string>,
      ) => {
        if (disposed) return;
        hasWorkspaceSnapshotRef.current.add(hostId);
        const nextPrs: Record<string, PullRequest> = {};
        const nextGit: Record<string, WorkspaceGitStatus> = {};
        for (const workspace of entries) {
          const key = entityKey(hostId, workspace.id);
          const pr = extractPullRequest(workspace.githubRuntime?.pullRequest);
          if (pr) {
            nextPrs[key] = pr;
          }
          const git = extractGitStatus(workspace.gitRuntime);
          if (git) {
            nextGit[key] = git;
          }
        }
        setPullRequestsByHost((prev) => {
          const existing = prev[hostId];
          let merged = nextPrs;
          if (preservePrKeys && preservePrKeys.size > 0 && existing) {
            merged = { ...nextPrs };
            for (const key of preservePrKeys) {
              if (key in existing) {
                merged[key] = existing[key];
              } else {
                delete merged[key];
              }
            }
          }
          if (samePullRequestMap(existing, merged)) return prev;
          return { ...prev, [hostId]: merged };
        });
        setGitStatusByHost((prev) => {
          const existing = prev[hostId];
          let merged = nextGit;
          if (preserveGitKeys && preserveGitKeys.size > 0 && existing) {
            merged = { ...nextGit };
            for (const key of preserveGitKeys) {
              if (key in existing) {
                merged[key] = existing[key];
              } else {
                delete merged[key];
              }
            }
          }
          if (sameGitStatusMap(existing, merged)) return prev;
          return { ...prev, [hostId]: merged };
        });
      };

      const applyWorkspaceUpdate = (update: WorkspaceUpdateLike) => {
        if (disposed) return;
        if (update.kind === "upsert") {
          const key = entityKey(hostId, update.workspace.id);
          // Partial descriptors omit githubRuntime/gitRuntime; only touch stored state when present (including null).
          if (update.workspace.githubRuntime !== undefined) {
            const pr = extractPullRequest(update.workspace.githubRuntime?.pullRequest);
            setPullRequestsByHost((prev) => {
              const hostMap = prev[hostId] ?? {};
              if (samePullRequest(hostMap[key], pr)) return prev;
              const nextHostMap = { ...hostMap };
              if (pr) nextHostMap[key] = pr;
              else delete nextHostMap[key];
              return { ...prev, [hostId]: nextHostMap };
            });
          }
          if (update.workspace.gitRuntime !== undefined) {
            const git = extractGitStatus(update.workspace.gitRuntime);
            setGitStatusByHost((prev) => {
              const hostMap = prev[hostId] ?? {};
              if (sameGitStatus(hostMap[key], git)) return prev;
              const nextHostMap = { ...hostMap };
              if (git) nextHostMap[key] = git;
              else delete nextHostMap[key];
              return { ...prev, [hostId]: nextHostMap };
            });
          }
        } else if (update.kind === "remove") {
          const key = entityKey(hostId, update.id);
          setPullRequestsByHost((prev) => {
            const hostMap = prev[hostId];
            if (!hostMap || !(key in hostMap)) return prev;
            const nextHostMap = { ...hostMap };
            delete nextHostMap[key];
            return { ...prev, [hostId]: nextHostMap };
          });
          setGitStatusByHost((prev) => {
            const hostMap = prev[hostId];
            if (!hostMap || !(key in hostMap)) return prev;
            const nextHostMap = { ...hostMap };
            delete nextHostMap[key];
            return { ...prev, [hostId]: nextHostMap };
          });
        }
      };

      const applyAgentSnapshot = (
        entries: readonly AgentListEntryLike[],
        preserveKeys?: ReadonlySet<string>,
      ) => {
        if (disposed) return;
        hasAgentSnapshotRef.current.add(hostId);
        const nextRuntime: Record<string, AgentRuntimeOverlay> = {};
        for (const entry of entries) {
          const key = entityKey(hostId, entry.agent.id);
          nextRuntime[key] = extractAgentRuntime(entry.agent);
        }
        setAgentRuntimeByHost((prev) => {
          const existing = prev[hostId];
          let merged = nextRuntime;
          if (preserveKeys && preserveKeys.size > 0 && existing) {
            merged = { ...nextRuntime };
            for (const key of preserveKeys) {
              if (key in existing) {
                merged[key] = existing[key];
              } else {
                delete merged[key];
              }
            }
          }
          if (sameAgentRuntimeMap(existing, merged)) return prev;
          return { ...prev, [hostId]: merged };
        });
      };

      const applyAgentUpdate = (update: AgentUpdateLike) => {
        if (disposed) return;
        if (update.kind === "upsert") {
          const key = entityKey(hostId, update.agent.id);
          const overlay = extractAgentRuntime(update.agent);
          setAgentRuntimeByHost((prev) => {
            const hostMap = prev[hostId];
            if (sameAgentRuntime(hostMap?.[key], overlay)) return prev;
            return {
              ...prev,
              [hostId]: { ...(hostMap ?? {}), [key]: overlay },
            };
          });
        } else if (update.kind === "remove") {
          const key = entityKey(hostId, update.agentId);
          setAgentRuntimeByHost((prev) => {
            const hostMap = prev[hostId];
            if (!hostMap || !(key in hostMap)) return prev;
            const nextHostMap = { ...hostMap };
            delete nextHostMap[key];
            return { ...prev, [hostId]: nextHostMap };
          });
        }
      };

      const connectHost = () => {
        if (disposed) return;
        let client: ReturnType<typeof getPaseoClient>;
        try {
          client = getPaseoClient(hostId);
        } catch (err) {
          console.warn(`[threadline] getPaseoClient failed for ${hostId}`, err);
          const delay = retryDelay(clientAttempt);
          clientAttempt += 1;
          clearTimer(clientRetryTimer);
          clientRetryTimer = setTimeout(() => {
            clientRetryTimer = null;
            connectHost();
          }, delay);
          return;
        }
        clientAttempt = 0;

        const scheduleWsRetry = () => {
          if (disposed || wsRetryTimer !== null) return;
          const delay = retryDelay(wsAttempt);
          wsAttempt += 1;
          wsRetryTimer = setTimeout(() => {
            wsRetryTimer = null;
            subscribeWorkspaces();
          }, delay);
        };

        const subscribeWorkspaces = () => {
          if (disposed) return;
          releaseWsFeed();
          wsFeedGen += 1;
          const feedGen = wsFeedGen;
          let snapshotGen = 0;
          let activeDirtyPrKeys: Set<string> | null = null;
          let activeDirtyGitKeys: Set<string> | null = null;

          const paginateEntries = async (
            entries: readonly WorkspaceLike[],
            pageInfo: { hasMore?: boolean; nextCursor?: string | null } | undefined,
            snapGen: number,
          ) => {
            if (!pageInfo?.hasMore || !pageInfo.nextCursor) return;
            const dirtyPrKeys = new Set<string>();
            const dirtyGitKeys = new Set<string>();
            activeDirtyPrKeys = dirtyPrKeys;
            activeDirtyGitKeys = dirtyGitKeys;
            try {
              const combined: WorkspaceLike[] = [...entries];
              const seenCursors = new Set<string>();
              let cursor: string | null | undefined = pageInfo.nextCursor;
              let hasMore = Boolean(pageInfo.hasMore);
              while (
                !disposed &&
                feedGen === wsFeedGen &&
                snapGen === snapshotGen &&
                hasMore &&
                cursor &&
                !seenCursors.has(cursor)
              ) {
                seenCursors.add(cursor);
                const nextPage: Awaited<ReturnType<typeof client.workspaces.list>> =
                  await client.workspaces.list({
                    page: { limit: 200, cursor },
                  });
                if (disposed || feedGen !== wsFeedGen || snapGen !== snapshotGen) return;
                combined.push(...nextPage.entries);
                hasMore = Boolean(nextPage.pageInfo?.hasMore);
                cursor = nextPage.pageInfo?.nextCursor;
              }
              if (!disposed && feedGen === wsFeedGen && snapGen === snapshotGen) {
                applyWorkspaceSnapshot(combined, dirtyPrKeys, dirtyGitKeys);
              }
            } finally {
              if (activeDirtyPrKeys === dirtyPrKeys) {
                activeDirtyPrKeys = null;
              }
              if (activeDirtyGitKeys === dirtyGitKeys) {
                activeDirtyGitKeys = null;
              }
            }
          };

          client.workspaces
            .list({ subscribe: {}, page: { limit: 200 } })
            .then(async (result) => {
              if (disposed || feedGen !== wsFeedGen) {
                void result.subscription.release().catch((err) => {
                  console.warn(`[threadline] stale workspace feed release failed for ${hostId}`, err);
                });
                return;
              }
              wsAttempt = 0;
              wsSubscription = result.subscription;
              let subscribing = true;
              unsubWsSnapshot = result.subscription.subscribe({
                snapshot: (snapshot) => {
                  if (!subscribing) {
                    snapshotGen += 1;
                    activeDirtyPrKeys = null;
                    activeDirtyGitKeys = null;
                  }
                  const snapGen = snapshotGen;
                  const pageInfo = (
                    snapshot as {
                      pageInfo?: { hasMore?: boolean; nextCursor?: string | null };
                    }
                  ).pageInfo;
                  const willPaginate = Boolean(pageInfo?.hasMore && pageInfo.nextCursor);
                  if (!willPaginate || !hasWorkspaceSnapshotRef.current.has(hostId)) {
                    applyWorkspaceSnapshot(snapshot.entries);
                  }
                  if (!subscribing && willPaginate) {
                    void paginateEntries(snapshot.entries, pageInfo, snapGen).catch((err) => {
                      console.warn(`[threadline] workspace snapshot pagination failed for ${hostId}`, err);
                    });
                  }
                },
                update: (message) => {
                  if (message.type === "workspace_update") {
                    if (message.payload.kind === "remove") {
                      const key = entityKey(hostId, message.payload.id);
                      activeDirtyPrKeys?.add(key);
                      activeDirtyGitKeys?.add(key);
                    } else {
                      const key = entityKey(hostId, message.payload.workspace.id);
                      if (message.payload.workspace.githubRuntime !== undefined) {
                        activeDirtyPrKeys?.add(key);
                      }
                      if (message.payload.workspace.gitRuntime !== undefined) {
                        activeDirtyGitKeys?.add(key);
                      }
                    }
                    applyWorkspaceUpdate(message.payload);
                  }
                },
                error: (err) => {
                  console.warn(`[threadline] workspace feed error for ${hostId}`, err);
                  if (disposed || feedGen !== wsFeedGen) return;
                  releaseWsFeed();
                  scheduleWsRetry();
                },
              });
              subscribing = false;

              const willPaginate = Boolean(result.pageInfo?.hasMore && result.pageInfo.nextCursor);
              if (!willPaginate || !hasWorkspaceSnapshotRef.current.has(hostId)) {
                applyWorkspaceSnapshot(result.entries);
              }

              if (willPaginate) {
                await paginateEntries(result.entries, result.pageInfo, snapshotGen);
              }
            })
            .catch((err) => {
              console.warn(`[threadline] workspaces.list failed for ${hostId}`, err);
              if (disposed || feedGen !== wsFeedGen) return;
              releaseWsFeed();
              scheduleWsRetry();
            });
        };

        const scheduleProjectRetry = () => {
          if (disposed || projectRetryTimer !== null) return;
          const delay = retryDelay(projectAttempt);
          projectAttempt += 1;
          projectRetryTimer = setTimeout(() => {
            projectRetryTimer = null;
            refreshProjects();
          }, delay);
        };

        const refreshProjects = () => {
          if (disposed) return;
          projectGen += 1;
          const gen = projectGen;
          client.projects
            .list()
            .then((result) => {
              if (disposed || gen !== projectGen) return;
              projectAttempt = 0;
              const next: Record<string, string> = {};
              for (const project of result.projects) {
                if (typeof project.projectKey === "string" && project.projectKey.length > 0) {
                  next[entityKey(hostId, project.projectId)] = project.projectKey;
                }
              }
              setProjectKeysByHost((prev) => {
                if (sameStringMap(prev[hostId], next)) return prev;
                return { ...prev, [hostId]: next };
              });
            })
            .catch((err) => {
              console.warn(`[threadline] projects.list failed for ${hostId}`, err);
              if (disposed || gen !== projectGen) return;
              scheduleProjectRetry();
            });
        };

        const scheduleAgentRetry = () => {
          if (disposed || agentRetryTimer !== null) return;
          const delay = retryDelay(agentAttempt);
          agentAttempt += 1;
          agentRetryTimer = setTimeout(() => {
            agentRetryTimer = null;
            subscribeAgents();
          }, delay);
        };

        const subscribeAgents = () => {
          if (disposed) return;
          releaseAgentFeed();
          agentFeedGen += 1;
          const feedGen = agentFeedGen;
          let snapshotGen = 0;
          let activeAgentDirtyKeys: Set<string> | null = null;

          const paginateAgentEntries = async (
            entries: readonly AgentListEntryLike[],
            pageInfo: { hasMore?: boolean; nextCursor?: string | null } | undefined,
            snapGen: number,
          ) => {
            if (!pageInfo?.hasMore || !pageInfo.nextCursor) return;
            const dirtyKeys = new Set<string>();
            activeAgentDirtyKeys = dirtyKeys;
            try {
              const combined: AgentListEntryLike[] = [...entries];
              const seenCursors = new Set<string>();
              let cursor: string | null | undefined = pageInfo.nextCursor;
              let hasMore = Boolean(pageInfo.hasMore);
              while (
                !disposed &&
                feedGen === agentFeedGen &&
                snapGen === snapshotGen &&
                hasMore &&
                cursor &&
                !seenCursors.has(cursor)
              ) {
                seenCursors.add(cursor);
                const nextPage: Awaited<ReturnType<typeof client.agents.list>> =
                  await client.agents.list({
                    page: { limit: 200, cursor },
                  });
                if (disposed || feedGen !== agentFeedGen || snapGen !== snapshotGen) return;
                combined.push(...nextPage.entries);
                hasMore = Boolean(nextPage.pageInfo?.hasMore);
                cursor = nextPage.pageInfo?.nextCursor;
              }
              if (!disposed && feedGen === agentFeedGen && snapGen === snapshotGen) {
                applyAgentSnapshot(combined, dirtyKeys);
              }
            } finally {
              if (activeAgentDirtyKeys === dirtyKeys) {
                activeAgentDirtyKeys = null;
              }
            }
          };

          client.agents
            .list({ subscribe: {}, page: { limit: 200 } })
            .then(async (result) => {
              if (disposed || feedGen !== agentFeedGen) {
                void result.subscription.release().catch((err) => {
                  console.warn(`[threadline] stale agent feed release failed for ${hostId}`, err);
                });
                return;
              }
              agentAttempt = 0;
              agentSubscription = result.subscription;
              let subscribing = true;
              unsubAgentSnapshot = result.subscription.subscribe({
                snapshot: (snapshot) => {
                  if (!subscribing) {
                    snapshotGen += 1;
                    activeAgentDirtyKeys = null;
                  }
                  const snapGen = snapshotGen;
                  const pageInfo = (
                    snapshot as {
                      pageInfo?: { hasMore?: boolean; nextCursor?: string | null };
                    }
                  ).pageInfo;
                  const willPaginate = Boolean(pageInfo?.hasMore && pageInfo.nextCursor);
                  if (!willPaginate || !hasAgentSnapshotRef.current.has(hostId)) {
                    applyAgentSnapshot(snapshot.entries);
                  }
                  if (!subscribing && willPaginate) {
                    void paginateAgentEntries(snapshot.entries, pageInfo, snapGen).catch((err) => {
                      console.warn(`[threadline] agent snapshot pagination failed for ${hostId}`, err);
                    });
                  }
                },
                update: (message) => {
                  if (message.type === "agent_update") {
                    if (activeAgentDirtyKeys) {
                      const agentId =
                        message.payload.kind === "remove"
                          ? message.payload.agentId
                          : message.payload.agent.id;
                      activeAgentDirtyKeys.add(entityKey(hostId, agentId));
                    }
                    applyAgentUpdate(message.payload);
                  }
                },
                error: (err) => {
                  console.warn(`[threadline] agent feed error for ${hostId}`, err);
                  if (disposed || feedGen !== agentFeedGen) return;
                  releaseAgentFeed();
                  scheduleAgentRetry();
                },
              });
              subscribing = false;

              const willPaginate = Boolean(result.pageInfo?.hasMore && result.pageInfo.nextCursor);
              if (!willPaginate || !hasAgentSnapshotRef.current.has(hostId)) {
                applyAgentSnapshot(result.entries);
              }

              if (willPaginate) {
                await paginateAgentEntries(result.entries, result.pageInfo, snapshotGen);
              }
            })
            .catch((err) => {
              console.warn(`[threadline] agents.list failed for ${hostId}`, err);
              if (disposed || feedGen !== agentFeedGen) return;
              releaseAgentFeed();
              scheduleAgentRetry();
            });
        };

        subscribeWorkspaces();
        subscribeAgents();
        refreshProjects();
        try {
          unsubProjects = client.projects.subscribe(() => {
            if (!disposed) refreshProjects();
          });
        } catch (err) {
          console.warn(`[threadline] projects.subscribe failed for ${hostId}`, err);
        }
      };

  const teardown = () => {
    disposed = true;
    wsFeedGen += 1;
    agentFeedGen += 1;
    projectGen += 1;
    clearTimer(clientRetryTimer);
    clearTimer(wsRetryTimer);
    clearTimer(agentRetryTimer);
    clearTimer(projectRetryTimer);
    clientRetryTimer = null;
    wsRetryTimer = null;
    agentRetryTimer = null;
    projectRetryTimer = null;
    unsubProjects?.();
    releaseWsFeed();
    releaseAgentFeed();
  };

  return { start: connectHost, teardown };
}

export function useHostData(hosts: readonly Host[]): {
  pullRequests: Record<string, PullRequest>;
  projectKeys: Record<string, string>;
  agentRuntime: Record<string, AgentRuntimeOverlay>;
  gitStatus: Record<string, WorkspaceGitStatus>;
} {
  const [pullRequestsByHost, setPullRequestsByHost] = useState<
    Record<string, Record<string, PullRequest>>
  >({});
  const [gitStatusByHost, setGitStatusByHost] = useState<
    Record<string, Record<string, WorkspaceGitStatus>>
  >({});
  const [projectKeysByHost, setProjectKeysByHost] = useState<
    Record<string, Record<string, string>>
  >({});
  const [agentRuntimeByHost, setAgentRuntimeByHost] = useState<
    Record<string, Record<string, AgentRuntimeOverlay>>
  >({});

  const activeRef = useRef<Map<string, () => void>>(new Map());
  const hasWorkspaceSnapshotRef = useRef<Set<string>>(new Set());
  const hasAgentSnapshotRef = useRef<Set<string>>(new Set());
  const onlineSignature = hosts
    .filter((host) => host.online)
    .map((host) => host.id)
    .sort()
    .join("\0");

  useEffect(() => {
    const active = activeRef.current;
    const onlineIds = new Set(onlineSignature ? onlineSignature.split("\0") : []);

    active.forEach((teardown, hostId) => {
      if (!onlineIds.has(hostId)) {
        teardown();
        active.delete(hostId);
      }
    });

    onlineIds.forEach((hostId) => {
      if (active.has(hostId)) return;
      const { start, teardown } = createHostConnection({
        hostId,
        hasWorkspaceSnapshotRef,
        hasAgentSnapshotRef,
        setPullRequestsByHost,
        setGitStatusByHost,
        setProjectKeysByHost,
        setAgentRuntimeByHost,
      });
      active.set(hostId, teardown);
      start();
    });
  }, [onlineSignature]);

  useEffect(() => {
    const active = activeRef.current;
    return () => {
      active.forEach((teardown) => {
        teardown();
      });
      active.clear();
    };
  }, []);

  const pullRequests = useMemo(() => {
    const merged: Record<string, PullRequest> = {};
    for (const hostPrs of Object.values(pullRequestsByHost)) {
      Object.assign(merged, hostPrs);
    }
    return merged;
  }, [pullRequestsByHost]);

  const projectKeys = useMemo(() => {
    const merged: Record<string, string> = {};
    for (const hostKeys of Object.values(projectKeysByHost)) {
      Object.assign(merged, hostKeys);
    }
    return merged;
  }, [projectKeysByHost]);

  const agentRuntime = useMemo(() => {
    const merged: Record<string, AgentRuntimeOverlay> = {};
    for (const hostRuntime of Object.values(agentRuntimeByHost)) {
      Object.assign(merged, hostRuntime);
    }
    return Object.keys(merged).length > 0 ? merged : EMPTY_AGENT_RUNTIME;
  }, [agentRuntimeByHost]);

  const gitStatus = useMemo(() => {
    const merged: Record<string, WorkspaceGitStatus> = {};
    for (const hostGit of Object.values(gitStatusByHost)) {
      Object.assign(merged, hostGit);
    }
    return Object.keys(merged).length > 0 ? merged : EMPTY_GIT_STATUS;
  }, [gitStatusByHost]);

  return { pullRequests, projectKeys, agentRuntime, gitStatus };
}
