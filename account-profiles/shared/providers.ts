import { z } from "zod";

// Paseo provider IDs. `claude` and `codex` are built-in; `antigravity` comes from the Antigravity
// provider plugin, so its ID is taken from that plugin and not re-verified in this repo.
export const MANAGED_PROVIDERS = ["claude", "codex", "antigravity"] as const;

export type ManagedProviderId = (typeof MANAGED_PROVIDERS)[number];

export const managedProviderIdSchema = z.enum(MANAGED_PROVIDERS);

export function isManagedProvider(providerId: string | null | undefined): providerId is ManagedProviderId {
  return typeof providerId === "string" && (MANAGED_PROVIDERS as readonly string[]).includes(providerId);
}

export const PROVIDER_DISPLAY_NAMES: Record<ManagedProviderId, string> = {
  claude: "Claude Code",
  codex: "Codex",
  antigravity: "Antigravity",
};

export const PROFILE_COLORS = ["neutral", "blue", "green", "amber", "purple", "rose"] as const;

export type ProfileColor = (typeof PROFILE_COLORS)[number];

export const CONFLICT_ENV_VARS = [
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_SECURESTORAGE_CONFIG_DIR",
  "CODEX_HOME",
] as const;

/** Env keys this plugin owns. Every launch removes them from the request, then sets only the ones it needs. */
export const MANAGED_ENV_KEYS = [
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_SECURESTORAGE_CONFIG_DIR",
  "CODEX_HOME",
  "AGY_CLI_FORCE_FILE_TOKEN_STORAGE",
  "PASEO_ACCOUNT_PROFILE_ID",
  "PASEO_PROFILE_AGY_GEMINI_DIR",
  "PASEO_PROFILE_AGY_HOME",
  "PASEO_PROFILE_SHIM_DIR",
] as const;

/** Agent metadata key a draft composer or continue-in-new-chat action sets to request a profile. */
export const REQUESTED_PROFILE_METADATA_KEY = "account-profiles.requestedProfileId";

/** Stamped by the server after launch, because composer items are not told their chat. */
export const AGENT_ID_METADATA_KEY = "account-profiles.agentId";

function metadataString(metadata: Readonly<Record<string, unknown>>, key: string): string | null {
  const value = metadata[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/** The profile ID a composer metadata record names, or null for Auto and for anything that is not a string. */
export function requestedProfileIdOf(metadata: Readonly<Record<string, unknown>>): string | null {
  return metadataString(metadata, REQUESTED_PROFILE_METADATA_KEY);
}

/** The agent ID stamped after launch, or null when no stamp has landed yet. */
export function stampedAgentIdOf(metadata: Readonly<Record<string, unknown>>): string | null {
  return metadataString(metadata, AGENT_ID_METADATA_KEY);
}

/** Agent label Paseo sets on a subagent, naming its parent agent. */
export const PARENT_AGENT_LABEL = "paseo.parent-agent-id";

export const profileIdSchema = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{0,31}$/u, "Use 1–32 lowercase letters, digits, or dashes");
