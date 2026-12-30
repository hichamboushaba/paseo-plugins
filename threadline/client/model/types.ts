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
  updatedAt?: string;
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

export type StatusBucket = "needs_you" | "running" | "waiting" | "unread" | "idle";

export interface ManualOrderRef {
  list: "workspaces" | "threads" | "hosts";
  scope: string;
  key: string;
}

export interface HeldReadStatus {
  key: string;
  unread: boolean;
  state: ThreadState;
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

/** The host projects and workspaces that the sidebar filter lets through. */
export interface FilterMatches {
  projectKeys: ReadonlySet<string>;
  workspaceKeys: ReadonlySet<string>;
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
  showAllIdle?: boolean;
  hiddenSectionOpen?: boolean;
  filter?: FilterMatches | null;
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
  collapseKeys: string[];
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
  collapseKeys: string[];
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
  hostScoped: boolean;
  collapsed: boolean;
  collapseKeys: string[];
  state: ThreadState;
  selected: boolean;
}

export interface HostRow extends BaseRow {
  kind: "host";
  /** Null for a host heading inside the No project section. */
  placement: Project | null;
  hostId: string;
  label: string;
  online: boolean;
  collapsed: boolean;
  collapseKeys: string[];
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
  collapseKeys: string[];
  state: ThreadState;
  selected: boolean;
  order: ManualOrderRef | null;
}

export interface ThreadRow extends BaseRow {
  kind: "thread";
  thread: Thread;
  workspace: Workspace;
  projectName: string;
  projectLabel: string | null;
  title: string;
  renameTarget: "thread" | "workspace";
  provider: string;
  state: ThreadState;
  pinned: boolean;
  isSubagent: boolean;
  /** Outside the filter, and kept only because a subagent inside it matches. */
  dimmed: boolean;
  selected: boolean;
  selectedInside: boolean;
  pullRequest: PullRequest | null;
  ownsWorkspaceLine: boolean;
  subagents: SubagentSummary | null;
  order: ManualOrderRef | null;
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
  key: string;
  depth: number;
  collapsed: boolean;
  collapseKeys: string[];
  state: ThreadState;
  selected: boolean;
  count: number;
}

export interface StatusSectionRow extends BaseRow {
  kind: "status_section";
  bucket: StatusBucket;
  label: string;
  count: number;
  collapsed: boolean;
  collapseKeys: string[];
  selected: boolean;
}

export interface HostSectionRow extends BaseRow {
  kind: "host_section";
  hostId: string;
  label: string;
  online: boolean;
  count: number;
  collapsed: boolean;
  collapseKeys: string[];
  state: ThreadState;
  selected: boolean;
  order: ManualOrderRef | null;
}

export interface DividerRow extends BaseRow {
  kind: "divider";
  depth: 0;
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
  | StatusSectionRow
  | HostSectionRow
  | DividerRow
  | HiddenSectionRow
  | HiddenProjectRow;
