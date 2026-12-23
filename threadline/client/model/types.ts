import type { AgentRef, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";
import type { GroupColor, Layout } from "../../shared/layout.js";

export type ThreadState =
  | "needs_input"
  | "failed"
  | "running"
  | "waiting"
  | "unread"
  | "none";

export interface Thread {
  key: string;
  id: string;
  hostId: string;
  ref: AgentRef;
  workspaceKey: string;
  parentKey: string | null;
  title: string | null;
  provider: string;
  model: string | null;
  currentModeId: string | null;
  thinkingOptionId: string | null;
  status: "initializing" | "idle" | "running" | "error" | "closed";
  background: boolean;
  backgroundWorkCount: number;
  hasPendingPermission?: boolean;
  waitingOn?: number | null;
  requiresAttention: boolean;
  attentionReason: "finished" | "error" | "permission" | null;
  createdAt: number;
  lastActivityAt: number;
  labels: Readonly<Record<string, string>>;
}

export interface Workspace {
  key: string;
  id: string;
  hostId: string;
  ref: WorkspaceRef;
  projectKey: string;
  name: string;
  title: string | null;
  branch: string | null;
  directory: string;
  kind: "directory" | "local_checkout" | "checkout" | "worktree";
  background: boolean;
}

export interface Project {
  key: string;
  id: string;
  hostId: string;
  ref: ProjectRef;
  name: string;
  kind: "git" | "non_git" | "directory";
  iconRevision: string | null;
}

export interface Host {
  id: string;
  label: string;
  online: boolean;
}

export interface DiffStat {
  additions: number;
  deletions: number;
}

export interface PullRequest {
  number: number;
  url: string;
  state: "open" | "closed" | "merged" | "draft";
  checks: "passed" | "failed" | "running" | "none";
  failedChecks: number;
  reviewDecision: "approved" | "changes_requested" | "pending" | null;
  hasConflicts: boolean;
}

export interface WorkspaceGitStatus {
  isDirty: boolean;
  aheadOfOrigin: number;
}

export interface HeldReadStatus {
  key: string;
  unread: boolean;
}

export interface SubagentSummary {
  readonly total: number;
  readonly running: number;
  readonly needsInput: number;
  readonly failed: number;
  readonly waiting: number;
  readonly foldMode: "auto" | "folded" | "expanded";
  readonly childrenVisible: boolean;
  readonly hiddenCount: number;
  readonly hasSelectedHidden: boolean;
}

export interface BuildRowsInput {
  threads: Thread[];
  workspaces: Workspace[];
  projects: Project[];
  hosts: Host[];
  projectKeys: Record<string, string>;
  pullRequests: Record<string, PullRequest>;
  layout: Layout;
  expanded: ReadonlySet<string>;
  revealed?: ReadonlySet<string>;
  expandedEmptyScopes?: ReadonlySet<string>;
  disableEmptyFold?: boolean;
  hiddenSectionOpen?: boolean;
  active: string | null;
  activeWorkspace: string | null;
  held: HeldReadStatus | null;
}

interface BaseRow {
  key: string;
  depth: number;
  entry: string | null;
  group: string | null;
}

export interface PinnedRow extends BaseRow {
  kind: "pinned";
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  count: number;
}

export interface GroupRow extends BaseRow {
  kind: "group";
  groupId: string;
  name: string;
  color: GroupColor | null;
  icon: string | null;
  count: number;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
}

export interface ProjectRow extends BaseRow {
  kind: "project";
  name: string;
  projectKind: Project["kind"];
  placements: Project[];
  defaultRef: ProjectRef;
  iconRef: ProjectRef;
  count: number;
  offline: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
}

export interface HostRow extends BaseRow {
  kind: "host";
  placement: Project;
  hostId: string;
  label: string;
  online: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
}

export interface WorkspaceRow extends BaseRow {
  kind: "workspace";
  workspace: Workspace;
  name: string;
  empty: boolean;
  pullRequest: PullRequest | null;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
}

export interface ThreadRow extends BaseRow {
  kind: "thread";
  thread: Thread;
  workspace: Workspace;
  projectName: string;
  title: string;
  renameTarget: "thread" | "workspace";
  provider: string;
  state: ThreadState;
  pinned: boolean;
  isSubagent: boolean;
  selected: boolean;
  selectedInside: boolean;
  pullRequest: PullRequest | null;
  ownsWorkspaceLine: boolean;
  subagents: SubagentSummary | null;
}

export interface FoldRow extends BaseRow {
  kind: "fold";
  parentKey: string;
  expanded: boolean;
  hiddenCount: number;
  runningCount: number;
  label: string;
  state: ThreadState;
  selected: boolean;
}

export interface EmptyFoldRow {
  kind: "empty_fold";
  key: string;
  depth: number;
  entry: string;
  group: string | null;
  scopeKey: string;
  count: number;
  expanded: boolean;
}

export interface NoProjectRow extends BaseRow {
  kind: "no_project";
  key: "no_project";
  depth: 0;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  count: number;
}

export interface HiddenSectionRow extends BaseRow {
  kind: "hidden_section";
  key: "hidden";
  depth: 0;
  collapsed: boolean;
  count: number;
}

export interface HiddenProjectRow extends BaseRow {
  kind: "hidden_project";
  depth: 1;
  name: string;
  iconRef: ProjectRef;
  defaultRef: ProjectRef;
  hiddenKeys: string[];
}

export type Row =
  | PinnedRow
  | GroupRow
  | ProjectRow
  | HostRow
  | WorkspaceRow
  | ThreadRow
  | FoldRow
  | EmptyFoldRow
  | NoProjectRow
  | HiddenSectionRow
  | HiddenProjectRow;
