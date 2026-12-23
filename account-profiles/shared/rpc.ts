import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { managedProviderIdSchema, profileIdSchema } from "./providers.js";
import {
  agentProfileViewSchema,
  authStatusResponseSchema,
  mcpStatusResponseSchema,
  pluginSettingsSchema,
  pluginStateSchema,
  profileColorSchema,
  profileDtoSchema,
  profileNameSchema,
  resolvePreviewSchema,
  routingPatternSchema,
  routingRuleDtoSchema,
  routingRuleKindSchema,
} from "./types.js";

const optionalDirOverride = z.string().nullable().optional();

export const getStateRpc = defineRpc({
  name: "state.get",
  input: z.null(),
  output: z.object({ state: pluginStateSchema }),
});

export const watchStateSubscription = defineSubscription({
  name: "state.watch",
  input: z.null(),
  event: z.object({ state: pluginStateSchema }),
});

export const getAuthStatusRpc = defineRpc({
  name: "auth.status",
  input: z.object({ profileId: profileIdSchema.optional(), refresh: z.boolean().optional() }).strict(),
  output: authStatusResponseSchema,
});

export const getMcpStatusRpc = defineRpc({ name: "mcp.status", input: z.object({ profileId: profileIdSchema.optional(), refresh: z.boolean().optional() }).strict(), output: mcpStatusResponseSchema });
export const syncMcpRpc = defineRpc({ name: "mcp.sync", input: z.null(), output: z.object({ syncedProfiles: z.array(z.string()) }) });
const validServerName = (name: string) => !name.startsWith("-") && !/[\u0000-\u001f\u007f]/u.test(name);
export const allowMcpCredentialServerRpc = defineRpc({
  name: "mcp.allow-credential-server",
  input: z.object({ profileId: profileIdSchema, providerId: z.enum(["claude", "codex"]), serverName: z.string().min(1).max(200).refine(validServerName, "Invalid MCP server name"), allowed: z.boolean() }).strict(),
  output: z.object({ allowed: z.boolean() }),
});
const mcpLoginInput = z.object({ profileId: profileIdSchema, providerId: z.enum(["claude", "codex", "antigravity"]), serverName: z.string().min(1).max(200).refine(validServerName, "Invalid MCP server name") }).strict();
export const getMcpLoginCommandRpc = defineRpc({ name: "mcp.login-command", input: mcpLoginInput, output: z.object({ argv: z.array(z.string()), commandPreview: z.string() }) });
export const openMcpLoginTerminalRpc = defineRpc({ name: "mcp.open-login-terminal", input: mcpLoginInput.extend({ workspaceId: z.string().min(1) }).strict(), output: z.object({ terminalId: z.string() }) });
export const copyAntigravityMcpTokenRpc = defineRpc({ name: "mcp.copy-antigravity-token", input: z.object({ sourceProfileId: profileIdSchema, targetProfileId: profileIdSchema, serverName: z.string().min(1).max(200).refine(validServerName, "Invalid MCP server name") }).strict(), output: z.object({ copied: z.literal(true) }) });

export const acceptAccountRpc = defineRpc({
  name: "profiles.accept-account",
  input: z.object({ profileId: profileIdSchema, providerId: managedProviderIdSchema }).strict(),
  output: z.object({ accepted: z.literal(true) }),
});

export const createProfileRpc = defineRpc({
  name: "profiles.create",
  input: z
    .object({
      id: profileIdSchema,
      name: profileNameSchema,
      color: profileColorSchema.default("blue"),
      usesHostDefaults: z.boolean().optional(),
      isDefault: z.boolean().optional(),
      claudeDirOverride: optionalDirOverride,
      codexDirOverride: optionalDirOverride,
      agyDirOverride: optionalDirOverride,
    })
    .strict(),
  output: z.object({ profile: profileDtoSchema }),
});

export const updateProfileRpc = defineRpc({
  name: "profiles.update",
  input: z
    .object({
      id: profileIdSchema,
      name: profileNameSchema.optional(),
      color: profileColorSchema.optional(),
      usesHostDefaults: z.boolean().optional(),
      isDefault: z.boolean().optional(),
      claudeDirOverride: optionalDirOverride,
      codexDirOverride: optionalDirOverride,
      agyDirOverride: optionalDirOverride,
    })
    .strict(),
  output: z.object({ profile: profileDtoSchema }),
});

export const deleteProfileRpc = defineRpc({
  name: "profiles.delete",
  input: z.object({ id: profileIdSchema }).strict(),
  output: z.object({ deleted: z.literal(true) }),
});

export const prepareProfileRpc = defineRpc({
  name: "profiles.prepare",
  input: z.object({ id: profileIdSchema }).strict(),
  output: z.object({ profile: profileDtoSchema }),
});

export const cleanupProfileRpc = defineRpc({
  name: "profiles.cleanup",
  input: z.object({ id: profileIdSchema }).strict(),
  output: z.object({ removed: z.boolean(), path: z.string() }),
});

// Not `pluginSettingsSchema.partial()`: its defaults would fill in every setting left out, so saving one would reset the rest.
export const updateSettingsRpc = defineRpc({
  name: "settings.update",
  input: z
    .object({
      showDefaultPill: z.boolean().optional(),
      composerProfilePlacement: z.enum(["above", "inside"]).optional(),
      shareMcpServers: z.boolean().optional(),
      shareCodexMcpSignIns: z.boolean().optional(),
      /** Added to the dismissed ones, so two quick dismissals both stick. */
      dismissSuggestion: z.string().optional(),
    })
    .strict(),
  output: z.object({ settings: pluginSettingsSchema }),
});

export const assignProjectRpc = defineRpc({
  name: "projects.assign",
  input: z.object({ projectId: z.string().min(1), profileId: profileIdSchema.nullable() }).strict(),
  output: z.object({ projectId: z.string(), profileId: profileIdSchema.nullable() }),
});

export const createRuleRpc = defineRpc({
  name: "rules.create",
  input: z
    .object({
      kind: routingRuleKindSchema,
      pattern: routingPatternSchema,
      profileId: profileIdSchema,
      priority: z.number().int().min(-1000).max(1000).optional(),
    })
    .strict(),
  output: z.object({ rule: routingRuleDtoSchema }),
});

export const updateRuleRpc = defineRpc({
  name: "rules.update",
  input: z
    .object({
      id: z.string().min(1),
      kind: routingRuleKindSchema.optional(),
      pattern: routingPatternSchema.optional(),
      profileId: profileIdSchema.optional(),
      priority: z.number().int().min(-1000).max(1000).optional(),
    })
    .strict(),
  output: z.object({ rule: routingRuleDtoSchema }),
});

export const deleteRuleRpc = defineRpc({
  name: "rules.delete",
  input: z.object({ id: z.string().min(1) }).strict(),
  output: z.object({ deleted: z.literal(true) }),
});

export const resolvePreviewRpc = defineRpc({
  name: "routing.resolve",
  input: z
    .object({
      workspaceId: z.string().min(1).nullable().optional(),
      projectId: z.string().min(1).nullable().optional(),
      cwd: z.string().min(1).nullable().optional(),
    })
    .strict(),
  output: z.object({ resolved: resolvePreviewSchema }),
});

export const getAgentProfileRpc = defineRpc({
  name: "agent.get-profile",
  input: z.object({ agentId: z.string().min(1) }).strict(),
  output: agentProfileViewSchema,
});

export const continueInNewChatRpc = defineRpc({
  name: "agent.continue-with-profile",
  input: z
    .object({
      agentId: z.string().min(1),
      profileId: profileIdSchema,
      carryContext: z.boolean().optional(),
    })
    .strict(),
  output: z.object({
    newAgentId: z.string(),
    workspaceId: z.string(),
    carriedContext: z.boolean(),
  }),
});

export const switchProfileRpc = defineRpc({
  name: "agent.switch-profile",
  input: z.object({ agentId: z.string().min(1), profileId: profileIdSchema }).strict(),
  output: z.object({
    agentId: z.string(),
    profileId: profileIdSchema,
    /** `queued` when the chat's turn was running and the switch applies when it ends. */
    mode: z.enum(["in_place", "queued"]),
  }),
});

export const dismissSwitchFailureRpc = defineRpc({
  name: "agent.dismiss-switch-failure",
  input: z.object({ agentId: z.string().min(1) }).strict(),
  output: z.object({
    agentId: z.string(),
    dismissed: z.boolean(),
  }),
});

export const cancelQueuedSwitchRpc = defineRpc({
  name: "agent.cancel-queued-switch",
  input: z.object({ agentId: z.string().min(1) }).strict(),
  output: z.object({
    agentId: z.string(),
    canceled: z.boolean(),
  }),
});

export const getLoginCommandRpc = defineRpc({
  name: "login.command",
  input: z.object({ profileId: profileIdSchema, providerId: managedProviderIdSchema }).strict(),
  output: z.object({ argv: z.array(z.string()), commandPreview: z.string() }),
});

export const openLoginTerminalRpc = defineRpc({
  name: "login.open-terminal",
  input: z
    .object({
      profileId: profileIdSchema,
      providerId: managedProviderIdSchema,
      workspaceId: z.string().min(1),
    })
    .strict(),
  output: z.object({ terminalId: z.string() }),
});

