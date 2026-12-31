import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { ASSIGNEE_SCOPES, SORT_FIELDS, VIEW_MODES } from "./types.js";

export const ISOLATIONS = ["worktree", "workspace"] as const;
export type Isolation = (typeof ISOLATIONS)[number];

export const AGENT_MODES = ["profile", "manual"] as const;
export type AgentMode = (typeof AGENT_MODES)[number];

export const RepoConfigSchema = z.object({
  projectId: z.string(),
  displayName: z.string(),
  rootPath: z.string(),
  instructions: z.string().default(""),
  teamKeys: z.array(z.string()).default([]),
  linearProjects: z.array(z.string()).default([]),
  labels: z.array(z.string()).default([]),
  defaultBaseBranch: z.string().default(""),
  defaultProfileId: z.string().nullable().default(null),
});
export type RepoConfig = z.infer<typeof RepoConfigSchema>;

const ProviderChoiceSchema = z.object({
  model: z.string().default(""),
  modeId: z.string().default(""),
  thinkingOptionId: z.string().default(""),
});
export type ProviderChoice = z.infer<typeof ProviderChoiceSchema>;

export const issueDeskSettings = defineSettings({
  id: "issue-desk",
  scope: "host",
  version: 1,
  schema: z.object({
    templates: z
      .object({
        implement: z.string().default(""),
        review: z.string().default(""),
      })
      .prefault({}),
    defaults: z
      .object({
        markInProgress: z.boolean().default(false),
        includeComments: z.boolean().default(true),
        isolation: z.enum(ISOLATIONS).default("worktree"),
        profileId: z.string().nullable().default(null),
      })
      .prefault({}),
    repos: z.array(RepoConfigSchema).default([]),
    remembered: z
      .object({
        lastProjectByTeam: z.record(z.string(), z.string()).default({}),
        agentMode: z.enum(AGENT_MODES).default("profile"),
        profileId: z.string().nullable().default(null),
        provider: z.string().default(""),
        perProvider: z.record(z.string(), ProviderChoiceSchema).default({}),
      })
      .prefault({}),
    ui: z
      .object({
        viewMode: z.enum(VIEW_MODES).default("list"),
        assigneeScope: z.enum(ASSIGNEE_SCOPES).default("mine"),
        showClosed: z.boolean().default(false),
        sortField: z.enum(SORT_FIELDS).default("updated"),
        teamId: z.string().nullable().default(null),
        cycle: z.string().default("any"),
        labelName: z.string().nullable().default(null),
      })
      .prefault({}),
  }),
});

export type IssueDeskSettings = z.output<typeof issueDeskSettings.schema>;

export function emptyRepoConfig(project: {
  projectId: string;
  displayName: string;
  rootPath: string;
}): RepoConfig {
  return RepoConfigSchema.parse(project);
}

export function upsertRepoConfig(repos: readonly RepoConfig[], next: RepoConfig): RepoConfig[] {
  const rest = repos.filter((entry) => entry.projectId !== next.projectId);
  return [...rest, next];
}

export function parseCsvList(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}
