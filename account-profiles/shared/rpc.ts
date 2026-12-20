import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { managedProviderIdSchema, profileIdSchema } from "./providers.js";
import {
  agentProfileViewSchema,
  authStatusResponseSchema,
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
    mode: z.literal("in_place"),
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
      printOnly: z.boolean().optional(),
    })
    .strict(),
  output: z.object({
    terminalId: z.string().nullable(),
    argv: z.array(z.string()),
    commandPreview: z.string(),
  }),
});

