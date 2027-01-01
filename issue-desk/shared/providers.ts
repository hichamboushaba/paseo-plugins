import type { ProviderId, SortField } from "./types.js";

export interface ProviderMeta {
  readonly id: ProviderId;
  readonly label: string;
  readonly containerLabel: string;
  readonly containerPluralLabel: string;
  readonly containerPreferredLabel: string;
  readonly periodLabel: string;
  readonly supportsBoard: boolean;
  readonly multiAssignee: boolean;
  readonly supportedSorts: readonly SortField[];
  readonly periodPresets: readonly { value: string; label: string }[];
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

export const PROVIDER_META: Record<ProviderId, ProviderMeta> = {
  linear: {
    id: "linear",
    label: "Linear",
    containerLabel: "Team",
    containerPluralLabel: "Teams",
    containerPreferredLabel: "Your team",
    periodLabel: "Cycle",
    supportsBoard: true,
    multiAssignee: false,
    supportedSorts: ["updated", "priority", "due", "created"],
    periodPresets: LINEAR_PERIOD_PRESETS,
  },
  github: {
    id: "github",
    label: "GitHub",
    containerLabel: "Repository",
    containerPluralLabel: "Repositories",
    containerPreferredLabel: "Paseo project",
    periodLabel: "Milestone",
    supportsBoard: false,
    multiAssignee: true,
    supportedSorts: ["updated", "created"],
    periodPresets: GITHUB_PERIOD_PRESETS,
  },
};
