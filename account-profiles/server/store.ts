import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { managedProviderIdSchema, profileIdSchema, type ManagedProviderId, type ProfileColor } from "../shared/providers.js";
import {
  agentPinSchema,
  pluginSettingsSchema,
  profileColorSchema,
  profileNameSchema,
  profileRemoveBlockReason,
  resolvedProfilePathsSchema,
  routingRuleDtoSchema,
  type AgentPin,
  type PluginSettings,
  type ResolvedProfilePaths,
  type RoutingRuleDto,
  type RoutingRuleKind,
} from "../shared/types.js";

export const STATE_FILE_NAME = "state.json";
const STATE_VERSION = 1;

const storedProfileSchema = z.object({
  id: profileIdSchema,
  name: profileNameSchema,
  color: profileColorSchema,
  usesHostDefaults: z.boolean(),
  isDefault: z.boolean(),
  claudeDirOverride: z.string().nullable(),
  codexDirOverride: z.string().nullable(),
  agyDirOverride: z.string().nullable(),
  preparedSignature: z.string().nullable(),
  preparedError: z.string().nullable(),
  resolvedPaths: resolvedProfilePathsSchema.nullable(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});

export type StoredProfile = z.infer<typeof storedProfileSchema>;

const storedStateSchema = z.object({
  version: z.literal(STATE_VERSION),
  profiles: z.array(storedProfileSchema),
  projectAssignments: z.record(z.string(), profileIdSchema),
  routingRules: z.array(routingRuleDtoSchema),
  agentPins: z.record(z.string(), agentPinSchema),
  settings: pluginSettingsSchema,
  /** The account label each profile's sign-in was last seen with, per provider. Partial, so a missing provider is fine. */
  knownAccounts: z.record(z.string(), z.partialRecord(managedProviderIdSchema, z.string())).default({}),
  mirroredMcpServers: z.record(z.string(), z.object({ claude: z.array(z.string()).default([]), codex: z.array(z.string()).default([]) })).default({}),
  /** Servers carrying a key that this profile is explicitly allowed to receive, per provider. */
  mcpCredentialAllowances: z.record(z.string(), z.object({ claude: z.array(z.string()).default([]), codex: z.array(z.string()).default([]) })).default({}),
});

export type StoredState = z.infer<typeof storedStateSchema>;

export interface KnownAccountUpdate {
  readonly profileId: string;
  readonly providerId: ManagedProviderId;
  readonly label: string;
}

interface ProfileInputs {
  readonly id: string;
  readonly name: string;
  readonly color: ProfileColor;
  readonly usesHostDefaults: boolean;
  readonly isDefault: boolean;
  readonly claudeDirOverride: string | null;
  readonly codexDirOverride: string | null;
  readonly agyDirOverride: string | null;
}

interface ProfilePatch {
  readonly name?: string;
  readonly color?: ProfileColor;
  readonly usesHostDefaults?: boolean;
  readonly isDefault?: boolean;
  readonly claudeDirOverride?: string | null;
  readonly codexDirOverride?: string | null;
  readonly agyDirOverride?: string | null;
}

interface RulePatch {
  readonly kind?: RoutingRuleKind;
  readonly pattern?: string;
  readonly profileId?: string;
  readonly priority?: number;
}

/** A folder override that is blank means "use the plugin-managed folder", so it is stored as null. */
function blankToNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

type StoreErrorCode = "not_found" | "conflict" | "invalid";

interface StoreError extends Error {
  readonly code: StoreErrorCode;
}

export function storeError(code: StoreErrorCode, message: string): StoreError {
  return Object.assign(new Error(message), { code });
}

/** The part of a profile that decides whether its folders were prepared for the current config. */
interface ProfileSignatureInput {
  readonly id: string;
  readonly usesHostDefaults: boolean;
  readonly claudeDirOverride: string | null;
  readonly codexDirOverride: string | null;
  readonly agyDirOverride: string | null;
}

export function profileConfigSignature(profile: ProfileSignatureInput): string {
  return JSON.stringify([
    profile.id,
    profile.usesHostDefaults,
    profile.claudeDirOverride,
    profile.codexDirOverride,
    profile.agyDirOverride,
  ]);
}

export function profileIsPrepared(profile: StoredProfile): boolean {
  return profile.preparedError === null && profile.preparedSignature === profileConfigSignature(profile);
}

export function findProfile(state: StoredState, id: string): StoredProfile | null {
  return state.profiles.find((profile) => profile.id === id) ?? null;
}

export function requireProfile(state: StoredState, id: string): StoredProfile {
  const profile = findProfile(state, id);
  if (profile === null) throw storeError("not_found", `No account profile with id "${id}".`);
  return profile;
}

export function defaultProfileOf(state: StoredState): StoredProfile {
  const profile = state.profiles.find((candidate) => candidate.isDefault);
  if (profile === undefined) throw new Error("No default account profile exists.");
  return profile;
}

export function hostDefaultProfileOf(state: StoredState): StoredProfile | null {
  return state.profiles.find((candidate) => candidate.usesHostDefaults) ?? null;
}

/** How many chats use a profile, leaving out the `closed` ones: chats known to be archived or deleted. */
export function pinnedAgentCount(state: StoredState, profileId: string, closed: ReadonlySet<string>): number {
  return Object.values(state.agentPins).filter((pin) => pin.profileId === profileId && !closed.has(pin.agentId)).length;
}

/** The profile a chat is pinned to. The pin outlives its profile, so an archived chat never reopens on another account. */
export function requirePinnedProfile(state: StoredState, pin: AgentPin): StoredProfile {
  const profile = findProfile(state, pin.profileId);
  if (profile === null) {
    throw storeError(
      "not_found",
      `This chat used the deleted profile "${pin.profileId}". Create a profile with that ID to open it.`,
    );
  }
  return profile;
}

/** Why a profile cannot be deleted or have its folders cleaned up yet, or null when it can. */
export function removeBlockReason(state: StoredState, profile: StoredProfile, closed: ReadonlySet<string>): string | null {
  return profileRemoveBlockReason(profile, pinnedAgentCount(state, profile.id, closed));
}

/** Seeds the first-run profiles: Personal uses this computer's existing sign-ins, and Work is isolated. */
export function seedState(now: number): StoredState {
  const base = { preparedSignature: null, preparedError: null, resolvedPaths: null, createdAt: now, updatedAt: now };
  const noOverrides = { claudeDirOverride: null, codexDirOverride: null, agyDirOverride: null };
  return {
    version: STATE_VERSION,
    profiles: [
      { ...base, ...noOverrides, id: "personal", name: "Personal", color: "blue", usesHostDefaults: true, isDefault: true },
      { ...base, ...noOverrides, id: "work", name: "Work", color: "amber", usesHostDefaults: false, isDefault: false },
    ],
    projectAssignments: {},
    routingRules: [],
    agentPins: {},
    settings: { showDefaultPill: false, composerProfilePlacement: "above", shareMcpServers: true, shareCodexMcpSignIns: false, dismissedSuggestions: [] },
    knownAccounts: {},
    mirroredMcpServers: {},
    mcpCredentialAllowances: {},
  };
}

/** Throws when the state breaks a rule the store relies on. Reads and writes both go through this check. */
function assertStateInvariants(state: StoredState): void {
  const ids = new Set<string>();
  for (const profile of state.profiles) {
    if (ids.has(profile.id)) throw new Error(`Duplicate account profile id "${profile.id}".`);
    ids.add(profile.id);
  }
  const defaults = state.profiles.filter((profile) => profile.isDefault).length;
  if (defaults !== 1) throw new Error(`Expected exactly one default account profile, found ${defaults}.`);
  const hostDefaults = state.profiles.filter((profile) => profile.usesHostDefaults).length;
  if (hostDefaults > 1) throw new Error(`Expected at most one profile to use host defaults, found ${hostDefaults}.`);
  for (const rule of state.routingRules) {
    if (!ids.has(rule.profileId)) throw new Error(`Routing rule "${rule.id}" names an unknown profile.`);
  }
  for (const [projectId, profileId] of Object.entries(state.projectAssignments)) {
    if (!ids.has(profileId)) throw new Error(`Project "${projectId}" is assigned to an unknown profile.`);
  }
}

function stateReadError(filePath: string, reason: string): Error {
  return new Error(
    `Could not read ${filePath}: ${reason}. Fix the file, or move it elsewhere to start over with the default profiles.`,
  );
}

/** Reads and validates state.json. A missing file seeds the defaults; a damaged file throws and is never overwritten. */
async function loadOrSeedState(filePath: string, now: number): Promise<{ state: StoredState; seeded: boolean }> {
  let raw: string;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { state: seedState(now), seeded: true };
    }
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw stateReadError(filePath, "the file is not valid JSON");
  }
  const result = storedStateSchema.safeParse(parsed);
  if (!result.success) throw stateReadError(filePath, "the file does not match the expected format");
  try {
    assertStateInvariants(result.data);
  } catch (error) {
    throw stateReadError(filePath, error instanceof Error ? error.message : String(error));
  }
  return { state: result.data, seeded: false };
}

/** Writes via a temp file and rename, so a crash never leaves a half-written state.json. */
async function writeStateAtomically(filePath: string, state: StoredState): Promise<void> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const staging = `${filePath}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(staging, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(staging, filePath);
  } catch (error) {
    await fs.rm(staging, { force: true });
    throw error;
  }
  await fs.chmod(filePath, 0o600);
}

/** Moves host-default ownership from its previous holder. Returns the displaced profile's ID, if any. */
function transferHostDefaults(state: StoredState, newHolderId: string, now: number): string | null {
  const previous = state.profiles.find((profile) => profile.usesHostDefaults && profile.id !== newHolderId);
  if (previous === undefined) return null;
  // The mirrored list intentionally survives: the next prepare uses it to remove copies from the old folder set.
  previous.usesHostDefaults = false;
  previous.preparedSignature = null;
  previous.preparedError = null;
  previous.resolvedPaths = null;
  previous.updatedAt = now;
  delete state.knownAccounts[previous.id];
  // Agents pinned to a plain host-default profile keep their native CLI sessions in ~/.claude,
  // ~/.codex and ~/.gemini, so their pins move with the host-default ownership.
  const hadOverrides =
    previous.claudeDirOverride !== null || previous.codexDirOverride !== null || previous.agyDirOverride !== null;
  if (!hadOverrides) {
    for (const pin of Object.values(state.agentPins)) {
      if (pin.profileId === previous.id) pin.profileId = newHolderId;
    }
  }
  return previous.id;
}

function cloneState(state: StoredState): StoredState {
  return structuredClone(state);
}

export interface ProfileStore {
  snapshot(): StoredState;
  subscribe(listener: (state: StoredState) => void): () => void;
  /** Runs `change` on a copy of the state, then checks it and writes it. A throw leaves the state unchanged. */
  mutate<T>(change: (draft: StoredState) => T): Promise<T>;
  /** Stores the folders a prepare produced. A result for a config that changed since it started is dropped. */
  recordPreparation(
    profileId: string,
    prepared: { overrides: { claudeDirOverride: string | null; codexDirOverride: string | null; agyDirOverride: string | null }; resolvedPaths: ResolvedProfilePaths },
    expectedSignature: string,
  ): Promise<void>;
  recordPreparationError(profileId: string, message: string, expectedSignature: string): Promise<void>;
}

export async function openProfileStore(options: {
  filePath: string;
  now?: () => number;
}): Promise<ProfileStore> {
  const now = options.now ?? Date.now;
  const loaded = await loadOrSeedState(options.filePath, now());
  if (loaded.seeded) await writeStateAtomically(options.filePath, loaded.state);

  let current = loaded.state;
  const listeners = new Set<(state: StoredState) => void>();
  let queue: Promise<unknown> = Promise.resolve();

  function commit(next: StoredState): void {
    current = next;
    for (const listener of listeners) listener(current);
  }

  function mutate<T>(change: (draft: StoredState) => T): Promise<T> {
    const run = queue.then(async () => {
      const draft = cloneState(current);
      const result = change(draft);
      assertStateInvariants(draft);
      await writeStateAtomically(options.filePath, draft);
      commit(draft);
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  }

  function mutateProfile(id: string, change: (profile: StoredProfile, draft: StoredState) => void): Promise<void> {
    return mutate((draft) => {
      change(requireProfile(draft, id), draft);
    });
  }

  return {
    snapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    mutate,
    async recordPreparation(profileId, prepared, expectedSignature) {
      // Every agent open re-checks its folders, so an unchanged result must not rewrite state.json.
      const existing = findProfile(current, profileId);
      if (
        existing !== null &&
        profileConfigSignature(existing) === expectedSignature &&
        existing.preparedSignature === expectedSignature &&
        existing.preparedError === null &&
        existing.claudeDirOverride === prepared.overrides.claudeDirOverride &&
        existing.codexDirOverride === prepared.overrides.codexDirOverride &&
        existing.agyDirOverride === prepared.overrides.agyDirOverride &&
        JSON.stringify(existing.resolvedPaths) === JSON.stringify(prepared.resolvedPaths)
      ) {
        return;
      }
      await mutateProfile(profileId, (profile) => {
        if (profileConfigSignature(profile) !== expectedSignature) return;
        const merged = { ...profile, ...prepared.overrides };
        profile.claudeDirOverride = prepared.overrides.claudeDirOverride;
        profile.codexDirOverride = prepared.overrides.codexDirOverride;
        profile.agyDirOverride = prepared.overrides.agyDirOverride;
        profile.resolvedPaths = prepared.resolvedPaths;
        profile.preparedSignature = profileConfigSignature(merged);
        profile.preparedError = null;
      });
    },
    async recordPreparationError(profileId, message, expectedSignature) {
      await mutateProfile(profileId, (profile) => {
        if (profileConfigSignature(profile) !== expectedSignature) return;
        profile.preparedSignature = null;
        profile.preparedError = message;
      });
    },
  };
}

function assertRuleShape(kind: RoutingRuleKind, pattern: string): void {
  if (kind === "path_prefix" && !/^(\/|~)/u.test(pattern)) {
    throw storeError("invalid", "Folder rules must start with / or ~.");
  }
}

/** Changes made to a profile inside a draft. The plugin calls these through `ProfileStore.mutate`. */
export const profileDraftOps = {
  createProfile(draft: StoredState, input: ProfileInputs, now: number): { profile: StoredProfile; displacedProfileId: string | null } {
    if (findProfile(draft, input.id) !== null) {
      throw storeError("conflict", `An account profile with id "${input.id}" already exists.`);
    }
    // Pins outlive a deleted profile. With the default folders its old chats find their own sign-ins again; with any
    // others they would reopen on a different account.
    const otherFolders =
      input.usesHostDefaults || [input.claudeDirOverride, input.codexDirOverride, input.agyDirOverride].some((dir) => blankToNull(dir) !== null);
    if (otherFolders && Object.values(draft.agentPins).some((pin) => pin.profileId === input.id)) {
      throw storeError(
        "conflict",
        `Old chats still use the ID "${input.id}". Pick another ID, or create it without existing CLI logins or custom folders.`,
      );
    }
    const displacedProfileId = input.usesHostDefaults ? transferHostDefaults(draft, input.id, now) : null;
    if (input.isDefault) {
      for (const profile of draft.profiles) profile.isDefault = false;
    }
    const profile: StoredProfile = {
      id: input.id,
      name: input.name,
      color: input.color,
      usesHostDefaults: input.usesHostDefaults,
      isDefault: input.isDefault,
      claudeDirOverride: blankToNull(input.claudeDirOverride),
      codexDirOverride: blankToNull(input.codexDirOverride),
      agyDirOverride: blankToNull(input.agyDirOverride),
      preparedSignature: null,
      preparedError: null,
      resolvedPaths: null,
      createdAt: now,
      updatedAt: now,
    };
    draft.profiles.push(profile);
    return { profile, displacedProfileId };
  },

  updateProfile(draft: StoredState, id: string, patch: ProfilePatch, now: number): { profile: StoredProfile; displacedProfileId: string | null } {
    const profile = requireProfile(draft, id);
    if (patch.isDefault === false && profile.isDefault) {
      throw storeError("conflict", `"${profile.name}" is the default profile. Make another profile the default first.`);
    }
    const before = profileConfigSignature(profile);
    const usesHostDefaults = patch.usesHostDefaults ?? profile.usesHostDefaults;
    const displacedProfileId =
      usesHostDefaults && !profile.usesHostDefaults ? transferHostDefaults(draft, id, now) : null;
    if (patch.isDefault === true && !profile.isDefault) {
      for (const other of draft.profiles) other.isDefault = false;
    }
    profile.name = patch.name ?? profile.name;
    profile.color = patch.color ?? profile.color;
    profile.usesHostDefaults = usesHostDefaults;
    profile.isDefault = patch.isDefault ?? profile.isDefault;
    profile.claudeDirOverride = patch.claudeDirOverride === undefined ? profile.claudeDirOverride : blankToNull(patch.claudeDirOverride);
    profile.codexDirOverride = patch.codexDirOverride === undefined ? profile.codexDirOverride : blankToNull(patch.codexDirOverride);
    profile.agyDirOverride = patch.agyDirOverride === undefined ? profile.agyDirOverride : blankToNull(patch.agyDirOverride);
    profile.updatedAt = now;
    if (profileConfigSignature(profile) !== before) {
      profile.resolvedPaths = null;
      profile.preparedSignature = null;
      profile.preparedError = null;
      // The folders now point at a different sign-in, so the account seen before no longer applies.
      delete draft.knownAccounts[id];
      // Mirrored MCP tracking survives so the next prepare can still remove copies it made.
    }
    return { profile, displacedProfileId };
  },

  /** Refuses the default, the host-default owner, and any profile an open chat uses. Removes its rules and project assignments. */
  deleteProfile(draft: StoredState, id: string, closed: ReadonlySet<string>): void {
    const profile = requireProfile(draft, id);
    const blocked = removeBlockReason(draft, profile, closed);
    if (blocked !== null) throw storeError("conflict", blocked);
    draft.profiles = draft.profiles.filter((candidate) => candidate.id !== id);
    delete draft.knownAccounts[id];
    delete draft.mirroredMcpServers[id];
    delete draft.mcpCredentialAllowances[id];
    draft.routingRules = draft.routingRules.filter((rule) => rule.profileId !== id);
    for (const [projectId, profileId] of Object.entries(draft.projectAssignments)) {
      if (profileId === id) delete draft.projectAssignments[projectId];
    }
  },

  setProjectAssignment(draft: StoredState, projectId: string, profileId: string | null): void {
    if (profileId === null) {
      delete draft.projectAssignments[projectId];
      return;
    }
    requireProfile(draft, profileId);
    draft.projectAssignments[projectId] = profileId;
  },

  createRule(draft: StoredState, rule: RoutingRuleDto): void {
    requireProfile(draft, rule.profileId);
    assertRuleShape(rule.kind, rule.pattern);
    draft.routingRules.push(rule);
  },

  /** Changes any part of a rule. The result must still name an existing profile and a valid pattern. */
  updateRule(draft: StoredState, id: string, patch: RulePatch): RoutingRuleDto {
    const rule = draft.routingRules.find((candidate) => candidate.id === id);
    if (rule === undefined) throw storeError("not_found", `No routing rule with id ${id}.`);
    const next = {
      ...rule,
      kind: patch.kind ?? rule.kind,
      pattern: patch.pattern ?? rule.pattern,
      profileId: patch.profileId ?? rule.profileId,
      priority: patch.priority ?? rule.priority,
    };
    requireProfile(draft, next.profileId);
    assertRuleShape(next.kind, next.pattern);
    Object.assign(rule, next);
    return rule;
  },

  deleteRule(draft: StoredState, id: string): void {
    const before = draft.routingRules.length;
    draft.routingRules = draft.routingRules.filter((rule) => rule.id !== id);
    if (draft.routingRules.length === before) throw storeError("not_found", `No routing rule with id ${id}.`);
  },

  /** Forgets a profile's prepared folders, so the next prepare starts from scratch. The profile itself stays. */
  resetPreparation(draft: StoredState, id: string): void {
    const profile = requireProfile(draft, id);
    profile.preparedSignature = null;
    profile.preparedError = null;
    profile.resolvedPaths = null;
    delete draft.knownAccounts[id];
    // Mirrored MCP tracking survives a reset so the next prepare can still remove copies it made.
  },

  setKnownAccounts(draft: StoredState, updates: readonly KnownAccountUpdate[]): void {
    for (const update of updates) {
      draft.knownAccounts[update.profileId] = { ...draft.knownAccounts[update.profileId], [update.providerId]: update.label };
    }
  },

  /** Allows or revokes one key-carrying MCP server for one profile. Returns whether it is allowed afterwards. */
  setMcpCredentialAllowance(
    draft: StoredState,
    profileId: string,
    provider: "claude" | "codex",
    serverName: string,
    allowed: boolean,
  ): boolean {
    requireProfile(draft, profileId);
    const entry = draft.mcpCredentialAllowances[profileId] ?? { claude: [], codex: [] };
    const names = entry[provider];
    const next = allowed
      ? names.includes(serverName)
        ? names
        : [...names, serverName]
      : names.filter((name) => name !== serverName);
    draft.mcpCredentialAllowances[profileId] = { ...entry, [provider]: next };
    return next.includes(serverName);
  },

  setPin(draft: StoredState, pin: AgentPin): void {
    requireProfile(draft, pin.profileId);
    draft.agentPins[pin.agentId] = pin;
  },

  setSettings(draft: StoredState, patch: { showDefaultPill?: boolean; composerProfilePlacement?: "above" | "inside"; shareMcpServers?: boolean; shareCodexMcpSignIns?: boolean; dismissSuggestion?: string }): PluginSettings {
    const { dismissedSuggestions } = draft.settings;
    draft.settings = {
      ...draft.settings,
      ...Object.fromEntries(Object.entries(patch).filter(([key]) => key !== "dismissSuggestion")),
      dismissedSuggestions:
        patch.dismissSuggestion === undefined ? dismissedSuggestions : [...new Set([...dismissedSuggestions, patch.dismissSuggestion])],
    };
    return draft.settings;
  },
};
