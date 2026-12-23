import { z } from "zod";
import { managedProviderIdSchema, PROFILE_COLORS, profileIdSchema } from "./providers.js";

export const profileColorSchema = z.enum(PROFILE_COLORS);
export const profileNameSchema = z.string().trim().min(1).max(48);
export const routingPatternSchema = z.string().trim().min(1).max(512);

const profileResolutionSourceSchema = z.enum([
  "draft_choice",
  "parent_inherited",
  "project_assignment",
  "rule",
  "default",
  "pre_install_default",
  "import_default",
  "switched",
]);
export type ProfileResolutionSource = z.infer<typeof profileResolutionSourceSchema>;

export const routingRuleKindSchema = z.enum(["path_prefix", "git_remote"]);
export type RoutingRuleKind = z.infer<typeof routingRuleKindSchema>;

export const resolvedProfilePathsSchema = z.object({
  claudeDir: z.string(),
  codexDir: z.string(),
  agyHomeDir: z.string(),
  agyGeminiDir: z.string(),
  agyDataDir: z.string(),
});
export type ResolvedProfilePaths = z.infer<typeof resolvedProfilePathsSchema>;

export const profileDtoSchema = z.object({
  id: profileIdSchema,
  name: z.string().min(1).max(48),
  color: profileColorSchema,
  usesHostDefaults: z.boolean(),
  isDefault: z.boolean(),
  claudeDirOverride: z.string().nullable(),
  codexDirOverride: z.string().nullable(),
  agyDirOverride: z.string().nullable(),
  isPrepared: z.boolean(),
  preparedError: z.string().nullable(),
  pinnedAgentCount: z.number().int().nonnegative(),
  resolvedPaths: resolvedProfilePathsSchema.nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type ProfileDto = z.infer<typeof profileDtoSchema>;

export const routingRuleDtoSchema = z.object({
  id: z.string().min(1),
  kind: routingRuleKindSchema,
  pattern: z.string().min(1).max(512),
  profileId: profileIdSchema,
  priority: z.number().int(),
  createdAt: z.number().int().nonnegative(),
});
export type RoutingRuleDto = z.infer<typeof routingRuleDtoSchema>;

/** The profile an agent was pinned to, and why. Written once, when the agent first opens. */
export const agentPinSchema = z.object({
  agentId: z.string().min(1),
  profileId: profileIdSchema,
  source: profileResolutionSourceSchema,
  ruleId: z.string().nullable(),
  matchedPattern: z.string().nullable(),
  pinnedAt: z.number().int().nonnegative(),
});
export type AgentPin = z.infer<typeof agentPinSchema>;

const providerAuthStatusSchema = z.object({
  status: z.enum(["authenticated", "unauthenticated", "expired", "not_installed", "error"]),
  email: z.string().nullable(),
  accountId: z.string().nullable(),
  planLabel: z.string().nullable(),
  authMethod: z.string().nullable(),
  configDir: z.string(),
  message: z.string().nullable(),
  checkedAt: z.number().int().nonnegative(),
});
export type ProviderAuthStatus = z.infer<typeof providerAuthStatusSchema>;

const providerStatusMapSchema = z.object({
  claude: providerAuthStatusSchema,
  codex: providerAuthStatusSchema,
  antigravity: providerAuthStatusSchema,
});
export type ProviderStatusMap = z.infer<typeof providerStatusMapSchema>;

const duplicateAccountWarningSchema = z.object({
  providerId: managedProviderIdSchema,
  accountLabel: z.string(),
  profileIds: z.array(profileIdSchema),
});
export type DuplicateAccountWarning = z.infer<typeof duplicateAccountWarningSchema>;

/** A profile's sign-in for one provider now shows a different account than the one it was last seen with. */
const accountChangeSchema = z.object({
  profileId: profileIdSchema,
  providerId: managedProviderIdSchema,
  from: z.string(),
  to: z.string(),
});
export type AccountChange = z.infer<typeof accountChangeSchema>;

export const authStatusResponseSchema = z.object({
  byProfile: z.record(z.string(), providerStatusMapSchema),
  duplicateWarnings: z.array(duplicateAccountWarningSchema),
  accountChanges: z.array(accountChangeSchema),
});
export type AuthStatusResponse = z.infer<typeof authStatusResponseSchema>;

export const mcpServerStatusSchema = z.object({ name: z.string(), transport: z.enum(["stdio", "http", "sse", "unknown"]), status: z.enum(["connected", "signed_in", "header_auth", "needs_auth", "local", "unknown", "error"]), enabled: z.boolean(), canLogin: z.boolean(), message: z.string().nullable(), copyFromProfileIds: z.array(profileIdSchema).default([]) });
export type McpServerStatus = z.infer<typeof mcpServerStatusSchema>;
export const mcpCredentialServerSchema = z.object({ name: z.string(), reasons: z.array(z.string()), allowed: z.boolean() });
export type McpCredentialServer = z.infer<typeof mcpCredentialServerSchema>;
export const providerMcpStatusSchema = z.object({ status: z.enum(["ok", "not_installed", "error"]), servers: z.array(mcpServerStatusSchema), message: z.string().nullable(), checkedAt: z.number().int().nonnegative(), credentialServers: z.array(mcpCredentialServerSchema).default([]) });
export type ProviderMcpStatus = z.infer<typeof providerMcpStatusSchema>;
export const mcpStatusResponseSchema = z.object({ byProfile: z.record(z.string(), z.object({ claude: providerMcpStatusSchema, codex: providerMcpStatusSchema, antigravity: providerMcpStatusSchema })) });
export type McpStatusResponse = z.infer<typeof mcpStatusResponseSchema>;

const hostDiagnosticsSchema = z.object({
  homeDir: z.string(),
  platform: z.string(),
  shimBinDir: z.string(),
  cliAvailability: z.object({
    claude: z.boolean(),
    codex: z.boolean(),
    antigravity: z.boolean(),
  }),
  conflictEnvKeys: z.array(z.string()),
  zerosubActive: z.boolean(),
});
export type HostDiagnostics = z.infer<typeof hostDiagnosticsSchema>;

export const pluginSettingsSchema = z.object({
  showDefaultPill: z.boolean().default(false),
  /** Where existing chats show their active profile: the pill above the composer (default), or a chip inside it. */
  composerProfilePlacement: z.enum(["above", "inside"]).default("above"),
  shareMcpServers: z.boolean().default(true),
  shareCodexMcpSignIns: z.boolean().default(false),
  /** Suggested routing rules the user dismissed, as `${pattern}=>${profileId}`. */
  dismissedSuggestions: z.array(z.string()).default([]),
});
export type PluginSettings = z.infer<typeof pluginSettingsSchema>;

const pluginWarningSchema = z.object({
  code: z.enum(["conflict_env_var", "zerosub_active"]),
  message: z.string(),
});
export type PluginWarning = z.infer<typeof pluginWarningSchema>;

/** A profile switch requested while the chat's turn was running; applied when the turn ends. Kept in memory only. */
export const queuedSwitchSchema = z.object({
  profileId: profileIdSchema,
  fromProfileId: profileIdSchema,
  queuedAt: z.number().int().nonnegative(),
});
export type QueuedSwitch = z.infer<typeof queuedSwitchSchema>;

/** The outcome of a queued switch, kept per chat so the client can tell the user once (keyed by a sequence that only grows). */
export const switchNoticeSchema = z.object({
  status: z.enum(["succeeded", "failed"]),
  message: z.string().nullable(),
  seq: z.number().int().nonnegative(),
});
export type SwitchNotice = z.infer<typeof switchNoticeSchema>;

/** A queued switch that could not be applied, kept visible in the chat until dismissed. Kept in memory only. */
export const failedSwitchSchema = z.object({
  profileId: profileIdSchema,
  message: z.string(),
  failedAt: z.number().int().nonnegative(),
});
export type FailedSwitch = z.infer<typeof failedSwitchSchema>;

export const pluginStateSchema = z.object({
  profiles: z.array(profileDtoSchema),
  projectAssignments: z.record(z.string(), profileIdSchema),
  routingRules: z.array(routingRuleDtoSchema),
  host: hostDiagnosticsSchema.nullable(),
  warnings: z.array(pluginWarningSchema),
  settings: pluginSettingsSchema,
  /** The profiles of each workspace's open chats, one entry per profile. */
  workspaceProfiles: z.record(z.string(), z.array(profileIdSchema)),
  /** Switches waiting for the chat's current turn to finish, by agent id. */
  queuedSwitches: z.record(z.string(), queuedSwitchSchema).default({}),
  switchNotices: z.record(z.string(), switchNoticeSchema).default({}),
  failedSwitches: z.record(z.string(), failedSwitchSchema).default({}),
});
export type PluginState = z.infer<typeof pluginStateSchema>;

export const resolvePreviewSchema = z.object({
  profileId: profileIdSchema,
  profileName: z.string(),
  profileColor: profileColorSchema,
  isDefaultProfile: z.boolean(),
  source: profileResolutionSourceSchema,
  ruleId: z.string().nullable(),
  matchedPattern: z.string().nullable(),
});
export type ResolvePreview = z.infer<typeof resolvePreviewSchema>;

export const agentProfileViewSchema = z.object({
  agentId: z.string(),
  managed: z.boolean(),
  pinned: z.boolean(),
  resolved: resolvePreviewSchema.nullable(),
  /** The chat's last turn failed because its account reached a usage limit. */
  limitReached: z.boolean(),
});

/** Why a profile cannot be deleted or have its data reset yet, or null when allowed. */
export function profileRemoveBlockReason(
  profile: Pick<ProfileDto, "name" | "isDefault" | "usesHostDefaults">,
  openChatCount: number,
): string | null {
  if (profile.isDefault) return `"${profile.name}" is the default profile. Make another profile the default first.`;
  if (profile.usesHostDefaults) {
    return `"${profile.name}" uses your existing CLI logins. Give them to another profile first.`;
  }
  if (openChatCount === 0) return null;
  return openChatCount === 1
    ? `"${profile.name}" is used by 1 chat. Archive it first.`
    : `"${profile.name}" is used by ${openChatCount} chats. Archive them first.`;
}
