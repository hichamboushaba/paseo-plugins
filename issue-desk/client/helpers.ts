import type { PluginPaseoApi } from "@getpaseo/plugin/client";
import { defaultAgentTitle } from "../shared/prompts.js";
import {
  LABEL_NAME_PREFIX,
  STATE_TYPE_ORDER,
  type CatalogLabel,
  type IssuePerson,
  type IssueRelation,
  type IssueState,
  type IssueStateType,
  type IssueSummary,
  type LaunchAction,
  type ProjectGitInfo,
} from "../shared/types.js";

export type Tone = "muted" | "accent" | "success" | "warning" | "danger";

type WorkspaceCreateOptions = Parameters<PluginPaseoApi["workspaces"]["create"]>[0];
type WorkspaceAgentCreateOptions = Parameters<
  ReturnType<PluginPaseoApi["workspaces"]["ref"]>["agents"]["create"]
>[0];
type AgentConfig = WorkspaceAgentCreateOptions["config"];
type DaemonConfig = Awaited<ReturnType<PluginPaseoApi["config"]["get"]>>["config"];
export type AgentProfile = NonNullable<DaemonConfig["agentProfiles"]>[number];

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Issue grouping

export interface StateGroup {
  key: string;
  state: IssueState;
  issues: IssueSummary[];
  count: number;
}

function compareStates(a: IssueState, b: IssueState): number {
  return (
    STATE_TYPE_ORDER[a.type] - STATE_TYPE_ORDER[b.type] ||
    a.position - b.position ||
    a.name.localeCompare(b.name)
  );
}

/** Groups by state name, because every Linear team has its own copy of states such as "In Progress". */
export function groupIssuesByState(issues: readonly IssueSummary[]): StateGroup[] {
  const groups = new Map<string, StateGroup>();
  for (const issue of issues) {
    const group = groups.get(issue.state.name);
    if (!group) {
      groups.set(issue.state.name, { key: issue.state.name, state: issue.state, issues: [issue], count: 1 });
      continue;
    }
    group.issues.push(issue);
    group.count += 1;
    if (compareStates(issue.state, group.state) < 0) group.state = issue.state;
  }
  return [...groups.values()].sort((a, b) => compareStates(a.state, b.state));
}

export interface StatusTab {
  /** Null is the "All" tab. */
  stateName: string | null;
  label: string;
  count: number;
  state: IssueState | null;
}

export function computeStatusTabs(issues: readonly IssueSummary[]): StatusTab[] {
  return [
    { stateName: null, label: "All", count: issues.length, state: null },
    ...groupIssuesByState(issues).map(({ state, count }) => ({
      stateName: state.name,
      label: state.name,
      count,
      state,
    })),
  ];
}

export function filterIssuesByStatusTab(
  issues: readonly IssueSummary[],
  activeStateName: string | null,
): IssueSummary[] {
  return issues.filter((issue) => activeStateName === null || issue.state.name === activeStateName);
}

export function cycleLabel(cycle: { name: string | null; number: number }): string {
  return cycle.name?.trim() || `Cycle ${cycle.number}`;
}

export function relationLabel(relation: Pick<IssueRelation, "type" | "direction">): string {
  const incoming = relation.direction === "incoming";
  switch (relation.type) {
    case "blocks":
      return incoming ? "Blocked by" : "Blocks";
    case "duplicate":
      return incoming ? "Duplicated by" : "Duplicate of";
    case "related":
      return "Related";
    default:
      return relation.type.charAt(0).toUpperCase() + relation.type.slice(1);
  }
}

// Filters

export const ANY = "any";

export const RELATIVE_CYCLES: readonly { value: string; label: string }[] = [
  { value: ANY, label: "Any" },
  { value: "current", label: "Current" },
  { value: "next", label: "Next" },
  { value: "previous", label: "Previous" },
  { value: "none", label: "No cycle" },
];

/** Linear keeps a separate copy of each label per team, so a filter names the label and matches it in every team. */
export function labelFilterValue(name: string): string {
  return `${LABEL_NAME_PREFIX}${name}`;
}

export function isNameLabelFilter(value: string | null): boolean {
  return value?.startsWith(LABEL_NAME_PREFIX) ?? false;
}

/**
 * One entry per label name, as Linear's own picker shows it. With a team chosen, that team's copy of a label is shown
 * instead of a workspace label of the same name. Team labels come first, then workspace labels, each group alphabetical.
 */
export function dedupeCatalogLabels(labels: readonly CatalogLabel[], teamId: string | null): CatalogLabel[] {
  const representatives = new Map<string, CatalogLabel>();
  for (const label of labels) {
    if (teamId && label.teamId && label.teamId !== teamId) continue;
    const key = label.name.trim().toLowerCase();
    const current = representatives.get(key);
    if (!current || labelRank(label, teamId) > labelRank(current, teamId)) representatives.set(key, label);
  }
  return [...representatives.values()].sort(
    (a, b) => (a.teamId === null ? 1 : 0) - (b.teamId === null ? 1 : 0) || a.name.localeCompare(b.name),
  );
}

/** The chosen team's own copy ranks highest, then a copy that has a group name. */
function labelRank(label: CatalogLabel, teamId: string | null): number {
  return (teamId !== null && label.teamId === teamId ? 2 : 0) + (label.groupName ? 1 : 0);
}

/**
 * Whether a selected label still exists for the chosen team. A name fits when a workspace label or that team's label
 * has it. An ID fits when its team is the chosen team or it is a workspace label. Switching to Any keeps an ID only if
 * it is in the catalog, which means it belongs to one of the viewer's teams.
 */
function labelFits(
  labelId: string,
  teamId: string | null,
  catalogLabels: readonly CatalogLabel[],
  loadedLabels: readonly CatalogLabel[],
): boolean {
  const known = [...catalogLabels, ...loadedLabels];
  if (isNameLabelFilter(labelId)) {
    const name = labelId.slice(LABEL_NAME_PREFIX.length);
    return known.some(
      (label) => label.name === name && (teamId === null || label.teamId === null || label.teamId === teamId),
    );
  }
  const label = known.find((entry) => entry.id === labelId);
  if (!label) return false;
  if (teamId === null) return label.teamId === null || catalogLabels.some((entry) => entry.id === labelId);
  return label.teamId === null || label.teamId === teamId;
}

/**
 * Filters after the Team picker changes. A label stays selected when it still fits the chosen team. The catalog and the
 * facets of the team that was selected before are the labels the picker knows about.
 */
export function filtersForTeam(
  teamId: string | null,
  current: { cycle: string; labelId: string | null },
  catalogLabels: readonly CatalogLabel[],
  loadedLabels: readonly CatalogLabel[] = [],
): { teamId: string | null; cycle: string; labelId: string | null } {
  const keepLabel = current.labelId !== null && labelFits(current.labelId, teamId, catalogLabels, loadedLabels);
  return {
    teamId,
    cycle: RELATIVE_CYCLES.some((cycle) => cycle.value === current.cycle) ? current.cycle : ANY,
    labelId: keepLabel ? current.labelId : null,
  };
}

// Pickers

/**
 * What a picker lists. The selected option moves above the rest, unless it is the "no choice" option or the user is
 * searching. Pickers whose order has a meaning, such as statuses, turn `pinSelected` off.
 */
export function partitionPickerOptions<Option extends { value: string; label: string; detail?: string }>(
  options: readonly Option[],
  value: string,
  { pinSelected, clearValue, query }: { pinSelected: boolean; clearValue?: string; query: string },
): { pinned: Option | null; items: Option[] } {
  const needle = query.trim().toLowerCase();
  if (needle) {
    return {
      pinned: null,
      items: options.filter((option) => `${option.label} ${option.detail ?? ""}`.toLowerCase().includes(needle)),
    };
  }
  const pinned = pinSelected && value !== clearValue ? options.find((option) => option.value === value) : undefined;
  return pinned
    ? { pinned, items: options.filter((option) => option.value !== value) }
    : { pinned: null, items: [...options] };
}

// Popover placement

export type PopoverRect = { x: number; y: number; width: number; height: number };

/** Coordinates relative to the stage. A popover below its anchor has a `top`, and one above has a `bottom`. */
export type PopoverPlacement = {
  side: "below" | "above";
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
};

/** Fixes the edge next to the anchor, so a popover that changes height grows and shrinks at the far edge only. */
export function placeAnchoredPopover(
  anchor: PopoverRect,
  stage: PopoverRect,
  options: { width: number; maxHeight: number; gap?: number; margin?: number; minHeight?: number },
): PopoverPlacement {
  const { gap = 6, margin = 12, minHeight = 180 } = options;
  const width = Math.min(options.width, Math.max(200, stage.width - margin * 2));
  const anchorTop = anchor.y - stage.y;
  const anchorBottom = anchorTop + anchor.height;
  const left = Math.min(Math.max(anchor.x - stage.x, margin), Math.max(margin, stage.width - margin - width));
  const spaceBelow = stage.height - (anchorBottom + gap) - margin;
  const spaceAbove = anchorTop - gap - margin;
  const heightIn = (space: number) => Math.max(120, Math.min(options.maxHeight, space));
  if (spaceBelow >= Math.min(minHeight, options.maxHeight) || spaceBelow >= spaceAbove) {
    return { side: "below", left, top: Math.max(margin, anchorBottom + gap), width, maxHeight: heightIn(spaceBelow) };
  }
  return {
    side: "above",
    left,
    bottom: Math.max(margin, stage.height - (anchorTop - gap)),
    width,
    maxHeight: heightIn(spaceAbove),
  };
}

// Assignee

export const UNASSIGNED = "";

/** The viewer first, then "Unassigned", then the rest of the team. */
export function assigneeOptions(
  viewer: IssuePerson | null,
  members: readonly IssuePerson[],
  current: IssuePerson | null,
): { value: string; label: string; detail?: string }[] {
  const others = members.filter((member) => member.id !== viewer?.id);
  // The assignee may have left the team, or its members may still be loading.
  if (current && current.id !== viewer?.id && !others.some((member) => member.id === current.id)) others.push(current);
  return [
    ...(viewer ? [{ value: viewer.id, label: viewer.displayName, detail: "You" }] : []),
    { value: UNASSIGNED, label: "Unassigned" },
    ...others.map(({ id, name, displayName }) => ({
      value: id,
      label: displayName,
      detail: name === displayName ? undefined : name,
    })),
  ];
}

// Dates

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function shortDate(date: Date, now: Date): string {
  const label = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? label : `${label}, ${date.getFullYear()}`;
}

export function formatRelativeTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return "just now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h ago`;
  if (elapsed < 30 * DAY) return `${Math.floor(elapsed / DAY)}d ago`;
  return shortDate(date, now);
}

/** Linear due dates are calendar days ("2026-03-04"), so they are read in the viewer's time zone. */
function parseDueDate(dueDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dueDate);
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
}

function daysUntil(date: Date, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // Rounding absorbs the 23 and 25 hour days around daylight saving changes.
  return Math.round((date.getTime() - today.getTime()) / DAY);
}

export function dueDateTone(dueDate: string, now: Date = new Date()): "danger" | "warning" | "muted" {
  const date = parseDueDate(dueDate);
  if (!date) return "muted";
  const days = daysUntil(date, now);
  if (days < 0) return "danger";
  return days <= 3 ? "warning" : "muted";
}

export function formatDueDate(dueDate: string, now: Date = new Date()): string {
  const date = parseDueDate(dueDate);
  if (!date) return dueDate;
  const days = daysUntil(date, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return shortDate(date, now);
}

export function isClosedState(type: IssueStateType): boolean {
  return type === "completed" || type === "canceled" || type === "duplicate";
}

// Launch

export type CheckoutMode = "pr" | "branch" | "new";

export function availableCheckoutModes(gitInfo: ProjectGitInfo): CheckoutMode[] {
  const modes: CheckoutMode[] = [];
  if (gitInfo.matchedPr?.number) modes.push("pr");
  if (gitInfo.issueBranchLocal || gitInfo.issueBranchOrigin) modes.push("branch");
  modes.push("new");
  return modes;
}

/** Review starts from the pull request when there is one. Implement continues the issue's branch. */
export function defaultCheckoutMode(action: LaunchAction, gitInfo: ProjectGitInfo): CheckoutMode {
  const modes = availableCheckoutModes(gitInfo);
  if (action === "review" && modes.includes("pr")) return "pr";
  return modes.includes("branch") ? "branch" : "new";
}

/** The first candidate ID that still names a profile, otherwise the first profile. */
export function resolveProfile(
  profiles: readonly AgentProfile[],
  candidateIds: readonly (string | null | undefined)[],
): AgentProfile | null {
  for (const id of candidateIds) {
    const profile = profiles.find((entry) => entry.id === id);
    if (profile) return profile;
  }
  return profiles[0] ?? null;
}

export function defaultModelId(models: readonly { id: string; isDefault?: boolean }[]): string | null {
  return (models.find((model) => model.isDefault) ?? models[0])?.id ?? null;
}

export type LaunchTarget =
  | { kind: "pr"; number: number }
  | { kind: "branch"; branchName: string }
  | { kind: "new-branch"; branchName: string; baseBranch: string }
  | { kind: "directory" }
  | { kind: "workspace"; workspaceId: string };

export type AgentChoice =
  | { kind: "profile"; profile: AgentProfile; defaultModel: string | null }
  | { kind: "manual"; provider: string; model: string; modeId: string; thinkingOptionId: string };

function targetLabel(target: LaunchTarget, workspaceName: string | undefined): string {
  switch (target.kind) {
    case "pr":
      return `PR #${target.number}`;
    case "branch":
      return target.branchName;
    case "new-branch":
      return `new branch ${target.branchName}`;
    case "directory":
      return "project folder";
    case "workspace":
      return workspaceName ?? "open workspace";
  }
}

/** One line that says what Start will do, such as "mobile-ios · PR #1408 · Worker". */
export function launchSummary(input: {
  projectName: string;
  target: LaunchTarget;
  workspaceName: string | undefined;
  agentName: string;
}): string {
  return [input.projectName, targetLabel(input.target, input.workspaceName), input.agentName].join(" · ");
}

export interface WorkspaceCreateInput {
  action: LaunchAction;
  issue: Pick<IssueSummary, "id" | "identifier" | "title" | "url">;
  project: { id: string; rootPath: string };
  target: LaunchTarget;
  agent: AgentChoice;
  prompt: string;
}

export type LaunchPayload =
  | { kind: "create"; workspace: WorkspaceCreateOptions; agent: WorkspaceAgentCreateOptions }
  | { kind: "existing"; workspaceId: string; agent: WorkspaceAgentCreateOptions };

function buildAgentConfig(choice: AgentChoice): AgentConfig {
  if (choice.kind === "manual") {
    return {
      provider: `${choice.provider}/${choice.model}`,
      ...(choice.modeId ? { modeId: choice.modeId } : {}),
      ...(choice.thinkingOptionId ? { thinkingOptionId: choice.thinkingOptionId } : {}),
    };
  }
  const { profile } = choice;
  const model = profile.model || choice.defaultModel;
  // Paseo only accepts "provider/model", and a profile may leave the model to the provider.
  if (!model) throw new Error(`The profile "${profile.name}" has no model and its provider reported none.`);
  return {
    provider: `${profile.provider}/${model}`,
    ...(profile.modeId ? { modeId: profile.modeId } : {}),
    ...(profile.thinkingOptionId ? { thinkingOptionId: profile.thinkingOptionId } : {}),
    ...(profile.featureValues ? { featureValues: profile.featureValues } : {}),
    ...(profile.options ? { options: profile.options as AgentConfig["options"] } : {}),
    ...(profile.systemPrompt ? { systemPrompt: profile.systemPrompt } : {}),
  };
}

function buildWorkspaceSource(
  project: WorkspaceCreateInput["project"],
  target: Exclude<LaunchTarget, { kind: "workspace" }>,
): WorkspaceCreateOptions["source"] {
  if (target.kind === "directory") {
    return { kind: "directory", path: project.rootPath, projectId: project.id };
  }
  const worktree = { kind: "worktree", cwd: project.rootPath, projectId: project.id } as const;
  switch (target.kind) {
    case "pr":
      return {
        ...worktree,
        action: "checkout",
        checkoutSource: { kind: "change_request", forge: "github", number: target.number },
        githubPrNumber: target.number,
      };
    case "branch":
      return { ...worktree, action: "checkout", refName: target.branchName };
    case "new-branch":
      return {
        ...worktree,
        action: "branch-off",
        branchName: target.branchName,
        // Without a base, Paseo branches off the repository's default branch.
        ...(target.baseBranch ? { baseBranch: target.baseBranch } : {}),
      };
  }
}

export function buildWorkspaceCreateInput(input: WorkspaceCreateInput): LaunchPayload {
  const { issue, target } = input;
  const title = defaultAgentTitle(input.action, issue);
  const metadata = {
    "issue-desk.issue": { id: issue.id, identifier: issue.identifier, title: issue.title, url: issue.url },
  };
  const agent = { config: buildAgentConfig(input.agent), title, prompt: input.prompt, metadata };
  if (target.kind === "workspace") {
    return { kind: "existing", workspaceId: target.workspaceId, agent };
  }
  return {
    kind: "create",
    workspace: { title, metadata, source: buildWorkspaceSource(input.project, target) },
    agent,
  };
}
