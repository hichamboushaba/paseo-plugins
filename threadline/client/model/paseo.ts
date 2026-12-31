import type {
  PluginAgentSnapshot,
  PluginProjectSnapshot,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import type { DiffStat, PullRequest, WorkspaceGitStatus } from "./types.js";

const PARENT_AGENT_ID_LABEL = "paseo.parent-agent-id";
const PARENT_SERVER_ID_LABEL = "paseo.parent-server-id";

export interface ThreadSnapshotFields {
  key: string;
  id: string;
  hostId: string;
  workspaceKey: string;
  parentKey: string | null;
  title: string | null;
  provider: string;
  model: string | null;
  currentModeId: string | null;
  thinkingOptionId: string | null;
  status: PluginAgentSnapshot["status"];
  background: boolean;
  backgroundWorkCount: number;
  requiresAttention: boolean;
  attentionReason: PluginAgentSnapshot["attentionReason"];
  createdAt: number;
  lastActivityAt?: number;
  updatedAt?: string;
  labels: Record<string, string>;
}

export interface WorkspaceSnapshotFields {
  key: string;
  id: string;
  hostId: string;
  projectKey: string;
  name: string;
  title: string | null;
  branch: string | null;
  directory: string;
  kind: PluginWorkspaceSnapshot["kind"];
  background: boolean;
}

export interface ProjectSnapshotFields {
  key: string;
  id: string;
  hostId: string;
  name: string;
  kind: PluginProjectSnapshot["kind"];
  iconRevision: string | null;
}

export interface RawPullRequest {
  number?: number;
  url: string;
  state: string;
  isMerged: boolean;
  isDraft?: boolean;
  mergeable?: string | null;
  checksStatus?: "none" | "pending" | "success" | "failure";
  checks?: readonly { status: string }[] | null;
  reviewDecision?: string | null;
}

export interface RawGitRuntime {
  isDirty?: boolean | null;
  aheadOfOrigin?: number | null;
}

export function entityKey(hostId: string, id: string): string {
  return JSON.stringify([hostId, id]);
}

function parseTime(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function resolveParentKey(agent: PluginAgentSnapshot): string | null {
  if (agent.parentAgent) {
    return agent.parentAgent.key;
  }
  const labelParentId = agent.labels[PARENT_AGENT_ID_LABEL]?.trim();
  if (labelParentId) {
    const labelServerId = agent.labels[PARENT_SERVER_ID_LABEL]?.trim();
    return entityKey(labelServerId || agent.hostId, labelParentId);
  }
  if (agent.parentAgentId) {
    return entityKey(agent.hostId, agent.parentAgentId);
  }
  return null;
}

function sortLabels(labels: Readonly<Record<string, string>>): Record<string, string> {
  const sorted: Record<string, string> = {};
  for (const key of Object.keys(labels).sort()) {
    sorted[key] = labels[key];
  }
  return sorted;
}

export function threadFields(agent: PluginAgentSnapshot): ThreadSnapshotFields {
  const running =
    agent.status === "running" ||
    agent.status === "initializing" ||
    agent.attentionReason === "permission";
  const fields: ThreadSnapshotFields = {
    key: agent.ref.key,
    id: agent.id,
    hostId: agent.hostId,
    workspaceKey: agent.workspace.key,
    parentKey: resolveParentKey(agent),
    title: agent.title,
    provider: agent.provider,
    model: agent.model,
    currentModeId: agent.currentModeId,
    thinkingOptionId: agent.thinkingOptionId,
    status: agent.status,
    background: agent.background,
    backgroundWorkCount: agent.backgroundWork.count,
    requiresAttention: agent.requiresAttention,
    attentionReason: agent.attentionReason,
    createdAt: parseTime(agent.createdAt),
    labels: sortLabels(agent.labels),
  };
  if (!running) {
    fields.lastActivityAt = parseTime(agent.lastActivityAt);
    fields.updatedAt = agent.updatedAt;
  }
  return fields;
}

export function workspaceFields(workspace: PluginWorkspaceSnapshot): WorkspaceSnapshotFields {
  return {
    key: workspace.ref.key,
    id: workspace.id,
    hostId: workspace.hostId,
    projectKey: workspace.project?.key ?? "",
    name: workspace.name,
    title: workspace.title,
    branch: workspace.branch,
    directory: workspace.directory,
    kind: workspace.kind,
    background: workspace.background,
  };
}

export function projectFields(project: PluginProjectSnapshot): ProjectSnapshotFields {
  return {
    key: project.ref.key,
    id: project.ref.id,
    hostId: project.hostId,
    name: project.displayName,
    kind: project.kind,
    iconRevision: project.iconRevision ?? null,
  };
}

function parsePullRequestNumber(url: string): number | null {
  try {
    const pathname = new URL(url).pathname;
    const match = pathname.match(/\/(?:pull|pulls|merge_requests)\/(\d+)(?:\/|$)/);
    if (!match) return null;
    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function extractPullRequest(
  raw: RawPullRequest | null | undefined,
): PullRequest | null {
  if (!raw?.url) return null;
  const number =
    typeof raw.number === "number" && Number.isFinite(raw.number)
      ? raw.number
      : parsePullRequestNumber(raw.url);
  if (number === null) return null;

  const normalizedState = raw.state.toLowerCase();
  let state: PullRequest["state"];
  if (raw.isMerged || normalizedState === "merged") state = "merged";
  else if (normalizedState === "open" && raw.isDraft) state = "draft";
  else if (normalizedState === "open") state = "open";
  else state = "closed";

  // Fallback checksStatus inference adapted from Sidebar+ (MIT, Copyright (c) 2026 finly).
  const checkList = raw.checks ?? [];
  const failedChecks = checkList.filter((check) => check.status === "failure").length;

  let checks: PullRequest["checks"];
  if (raw.checksStatus === "success") checks = "passed";
  else if (raw.checksStatus === "failure") checks = "failed";
  else if (raw.checksStatus === "pending") checks = "running";
  else if (raw.checksStatus === "none") checks = "none";
  else if (checkList.length === 0) checks = "none";
  else if (failedChecks > 0) checks = "failed";
  else if (checkList.some((check) => check.status === "pending")) checks = "running";
  else checks = "passed";

  const rawReview =
    typeof raw.reviewDecision === "string" ? raw.reviewDecision.toLowerCase() : null;
  const reviewDecision: PullRequest["reviewDecision"] =
    rawReview === "approved" || rawReview === "changes_requested" || rawReview === "pending"
      ? rawReview
      : null;
  const hasConflicts =
    typeof raw.mergeable === "string" && raw.mergeable.toUpperCase() === "CONFLICTING";

  return {
    number,
    url: raw.url,
    state,
    checks,
    failedChecks,
    reviewDecision,
    hasConflicts,
  };
}

export function extractGitStatus(
  raw: RawGitRuntime | null | undefined,
): WorkspaceGitStatus | null {
  const isDirty = raw?.isDirty === true;
  const aheadOfOrigin =
    typeof raw?.aheadOfOrigin === "number" &&
    Number.isFinite(raw.aheadOfOrigin) &&
    raw.aheadOfOrigin > 0
      ? Math.floor(raw.aheadOfOrigin)
      : 0;
  return isDirty || aheadOfOrigin > 0 ? { isDirty, aheadOfOrigin } : null;
}

export interface AgentRuntimeOverlay {
  hasPendingPermission: boolean;
  waitingOn: number;
}

export interface RawAgentRuntime {
  pendingPermissions?: readonly unknown[] | null;
  waitingOn?: number | null;
  backgroundWork?: {
    count?: number | null;
    runningCount?: number | null;
  } | null;
}

export function extractAgentRuntime(raw: RawAgentRuntime): AgentRuntimeOverlay {
  const hasPendingPermission =
    Array.isArray(raw.pendingPermissions) && raw.pendingPermissions.length > 0;
  const waitingOn =
    typeof raw.waitingOn === "number"
      ? raw.waitingOn
      : typeof raw.backgroundWork?.runningCount === "number"
        ? raw.backgroundWork.runningCount
        : typeof raw.backgroundWork?.count === "number"
          ? raw.backgroundWork.count
          : 0;
  return { hasPendingPermission, waitingOn };
}

export function extractDiffStat(
  raw: { additions: number; deletions: number } | null | undefined,
): DiffStat | null {
  if (!raw) return null;
  const { additions, deletions } = raw;
  if (!Number.isFinite(additions) || !Number.isFinite(deletions)) return null;
  if (additions === 0 && deletions === 0) return null;
  return { additions, deletions };
}
