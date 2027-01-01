import type { IssueState, ProviderId, SortField } from "./types.js";

export interface ProviderMeta {
  readonly id: ProviderId;
  readonly label: string;
  readonly containerLabel: string;
  readonly containerPluralLabel: string;
  readonly containerPreferredLabel: string;
  readonly periodLabel: string;
  readonly periodIcon: "Repeat" | "Milestone";
  readonly searchPlaceholder: string;
  readonly membersLabel: string;
  readonly unscopedPeriodHint: string | null;
  readonly supportsBoard: boolean;
  readonly multiAssignee: boolean;
  readonly supportedSorts: readonly SortField[];
  readonly periodPresets: readonly { value: string; label: string }[];
  /** Fixed workflow states when the provider does not configure custom states per container. */
  readonly staticStates?: readonly IssueState[];
  /** Delay before invalidating list queries after a mutation (accounts for search index lag). */
  readonly listRefreshDelayMs: number;
  readonly untrustedContent: boolean;
  readonly closePrHint: boolean;
}

export const ANY = "any";

export const LINEAR_PERIOD_PRESETS: readonly { value: string; label: string }[] = [
  { value: ANY, label: "Any" },
  { value: "current", label: "Current" },
  { value: "next", label: "Next" },
  { value: "previous", label: "Previous" },
  { value: "none", label: "No cycle" },
];

export const GITHUB_PERIOD_PRESETS: readonly { value: string; label: string }[] = [
  { value: ANY, label: "Any" },
  { value: "none", label: "No milestone" },
];

export const GITHUB_STATE_OPEN: IssueState = {
  id: "open",
  name: "Open",
  type: "unstarted",
  color: "#3fb950",
  position: 0,
};

export const GITHUB_STATE_COMPLETED: IssueState = {
  id: "closed:completed",
  name: "Closed",
  type: "completed",
  color: "#a371f7",
  position: 1,
};

export const GITHUB_STATE_NOT_PLANNED: IssueState = {
  id: "closed:not_planned",
  name: "Not planned",
  type: "canceled",
  color: "#8b949e",
  position: 2,
};

export const GITHUB_STATE_DUPLICATE: IssueState = {
  id: "closed:duplicate",
  name: "Duplicate",
  type: "duplicate",
  color: "#8b949e",
  position: 3,
};

/** Selectable states in the status picker. Closing as Duplicate needs a target issue, so it is shown but not offered. */
export const GITHUB_PICKER_STATES: readonly IssueState[] = [
  GITHUB_STATE_OPEN,
  GITHUB_STATE_COMPLETED,
  GITHUB_STATE_NOT_PLANNED,
];

export const PROVIDER_META: Record<ProviderId, ProviderMeta> = {
  linear: {
    id: "linear",
    label: "Linear",
    containerLabel: "Team",
    containerPluralLabel: "Teams",
    containerPreferredLabel: "Your team",
    periodLabel: "Cycle",
    periodIcon: "Repeat",
    searchPlaceholder: "Search issues",
    membersLabel: "team members",
    unscopedPeriodHint: null,
    supportsBoard: true,
    multiAssignee: false,
    supportedSorts: ["updated", "priority", "due", "created"],
    periodPresets: LINEAR_PERIOD_PRESETS,
    listRefreshDelayMs: 0,
    untrustedContent: false,
    closePrHint: false,
  },
  github: {
    id: "github",
    label: "GitHub",
    containerLabel: "Repository",
    containerPluralLabel: "Repositories",
    containerPreferredLabel: "Paseo project",
    periodLabel: "Milestone",
    periodIcon: "Milestone",
    searchPlaceholder: "Search issues or owner/repo#123",
    membersLabel: "assignable users",
    unscopedPeriodHint: "Select a repository to pick a specific milestone.",
    supportsBoard: false,
    multiAssignee: true,
    supportedSorts: ["updated", "created"],
    periodPresets: GITHUB_PERIOD_PRESETS,
    staticStates: GITHUB_PICKER_STATES,
    listRefreshDelayMs: 2_500,
    untrustedContent: true,
    closePrHint: true,
  },
};
