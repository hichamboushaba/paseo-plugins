import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PluginCleanup } from "@getpaseo/plugin";
import type {
  PluginHandlerContext,
  PluginHookContext,
  PluginHookResult,
  PluginLaunchWrap,
  PluginServerContext,
  PluginSessionOpenRequest,
} from "@getpaseo/plugin/server";
import {
  CONFLICT_ENV_VARS,
  MANAGED_ENV_KEYS,
  MANAGED_PROVIDERS,
  PARENT_AGENT_LABEL,
  PROVIDER_DISPLAY_NAMES,
  REQUESTED_PROFILE_METADATA_KEY,
  AGENT_ID_METADATA_KEY,
  isManagedProvider,
  requestedProfileIdOf,
  type ManagedProviderId,
} from "../shared/providers.js";
import {
  resolveProfileForContext,
  matchesPathPrefix,
  type ProfileResolution,
  type ResolverInput,
} from "../shared/resolver.js";
import {
  type AccountChange,
  type AgentPin,
  type AuthStatusResponse,
  type HostDiagnostics,
  type McpStatusResponse,
  type PluginState,
  type PluginWarning,
  type ProfileDto,
  type ProviderAuthStatus,
  type ProviderStatusMap,
  type FailedSwitch,
  type QueuedSwitch,
  type ResolvePreview,
  type SwitchNotice,
  type ResolvedProfilePaths,
  type RoutingRuleDto,
} from "../shared/types.js";
import {
  acceptAccountRpc,
  cleanupProfileRpc,
  continueInNewChatRpc,
  createProfileRpc,
  createRuleRpc,
  deleteProfileRpc,
  deleteRuleRpc,
  getAgentProfileRpc,
  getAuthStatusRpc,
  getMcpStatusRpc,
  allowMcpCredentialServerRpc,
  syncMcpRpc,
  getMcpLoginCommandRpc,
  openMcpLoginTerminalRpc,
  copyAntigravityMcpTokenRpc,
  getLoginCommandRpc,
  getStateRpc,
  openLoginTerminalRpc,
  prepareProfileRpc,
  resolvePreviewRpc,
  switchProfileRpc,
  cancelQueuedSwitchRpc,
  dismissSwitchFailureRpc,
  updateProfileRpc,
  updateRuleRpc,
  updateSettingsRpc,
  assignProjectRpc,
  watchStateSubscription,
} from "../shared/rpc.js";
import { createGitRemoteLookup, type GitRemoteLookup } from "./git-remote.js";
import { copyProviderSession } from "./session-copy.js";
import { readTranscript, wrapHandoffPrompt } from "./transcript.js";
import {
  deleteClaudeKeychainCredentials,
  detectZeroSubActive,
  duplicateWarnings,
  probeAntigravityAuthStatus,
  probeAntigravityUsage,
  probeClaudeAuthStatus,
  probeCodexAuthStatus,
  providerStatusUnavailable,
  readClaudeCredentials,
  readClaudeEmail,
  readCodexAuth,
  resolveExecutableOnPath,
  runCommand,
  type ProbeDeps,
  type RunCommand,
} from "./auth-probes.js";
import {
  cleanupProfileData,
  ensureProfilePrepared,
  hostDirsFromEnv,
  loginArgv,
  mcpLoginArgv,
  needsIsolation,
  resolveLayout,
  shellQuote,
  shimBinDirOf,
  withoutShimDir,
  type ProfilePathInput,
} from "./isolation.js";
import { copyAntigravityMcpToken, probeMcpStatuses } from "./mcp-probes.js";
import { claudeMcpCredentialReasons, codexMcpCredentialReasons, extractCodexMcpServers } from "./sanitize-config.js";
import { registerUsageSources } from "./usage-source.js";
import { isUsageLimitError } from "./usage-limit.js";
import {
  defaultProfileOf,
  findProfile,
  hostDefaultProfileOf,
  pinnedAgentCount,
  profileConfigSignature,
  profileDraftOps,
  profileIsPrepared,
  openProfileStore,
  removeBlockReason,
  requirePinnedProfile,
  requireProfile,
  STATE_FILE_NAME,
  storeError,
  type KnownAccountUpdate,
  type ProfileStore,
  type StoredProfile,
  type StoredState,
} from "./store.js";

type PaseoApi = PluginHookContext["paseo"];
type OpenResult = Exclude<PluginHookResult<"agent.open.before">, void | undefined>;

export interface AccountProfilesDeps {
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
  /** The Paseo daemon home, `$PASEO_HOME` or `~/.paseo`. Holds config.json and the plugin's state folder. */
  readonly paseoHome: string;
  /** Where state.json, profile folders and the agy scripts live. */
  readonly dataDir: string;
  readonly platform: NodeJS.Platform;
  readonly runCommand: RunCommand;
  readonly gitRemote: GitRemoteLookup;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  /** How often to retry profiles that failed to prepare. Zero turns the timer off. */
  readonly prepareIntervalMs: number;
  readonly log: (message: string) => void;
}

const MAX_CHAIN_DEPTH = 64;
const DIAGNOSTICS_CACHE_MS = 5_000;
const AUTH_CACHE_MS = 30_000;
const AGY_USAGE_AUTH_CACHE_MS = 60_000;
const PREPARE_RETRY_MS = 60_000;
const AGENT_LIST_PAGE_SIZE = 200;
const NEW_PIN_MS = 60_000;
const EMPTY_CONTEXT: AgentContext = { projectId: null, workspaceDir: null, projectRootPath: null, paths: [] };

interface AgentContext {
  readonly projectId: string | null;
  readonly workspaceDir: string | null;
  readonly projectRootPath: string | null;
  /** Folders that routing rules match against: the agent's cwd, its workspace folder, and the project root. */
  readonly paths: readonly string[];
}

function resolveDeps(overrides: Partial<AccountProfilesDeps> = {}): AccountProfilesDeps {
  const env = overrides.env ?? process.env;
  const homeDir = overrides.homeDir ?? os.homedir();
  const paseoHome = overrides.paseoHome ?? (env.PASEO_HOME && env.PASEO_HOME !== "" ? env.PASEO_HOME : path.join(homeDir, ".paseo"));
  const runCommandFn = overrides.runCommand ?? runCommand;
  const now = overrides.now ?? Date.now;
  return {
    env,
    homeDir,
    paseoHome,
    dataDir: overrides.dataDir ?? path.join(paseoHome, "account-profiles"),
    platform: overrides.platform ?? process.platform,
    runCommand: runCommandFn,
    gitRemote: overrides.gitRemote ?? createGitRemoteLookup({ runCommand: runCommandFn, env, now }),
    fetch: overrides.fetch ?? globalThis.fetch,
    now,
    prepareIntervalMs: overrides.prepareIntervalMs ?? PREPARE_RETRY_MS,
    log: overrides.log ?? ((message) => console.error(`[account-profiles] ${message}`)),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isString(value: string | null | undefined): value is string {
  return typeof value === "string" && value !== "";
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function profileInputOf(profile: StoredProfile): ProfilePathInput {
  return {
    profileId: profile.id,
    usesHostDefaults: profile.usesHostDefaults,
    claudeDirOverride: profile.claudeDirOverride,
    codexDirOverride: profile.codexDirOverride,
    agyDirOverride: profile.agyDirOverride,
  };
}

function profileDtoOf(profile: StoredProfile, pinCount: number): ProfileDto {
  return {
    id: profile.id,
    name: profile.name,
    color: profile.color,
    usesHostDefaults: profile.usesHostDefaults,
    isDefault: profile.isDefault,
    claudeDirOverride: profile.claudeDirOverride,
    codexDirOverride: profile.codexDirOverride,
    agyDirOverride: profile.agyDirOverride,
    isPrepared: profileIsPrepared(profile),
    preparedError: profile.preparedError,
    pinnedAgentCount: pinCount,
    resolvedPaths: profile.resolvedPaths,
    createdAt: profile.createdAt,
    updatedAt: profile.updatedAt,
  };
}

function previewOf(state: StoredState, resolution: ProfileResolution): ResolvePreview {
  const profile = requireProfile(state, resolution.profileId);
  return {
    profileId: profile.id,
    profileName: profile.name,
    profileColor: profile.color,
    isDefaultProfile: profile.isDefault,
    source: resolution.source,
    ruleId: resolution.ruleId,
    matchedPattern: resolution.matchedPattern,
  };
}

/** Expands a leading `~` to the home folder, so a folder typed as `~/Work` matches the same rules as its absolute path. */
function expandHomeDir(value: string, homeDir: string): string {
  if (value === "~") return homeDir;
  return value.startsWith("~/") ? path.join(homeDir, value.slice(2)) : value;
}

const RESTORE_REASONS = ["resume", "refresh", "import"] as const;

/** The part of a state subscription the plugin uses: where it pushes, and when it has ended. */
interface StateWatcher {
  readonly paseo: PaseoApi;
  readonly signal: AbortSignal;
  push(event: { state: PluginState }): unknown;
}

function sameWrap(a: PluginLaunchWrap, b: PluginLaunchWrap): boolean {
  return a.length === b.length && a.every((part, index) => part === b[index]);
}

/** The account a signed-in provider shows, by email or else account ID. Null when nobody is signed in. */
function accountLabelOf(status: ProviderAuthStatus | undefined): string | null {
  if (status?.status !== "authenticated") return null;
  const label = status.email ?? status.accountId;
  return isString(label) ? label : null;
}

/** False when a profile was deleted, reset or given other folders since `before` was read, so a check of it is out of date. */
function hasSameSignIn(state: StoredState, before: StoredProfile): boolean {
  const now = findProfile(state, before.id);
  return (
    now !== null &&
    profileConfigSignature(now) === profileConfigSignature(before) &&
    // A check of an unprepared profile prepares it, so only a lost preparation means a reset.
    (before.preparedSignature === null || now.preparedSignature === before.preparedSignature)
  );
}

/**
 * Compares each signed-in account with the one its profile was last seen with. A profile with chats keeps its stored
 * label until the user accepts the change; one without chats takes the new label. Pure: the caller stores `updates`.
 */
function compareAccounts(
  state: StoredState,
  profiles: readonly StoredProfile[],
  byProfile: Readonly<Record<string, ProviderStatusMap>>,
): { accountChanges: AccountChange[]; updates: KnownAccountUpdate[] } {
  const accountChanges: AccountChange[] = [];
  const updates: KnownAccountUpdate[] = [];
  for (const profile of profiles) {
    const hasChats = Object.values(state.agentPins).some((pin) => pin.profileId === profile.id);
    for (const providerId of MANAGED_PROVIDERS) {
      const label = accountLabelOf(byProfile[profile.id]?.[providerId]);
      if (label === null) continue;
      const known = state.knownAccounts[profile.id]?.[providerId];
      if (known === undefined || !hasChats) {
        if (known !== label) updates.push({ profileId: profile.id, providerId, label });
      } else if (known !== label) {
        accountChanges.push({ profileId: profile.id, providerId, from: known, to: label });
      }
    }
  }
  return { accountChanges, updates };
}

/** What Paseo 0.23.0 added to the handler context. Older versions leave both out. */
interface CallerSessionContext {
  origin?: { sessionId?: string };
  paseo: { access?: { sessions: { list(): Promise<ReadonlyArray<{ sessionId: string; transport: string }>> } } };
}

/** Whether the app that made this call runs on the Paseo computer. False when Paseo cannot tell. */
async function isCallerOnThisComputer(context: PluginHandlerContext): Promise<boolean> {
  const { origin, paseo } = context as unknown as CallerSessionContext;
  if (origin?.sessionId === undefined || paseo.access === undefined) return false;
  try {
    const sessions = await paseo.access.sessions.list();
    const transport = sessions.find((session) => session.sessionId === origin.sessionId)?.transport;
    return transport === "local" || transport === "local_ipc";
  } catch {
    // Listing sessions needs a permission that a restricted caller does not have.
    return false;
  }
}

/** Creates the Account Profiles server plugin. Every dependency is injectable so tests can drive it without the daemon. */
export function createServerPlugin(server: PluginServerContext, overrides: Partial<AccountProfilesDeps> = {}): PluginCleanup {
  const deps = resolveDeps(overrides);
  const hostDirs = hostDirsFromEnv(deps.env);
  const stateFile = path.join(deps.dataDir, STATE_FILE_NAME);
  const shimBinDir = shimBinDirOf(deps.dataDir);
  const authCache = new Map<string, { providers: ProviderStatusMap; expiresAt: number }>();
  const agyUsageAuthCache = new Map<string, { status: ProviderAuthStatus; expiresAt: number }>();
  const mcpCache = new Map<string, { providers: McpStatusResponse["byProfile"][string]; expiresAt: number }>();
  let storePromise: Promise<ProfileStore> | null = null;
  let preparing: Promise<void> | null = null;
  let startupSweepDone = false;
  let disposed = false;
  let diagnosticsCache: { value: Promise<HostDiagnostics>; expiresAt: number } | null = null;
  const taskChains = new Map<string, Promise<unknown>>();
  /** Chats whose last turn failed on a usage limit. Kept in memory only: a restart clears them. */
  const usageLimitedChats = new Set<string>();
  /** Switches requested mid-turn, applied at the turn boundary. Kept in memory only: a restart clears them. */
  const queuedSwitches = new Map<string, QueuedSwitch>();
  const queuedSwitchAttempts = new Map<string, number>();
  const queuedSwitchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Queued-switch outcomes by chat, toasted once by the client. Kept in memory only. */
  const switchNotices = new Map<string, SwitchNotice>();
  /** Queued switches that could not be applied, shown in the chat until dismissed. Kept in memory only. */
  const failedSwitches = new Map<string, FailedSwitch>();
  let switchNoticeSeq = 0;

  function getStore(): Promise<ProfileStore> {
    storePromise ??= openProfileStore({ filePath: stateFile, now: deps.now }).catch((error: unknown) => {
      // Fail closed without caching the failure, so a fixed state.json is picked up on the next call.
      storePromise = null;
      throw error;
    });
    return storePromise;
  }

  /** A profile's folder inputs with its overrides normalized the way a prepare stores them. */
  function effectiveInputOf(profile: StoredProfile): ProfilePathInput {
    const { normalizedOverrides } = resolveLayout(profileInputOf(profile), deps.homeDir, deps.dataDir, deps.platform);
    return { ...profileInputOf(profile), ...normalizedOverrides };
  }

  /** Names the folder outright when the daemon's environment moves the existing logins: a pasted command may run without it. */
  function loginInputOf(profile: StoredProfile): ProfilePathInput {
    const input = effectiveInputOf(profile);
    if (!input.usesHostDefaults) return input;
    return {
      ...input,
      claudeDirOverride: input.claudeDirOverride ?? hostDirs.claudeDir,
      codexDirOverride: input.codexDirOverride ?? hostDirs.codexDir,
    };
  }

  function probeDeps(): ProbeDeps {
    return {
      env: { ...deps.env, PATH: withoutShimDir(deps.env.PATH ?? "", shimBinDir) },
      homeDir: deps.homeDir,
      runCommand: deps.runCommand,
    };
  }

  /** Refuses a profile unless its sign-in for one provider is confirmed. Only that provider is probed. */
  async function requireSignedIn(profile: StoredProfile, paths: ResolvedProfilePaths, providerId: ManagedProviderId): Promise<void> {
    const probe = probeDeps();
    const signIn =
      providerId === "claude"
        ? await probeClaudeAuthStatus(paths, probe)
        : providerId === "codex"
          ? await probeCodexAuthStatus(paths, probe)
          : await probeAntigravityAuthStatus(paths, probe);
    if (signIn.status === "authenticated") return;
    const providerName = PROVIDER_DISPLAY_NAMES[providerId];
    if (signIn.status === "not_installed") {
      throw storeError("conflict", `${providerName} is not installed on the daemon host, so its sign-in could not be checked.`);
    }
    if (signIn.status === "error") {
      throw storeError("conflict", `Could not check whether "${profile.name}" is signed in to ${providerName}. Try again.`);
    }
    throw storeError("conflict", `"${profile.name}" is signed out of ${providerName}. Sign in from Settings first.`);
  }

  /** Creates or refreshes a profile's folders. Records the outcome on the profile and throws when preparation fails. */
  async function prepareProfile(profile: StoredProfile) {
    mcpCache.delete(profile.id);
    const store = await getStore();
    // Permissions for servers that are gone, or no longer carry a key, would silently re-share a same-named
    // server added later with a new key. Drop them so sharing is asked about again.
    const allowances = store.snapshot().mcpCredentialAllowances[profile.id];
    if (allowances !== undefined) {
      const hostNames = {
        claude: new Set((await hostCredentialServerList("claude")).map((entry) => entry.name)),
        codex: new Set((await hostCredentialServerList("codex")).map((entry) => entry.name)),
      };
      const stale = (["claude", "codex"] as const).flatMap((providerId) =>
        allowances[providerId]
          .filter((name) => !hostNames[providerId].has(name))
          .map((name) => ({ providerId, name })),
      );
      if (stale.length > 0) {
        await store.mutate((draft) => {
          for (const { providerId, name } of stale) {
            profileDraftOps.setMcpCredentialAllowance(draft, profile.id, providerId, name, false);
          }
        });
      }
    }
    const expected = profileConfigSignature(profile);
    try {
      const prepared = await ensureProfilePrepared(profileInputOf(profile), {
        homeDir: deps.homeDir,
        dataDir: deps.dataDir,
        platform: deps.platform,
        hostDirs,
      }, {
        shareMcpServers: store.snapshot().settings.shareMcpServers,
        shareCodexMcpSignIns: store.snapshot().settings.shareCodexMcpSignIns,
        previousMirrored: store.snapshot().mirroredMcpServers[profile.id],
        allowedMcpServers: store.snapshot().mcpCredentialAllowances[profile.id],
      });
      const mirrored = { claude: prepared.mirroredClaudeKeys, codex: prepared.mirroredCodexKeys };
      const currentMirrored = store.snapshot().mirroredMcpServers[profile.id];
      if (JSON.stringify(currentMirrored ?? { claude: [], codex: [] }) !== JSON.stringify(mirrored)) {
        await store.mutate((draft) => {
          const target = findProfile(draft, profile.id);
          if (target !== null && profileConfigSignature(target) === expected) draft.mirroredMcpServers[profile.id] = mirrored;
        });
      }
      await store.recordPreparation(profile.id, { overrides: prepared.normalizedOverrides, resolvedPaths: prepared.paths }, expected);
      return prepared;
    } catch (error) {
      const message = errorMessage(error);
      await store.recordPreparationError(profile.id, message, expected).catch(() => undefined);
      throw new Error(`Could not set up "${profile.name}": ${message}`);
    }
  }

  /** Prepares a profile without throwing; the outcome lands on the profile's `preparedError`. */
  async function prepareBestEffort(profileId: string): Promise<void> {
    const store = await getStore();
    const profile = findProfile(store.snapshot(), profileId);
    if (profile === null) return;
    try {
      await prepareProfile(profile);
    } catch (error) {
      deps.log(errorMessage(error));
    }
  }

  /** Folders for a profile, from state when they are already prepared, otherwise from a fresh prepare. */
  async function pathsFor(profile: StoredProfile): Promise<ResolvedProfilePaths> {
    if (profileIsPrepared(profile) && profile.resolvedPaths !== null) return profile.resolvedPaths;
    return (await prepareProfile(profile)).paths;
  }

  function kickPrepare(): void {
    if (disposed || preparing !== null) return;
    preparing = (async () => {
      const store = await getStore();
      // The first run prepares every profile, so stale mirrored MCP copies (including keys copied before they
      // were withheld) are cleaned up at startup instead of waiting for each profile's next chat.
      const sweepAll = !startupSweepDone;
      startupSweepDone = true;
      for (const profile of store.snapshot().profiles) {
        if (disposed) return;
        if (sweepAll) {
          await serialize(`profile:${profile.id}`, () => prepareBestEffort(profile.id));
        } else if (!profileIsPrepared(profile)) {
          await prepareBestEffort(profile.id);
        }
      }
    })()
      .catch((error: unknown) => deps.log(`Preparing profiles failed: ${errorMessage(error)}`))
      .finally(() => {
        preparing = null;
      });
  }

  /** Host diagnostics are cached briefly, so each agent pin write does not rescan PATH. `fresh` bypasses the cache. */
  function hostDiagnostics(fresh: boolean): Promise<HostDiagnostics> {
    const now = deps.now();
    if (!fresh && diagnosticsCache !== null && diagnosticsCache.expiresAt > now) return diagnosticsCache.value;
    const value = readHostDiagnostics();
    diagnosticsCache = { value, expiresAt: now + DIAGNOSTICS_CACHE_MS };
    value.catch(() => {
      if (diagnosticsCache?.value === value) diagnosticsCache = null;
    });
    return value;
  }

  async function readHostDiagnostics(): Promise<HostDiagnostics> {
    const pathEnv = withoutShimDir(deps.env.PATH ?? "", shimBinDir);
    const [claude, codex, agy, zerosubActive] = await Promise.all([
      resolveExecutableOnPath("claude", pathEnv),
      resolveExecutableOnPath("codex", pathEnv),
      resolveExecutableOnPath("agy", pathEnv),
      detectZeroSubActive(deps.paseoHome),
    ]);
    return {
      homeDir: deps.homeDir,
      platform: deps.platform,
      shimBinDir,
      cliAvailability: { claude: claude !== null, codex: codex !== null, antigravity: agy !== null },
      conflictEnvKeys: CONFLICT_ENV_VARS.filter((key) => (deps.env[key] ?? "") !== ""),
      zerosubActive,
    };
  }

  /** Pins old enough to look up. A chat is pinned just before Paseo registers it, so a new pin always counts as open. */
  function settledPins(state: StoredState): AgentPin[] {
    return Object.values(state.agentPins).filter((pin) => deps.now() - pin.pinnedAt >= NEW_PIN_MS);
  }

  /**
   * Reads Paseo's chat list once. `closed` holds the settled pins the list leaves out, such as archived chats or chats
   * whose provider is off, so they count as closed. `workspaceProfiles` holds the profiles of each workspace's open
   * chats, leaving out subagents. Every page is read whenever any chat is pinned, so no workspace is missed.
   */
  async function scanChats(
    paseo: PaseoApi,
    state: StoredState,
  ): Promise<{ closed: Set<string>; workspaceProfiles: Record<string, string[]> }> {
    const closed = new Set(settledPins(state).map((pin) => pin.agentId));
    const profilesByWorkspace = new Map<string, Set<string>>();
    const hasPins = Object.keys(state.agentPins).length > 0;
    let cursor: string | undefined;
    while (hasPins) {
      const page = await paseo.agents.list({ includeBackground: true, page: { limit: AGENT_LIST_PAGE_SIZE, cursor } });
      for (const entry of page.entries) {
        closed.delete(entry.agent.id);
        const pin = state.agentPins[entry.agent.id];
        const workspaceId = entry.agent.workspaceId;
        if (pin === undefined || !isString(workspaceId) || entry.agent.labels[PARENT_AGENT_LABEL] !== undefined) continue;
        const profiles = profilesByWorkspace.get(workspaceId) ?? new Set<string>();
        profiles.add(pin.profileId);
        profilesByWorkspace.set(workspaceId, profiles);
      }
      if (page.pageInfo.nextCursor === null) break;
      cursor = page.pageInfo.nextCursor;
    }
    const workspaceProfiles = Object.fromEntries([...profilesByWorkspace].map(([id, profiles]) => [id, [...profiles]]));
    return { closed, workspaceProfiles };
  }

  /** A profile's archived and deleted chats, read one by one so deleting or resetting never overlooks an open chat. */
  async function closedChats(paseo: PaseoApi, state: StoredState, profileId: string): Promise<Set<string>> {
    const closed = new Set<string>();
    for (const pin of settledPins(state)) {
      if (pin.profileId !== profileId) continue;
      const refreshed = await paseo.agents.ref(pin.agentId).refresh();
      if (refreshed === null || isString(refreshed.agent.archivedAt)) closed.add(pin.agentId);
    }
    return closed;
  }

  async function buildState(paseo: PaseoApi, fresh: boolean): Promise<PluginState> {
    const store = await getStore();
    const snapshot = store.snapshot();
    const { closed, workspaceProfiles } = await scanChats(paseo, snapshot);
    const host = await hostDiagnostics(fresh);
    const hostProfile = hostDefaultProfileOf(snapshot);
    const warnings: PluginWarning[] = host.conflictEnvKeys.flatMap((key) => {
      if (key !== "CLAUDE_CONFIG_DIR" && key !== "CODEX_HOME") {
        return [{ code: "conflict_env_var" as const, message: `${key} is set on the daemon host and may override profile sign-ins.` }];
      }
      // Isolated launches set these themselves, so only the profile on the existing logins is affected.
      if (hostProfile === null) return [];
      const [dir, usual] = key === "CODEX_HOME" ? [hostDirs.codexDir, "~/.codex"] : [hostDirs.claudeDir, "~/.claude"];
      return [{
        code: "conflict_env_var" as const,
        message: `${key} is set on the daemon host, so "${hostProfile.name}" uses ${dir} instead of ${usual}.`,
      }];
    });
    if (host.zerosubActive) {
      warnings.push({
        code: "zerosub_active",
        message:
          "The zerosub plugin also changes which account chats use. Turn it off to use Account Profiles.",
      });
    }
    return {
      profiles: snapshot.profiles.map((profile) => profileDtoOf(profile, pinnedAgentCount(snapshot, profile.id, closed))),
      projectAssignments: { ...snapshot.projectAssignments },
      routingRules: snapshot.routingRules,
      host,
      warnings,
      settings: snapshot.settings,
      workspaceProfiles,
      queuedSwitches: Object.fromEntries(queuedSwitches),
      switchNotices: Object.fromEntries(switchNotices),
      failedSwitches: Object.fromEntries(failedSwitches),
    };
  }

  async function profileDtoById(paseo: PaseoApi, id: string): Promise<ProfileDto> {
    const snapshot = (await getStore()).snapshot();
    const { closed } = await scanChats(paseo, snapshot);
    return profileDtoOf(requireProfile(snapshot, id), pinnedAgentCount(snapshot, id, closed));
  }

  function clearAuthCaches(profileId?: string): void {
    if (profileId === undefined) {
      authCache.clear();
      agyUsageAuthCache.clear();
    } else {
      authCache.delete(profileId);
      agyUsageAuthCache.delete(profileId);
    }
  }

  async function antigravityUsageAuth(profileId: string, paths: ResolvedProfilePaths): Promise<ProviderAuthStatus> {
    const cached = agyUsageAuthCache.get(profileId);
    if (cached !== undefined && cached.expiresAt > deps.now()) return cached.status;
    const status = await probeAntigravityAuthStatus(paths, probeDeps());
    agyUsageAuthCache.set(profileId, { status, expiresAt: deps.now() + AGY_USAGE_AUTH_CACHE_MS });
    return status;
  }

  async function listIsolatedProfiles(provider: ManagedProviderId) {
    const snapshot = (await getStore()).snapshot();
    return snapshot.profiles
      .filter(
        (profile) =>
          profileIsPrepared(profile) && profile.resolvedPaths !== null && needsIsolation(effectiveInputOf(profile), provider),
      )
      .map((profile) => ({ id: profile.id, name: profile.name, paths: profile.resolvedPaths! }));
  }

  async function preparedIsolatedPaths(profileId: string, provider: ManagedProviderId): Promise<ResolvedProfilePaths | null> {
    const profile = findProfile((await getStore()).snapshot(), profileId);
    if (profile === null || !needsIsolation(effectiveInputOf(profile), provider)) return null;
    if (!profileIsPrepared(profile) || profile.resolvedPaths === null) return null;
    return profile.resolvedPaths;
  }

  async function authStatusFor(profile: StoredProfile, refresh: boolean): Promise<ProviderStatusMap> {
    const cached = authCache.get(profile.id);
    if (!refresh && cached !== undefined && cached.expiresAt > deps.now()) return cached.providers;
    let paths: ResolvedProfilePaths;
    try {
      paths = await pathsFor(profile);
    } catch (error) {
      return providerStatusUnavailable(errorMessage(error));
    }
    const probe = probeDeps();
    const [claude, codex, antigravity] = await Promise.all([
      probeClaudeAuthStatus(paths, probe),
      probeCodexAuthStatus(paths, probe),
      probeAntigravityAuthStatus(paths, probe),
    ]);
    const providers = { claude, codex, antigravity };
    const now = deps.now();
    authCache.set(profile.id, { providers, expiresAt: now + AUTH_CACHE_MS });
    agyUsageAuthCache.set(profile.id, { status: antigravity, expiresAt: now + AGY_USAGE_AUTH_CACHE_MS });
    return providers;
  }

  async function authStatus(profileId: string | undefined, refresh: boolean): Promise<AuthStatusResponse> {
    const store = await getStore();
    const snapshot = store.snapshot();
    const profiles = profileId === undefined ? snapshot.profiles : [requireProfile(snapshot, profileId)];
    const entries = await Promise.all(profiles.map(async (profile) => [profile.id, await authStatusFor(profile, refresh)] as const));
    const byProfile = Object.fromEntries(entries);
    const { accountChanges, updates } = compareAccounts(snapshot, profiles, byProfile);
    if (updates.length > 0) {
      await store.mutate((draft) => {
        const checked = profiles.filter((profile) => hasSameSignIn(draft, profile));
        profileDraftOps.setKnownAccounts(draft, compareAccounts(draft, checked, byProfile).updates);
      });
    }
    return { byProfile, duplicateWarnings: duplicateWarnings(byProfile), accountChanges };
  }

  async function locateContext(paseo: PaseoApi, input: { workspaceId: string | null; cwd: string }): Promise<AgentContext> {
    let projectId: string | null = null;
    let workspaceDir: string | null = null;
    let projectRootPath: string | null = null;
    if (input.workspaceId !== null) {
      const workspace = await paseo.workspaces.ref(input.workspaceId).refresh();
      if (workspace !== null) {
        projectId = workspace.projectId;
        workspaceDir = workspace.workspaceDirectory ?? null;
        projectRootPath = workspace.projectRootPath;
      }
    }
    if (projectId === null || projectRootPath === null) {
      // A workspace-less helper, or a worktree whose record is gone, is matched by its folder instead.
      const { projects } = await paseo.projects.list();
      const match = projects
        .filter((project) => matchesPathPrefix(input.cwd, project.projectRootPath, deps.homeDir, deps.platform === "darwin"))
        .sort((a, b) => b.projectRootPath.length - a.projectRootPath.length)[0];
      if (match !== undefined) {
        projectId ??= match.projectId;
        projectRootPath ??= match.projectRootPath;
      }
    }
    return {
      projectId,
      workspaceDir,
      projectRootPath,
      paths: unique([input.cwd, workspaceDir, projectRootPath].filter(isString)),
    };
  }

  /** Walks the parent chain upward until a pinned ancestor, so a subagent follows its parent's profile. */
  async function collectAncestors(
    paseo: PaseoApi,
    parentAgentId: string | null,
    pins: Readonly<Record<string, AgentPin>>,
  ): Promise<string[]> {
    const ids: string[] = [];
    let current = parentAgentId;
    while (current !== null && ids.length < MAX_CHAIN_DEPTH && !ids.includes(current)) {
      ids.push(current);
      if (pins[current] !== undefined) break;
      const refreshed = await paseo.agents.ref(current).refresh();
      current = refreshed?.agent.labels[PARENT_AGENT_LABEL] ?? null;
    }
    return ids;
  }

  async function gitRemoteUrlFor(state: StoredState, directory: string): Promise<string | null> {
    if (!state.routingRules.some((rule) => rule.kind === "git_remote")) return null;
    const result = await deps.gitRemote(directory);
    if (result.kind === "error") {
      throw new Error(
        `The chat did not start because a routing rule needs its Git remote. ${result.message}`,
      );
    }
    return result.kind === "ok" ? result.url : null;
  }

  function resolverInputFor(
    state: StoredState,
    input: {
      reason: ResolverInput["reason"];
      pin: AgentPin | null;
      requestedProfileId: string | null;
      ancestorAgentIds: readonly string[];
      context: AgentContext;
      gitRemoteUrl: string | null;
    },
  ): ResolverInput {
    const pins = new Map<string, AgentPin>();
    for (const id of input.ancestorAgentIds) {
      const pin = state.agentPins[id] as AgentPin | undefined;
      if (pin !== undefined) pins.set(id, pin);
    }
    return {
      reason: input.reason,
      pin: input.pin,
      requestedProfileId: input.requestedProfileId,
      ancestorAgentIds: input.ancestorAgentIds,
      pins,
      project:
        input.context.projectId === null
          ? null
          : { id: input.context.projectId, assignedProfileId: state.projectAssignments[input.context.projectId] ?? null },
      paths: input.context.paths,
      gitRemoteUrl: input.gitRemoteUrl,
      rules: state.routingRules,
      hostDefaultProfileId: hostDefaultProfileOf(state)?.id ?? null,
      defaultProfileId: defaultProfileOf(state).id,
      homeDir: deps.homeDir,
      caseInsensitive: deps.platform === "darwin",
    };
  }

  /**
   * Picks the profile for one agent. Each lookup runs only when the answers before it leave the choice open,
   * so a pin, a resume, a draft choice, a pinned parent or a project assignment never reads the workspace, the
   * project list or git. A broken git remote therefore blocks only the opens that routing rules actually decide.
   */
  async function planAgent(
    paseo: PaseoApi,
    state: StoredState,
    input: {
      reason: ResolverInput["reason"];
      pin: AgentPin | null;
      workspaceId: string | null;
      cwd: string;
      parentAgentId: string | null;
      requestedProfileId: string | null;
    },
  ): Promise<ProfileResolution> {
    const resolveWith = (context: AgentContext, ancestorAgentIds: readonly string[], gitRemoteUrl: string | null) =>
      resolveProfileForContext(
        resolverInputFor(state, {
          reason: input.reason,
          pin: input.pin,
          requestedProfileId: input.requestedProfileId,
          ancestorAgentIds,
          context,
          gitRemoteUrl,
        }),
      );
    const decidedWithoutContext =
      input.pin !== null ||
      input.requestedProfileId !== null ||
      RESTORE_REASONS.some((reason) => reason === input.reason);
    if (decidedWithoutContext) return resolveWith(EMPTY_CONTEXT, [], null);

    const ancestorAgentIds = await collectAncestors(paseo, input.parentAgentId, state.agentPins);
    if (ancestorAgentIds.some((id) => state.agentPins[id] !== undefined)) {
      return resolveWith(EMPTY_CONTEXT, ancestorAgentIds, null);
    }
    const context = await locateContext(paseo, { workspaceId: input.workspaceId, cwd: input.cwd });
    if (context.projectId !== null && state.projectAssignments[context.projectId] !== undefined) {
      return resolveWith(context, ancestorAgentIds, null);
    }
    const gitRemoteUrl = await gitRemoteUrlFor(state, context.projectRootPath ?? input.cwd);
    return resolveWith(context, ancestorAgentIds, gitRemoteUrl);
  }

  /** Env and launch wrap for one open. Managed keys are always removed first; only the active profile's are set. */
  function launchOverrides(
    request: PluginSessionOpenRequest,
    input: ProfilePathInput,
    paths: ResolvedProfilePaths,
    wrapPath: string,
    provider: ManagedProviderId,
  ): OpenResult {
    const env: Record<string, string> = { ...request.env };
    for (const key of MANAGED_ENV_KEYS) delete env[key];
    if (env.PATH !== undefined) env.PATH = withoutShimDir(env.PATH, shimBinDir);
    if (!needsIsolation(input, provider)) return { ...request, env };

    switch (provider) {
      case "claude":
        env.CLAUDE_CONFIG_DIR = paths.claudeDir;
        return { ...request, env };
      case "codex":
        env.CODEX_HOME = paths.codexDir;
        return { ...request, env };
      case "antigravity": {
        const basePath = withoutShimDir(env.PATH ?? deps.env.PATH ?? "", shimBinDir);
        env.PATH = [shimBinDir, basePath].filter((part) => part !== "").join(path.delimiter);
        env.PASEO_ACCOUNT_PROFILE_ID = input.profileId;
        env.PASEO_PROFILE_AGY_GEMINI_DIR = paths.agyGeminiDir;
        env.PASEO_PROFILE_AGY_HOME = paths.agyHomeDir;
        env.PASEO_PROFILE_SHIM_DIR = shimBinDir;
        // The wrap is the only guard on `agy acp`, so an isolated Antigravity launch always gets it.
        const wrap: PluginLaunchWrap = [wrapPath];
        if (request.wrap !== undefined && !sameWrap(request.wrap, wrap)) {
          throw new Error("The chat did not start because another plugin also changes how Antigravity starts. Turn one of them off.");
        }
        return { ...request, env, wrap };
      }
    }
  }

  /** Runs tasks with the same key one after another, so each one sees what the one before it wrote. */
  function serialize<T>(key: `chat:${string}` | `profile:${string}` | `switch:${string}`, task: () => Promise<T>): Promise<T> {
    const previous = taskChains.get(key) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(task);
    const tail = run.catch(() => undefined);
    taskChains.set(key, tail);
    void tail.then(() => {
      if (taskChains.get(key) === tail) taskChains.delete(key);
    });
    return run;
  }

  async function handleAgentOpen(request: PluginSessionOpenRequest, paseo: PaseoApi): Promise<OpenResult | undefined> {
    const provider = request.provider;
    if (!isManagedProvider(provider)) return undefined;
    const result = await serialize(`chat:${request.agentId}`, () => openAgent(request, paseo, provider));
    // Fire-and-forget: the identity stamp must never delay or fail the launch.
    stampAgentIdentity(paseo, request.agentId, request.metadata);
    stampLiveAgentsOnce(paseo);
    return result;
  }

  async function openAgent(request: PluginSessionOpenRequest, paseo: PaseoApi, provider: ManagedProviderId): Promise<OpenResult> {
    const store = await getStore();
    const state = store.snapshot();
    const existingPin = state.agentPins[request.agentId] ?? null;
    const parentAgentId = request.labels[PARENT_AGENT_LABEL] ?? null;
    // A workspace-less helper with no parent is hidden and short-lived, so it is routed but never pinned.
    const isHelper = request.workspaceId === null && parentAgentId === null;

    const resolution = await planAgent(paseo, state, {
      reason: request.reason,
      pin: existingPin,
      workspaceId: request.workspaceId,
      cwd: request.cwd,
      parentAgentId,
      requestedProfileId: requestedProfileIdOf(request.metadata),
    });
    // Takes turns with resetting the profile, so its folders are never removed under a starting chat.
    const opened = await serialize(`profile:${resolution.profileId}`, async () => {
      const currentPin = store.snapshot().agentPins[request.agentId] ?? null;
      if (currentPin?.profileId !== existingPin?.profileId) return null;
      // Read again after planning, so the profile and its folders reflect every change made while planning ran.
      // Fails closed: a missing profile or a folder that cannot be prepared stops the launch.
      const profile =
        existingPin === null
          ? requireProfile(store.snapshot(), resolution.profileId)
          : requirePinnedProfile(store.snapshot(), existingPin);
      const prepared = await prepareProfile(profile);

      if (existingPin === null && !isHelper) {
        await store.mutate((draft) =>
          profileDraftOps.setPin(draft, {
            agentId: request.agentId,
            profileId: profile.id,
            source: resolution.source,
            ruleId: resolution.ruleId,
            matchedPattern: resolution.matchedPattern,
            pinnedAt: deps.now(),
          }),
        );
      }
      return { profile, prepared };
    });
    // The chat moved to another profile while this open waited its turn: start over from the new pin.
    if (opened === null) return openAgent(request, paseo, provider);
    const { profile, prepared } = opened;
    const input: ProfilePathInput = { ...profileInputOf(profile), ...prepared.normalizedOverrides };
    return launchOverrides(request, input, prepared.paths, prepared.wrapPath, provider);
  }

  async function loginFor(profileId: string, providerId: ManagedProviderId, withCode: boolean) {
    const store = await getStore();
    const paths = await pathsFor(requireProfile(store.snapshot(), profileId));
    // Read again after preparing, so the folders match what the prepare stored.
    const profile = requireProfile(store.snapshot(), profileId);
    const argv = loginArgv(loginInputOf(profile), paths, providerId, withCode);
    return { profile, argv, commandPreview: argv.map(shellQuote).join(" ") };
  }

  async function mcpLoginFor(profileId: string, providerId: "claude" | "codex" | "antigravity", serverName: string) {
    const store = await getStore();
    const profile = requireProfile(store.snapshot(), profileId);
    const paths = await pathsFor(profile);
    const current = requireProfile(store.snapshot(), profileId);
    const argv = mcpLoginArgv(loginInputOf(current), paths, providerId, serverName);
    return { profile: current, argv, commandPreview: argv.map(shellQuote).join(" ") };
  }

  /** Host MCP servers carrying a key, with field labels only (never values), for one provider. */
  async function hostCredentialServerList(providerId: "claude" | "codex"): Promise<Array<{ name: string; reasons: string[] }>> {
    try {
      if (providerId === "claude") {
        const parsed: unknown = JSON.parse(await fs.readFile(path.join(deps.homeDir, ".claude.json"), "utf8"));
        const servers =
          parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
            ? (parsed as { mcpServers?: unknown }).mcpServers
            : undefined;
        if (servers === null || typeof servers !== "object" || Array.isArray(servers)) return [];
        return Object.entries(servers as Record<string, unknown>)
          .map(([name, definition]) => ({ name, reasons: claudeMcpCredentialReasons(definition) }))
          .filter((entry) => entry.reasons.length > 0);
      }
      const raw = await fs.readFile(path.join(deps.homeDir, ".codex", "config.toml"), "utf8");
      return [...extractCodexMcpServers(raw).entries()]
        .map(([name, statements]) => ({ name, reasons: codexMcpCredentialReasons(statements) }))
        .filter((entry) => entry.reasons.length > 0);
    } catch {
      return [];
    }
  }

  async function mcpStatus(profileId: string | undefined, refresh: boolean): Promise<McpStatusResponse> {
    const store = await getStore();
    const profiles = profileId === undefined ? store.snapshot().profiles : [requireProfile(store.snapshot(), profileId)];
    const entries = await Promise.all(profiles.map(async (profile) => {
      const cached = mcpCache.get(profile.id);
      if (!refresh && cached !== undefined && cached.expiresAt > deps.now()) return [profile.id, cached.providers] as const;
      const paths = await pathsFor(profile);
      const providers = await probeMcpStatuses(paths, probeDeps());
      mcpCache.set(profile.id, { providers, expiresAt: deps.now() + 30_000 });
      return [profile.id, providers] as const;
    }));
    const byProfile = Object.fromEntries(entries);
    for (const [id, providers] of Object.entries(byProfile)) {
      providers.antigravity.servers = providers.antigravity.servers.map((server) => server.canLogin ? { ...server, copyFromProfileIds: Object.entries(byProfile).filter(([otherId, other]) => otherId !== id && other.antigravity.servers.some((candidate) => candidate.name === server.name && candidate.status === "signed_in")).map(([otherId]) => otherId) } : server);
    }
    // Key-carrying host servers are listed per isolated profile after the cache lookup, so the list is never stale.
    if (store.snapshot().settings.shareMcpServers) {
      const hostLists = {
        claude: await hostCredentialServerList("claude"),
        codex: await hostCredentialServerList("codex"),
      };
      const allowancesByProfile = store.snapshot().mcpCredentialAllowances;
      for (const [id, providers] of Object.entries(byProfile)) {
        const profile = findProfile(store.snapshot(), id);
        if (profile === null) continue;
        for (const providerId of ["claude", "codex"] as const) {
          providers[providerId].credentialServers = needsIsolation(effectiveInputOf(profile), providerId)
            ? hostLists[providerId].map(({ name, reasons }) => ({
                name,
                reasons,
                allowed: allowancesByProfile[id]?.[providerId]?.includes(name) ?? false,
              }))
            : [];
        }
      }
    }
    return { byProfile };
  }

  /** Drops a chat's usage-limit mark, and tells the watchers only when there was one. */
  function forgetUsageLimit(agentId: string): void {
    if (usageLimitedChats.delete(agentId)) publishState();
  }

  function clearQueuedSwitchTimer(agentId: string): void {
    const timer = queuedSwitchTimers.get(agentId);
    if (timer !== undefined) {
      clearTimeout(timer);
      queuedSwitchTimers.delete(agentId);
    }
  }

  function dropQueuedSwitch(agentId: string): boolean {
    clearQueuedSwitchTimer(agentId);
    queuedSwitchAttempts.delete(agentId);
    return queuedSwitches.delete(agentId);
  }

  function setQueuedSwitch(agentId: string, profileId: string, fromProfileId: string): void {
    failedSwitches.delete(agentId);
    const existing = queuedSwitches.get(agentId);
    queuedSwitches.set(agentId, {
      profileId,
      fromProfileId,
      queuedAt: existing?.profileId === profileId ? existing.queuedAt : deps.now(),
    });
  }

  function setSwitchNotice(agentId: string, status: "succeeded" | "failed", message: string): void {
    switchNotices.set(agentId, { status, message, seq: ++switchNoticeSeq });
    while (switchNotices.size > 50) {
      const oldest = switchNotices.keys().next().value as string;
      switchNotices.delete(oldest);
    }
  }

  function isBusyAgent(agent: { status?: unknown; activeTurn?: unknown }): boolean {
    return agent.status === "running" || agent.status === "initializing" || agent.activeTurn != null;
  }

  /** Terminal switch failures drop the queue; anything else (background work, transient IO) is retried a bounded number of times. */
  function isTerminalSwitchError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return /signed out|expired|not installed|Could not find this chat's history|already uses|not set up yet|no profile yet|Invalid session id|integrity check|archived|changed while switching|No profile/iu.test(
      message,
    );
  }

  function scheduleQueuedRetry(agentId: string, paseo: PaseoApi): void {
    clearQueuedSwitchTimer(agentId);
    const timer = setTimeout(() => {
      queuedSwitchTimers.delete(agentId);
      void applyQueuedSwitch(agentId, paseo);
    }, 3_000);
    timer.unref?.();
    queuedSwitchTimers.set(agentId, timer);
  }

  /**
   * Switches a chat to another profile in place: copies that chat's saved session to the target profile (never
   * credentials or settings), repins, and reloads the session under the new profile. While the chat's turn is
   * running, the switch is queued instead and applied at the turn boundary. Serialized per chat, so a manual
   * switch, a queued apply, and a cancel can never interleave; busyness is re-checked after every slow step.
   */
  async function performSwitchInPlace(
    input: { agentId: string; profileId: string },
    paseo: PaseoApi,
    options: { fromQueue?: boolean } = {},
  ): Promise<{ mode: "in_place" | "queued" }> {
    return serialize(`switch:${input.agentId}`, async () => {
      // This attempt may have waited behind a cancel, or behind a switch to another profile. The caller sees its
      // queue entry is gone and stops.
      if (options.fromQueue === true && queuedSwitches.get(input.agentId)?.profileId !== input.profileId) {
        return { mode: "queued" as const };
      }
      const store = await getStore();
      const state = store.snapshot();
      const targetProfile = requireProfile(state, input.profileId);
      if (!profileIsPrepared(targetProfile) || targetProfile.resolvedPaths === null) {
        throw storeError("conflict", `"${targetProfile.name}" is not set up yet. Check it in Settings.`);
      }
      const previousPin = state.agentPins[input.agentId] as AgentPin | undefined;
      if (previousPin === undefined) {
        throw storeError("invalid", "This chat has no profile yet. Reload it, then switch.");
      }
      if (previousPin.profileId === input.profileId) {
        if (options.fromQueue === true) {
          dropQueuedSwitch(input.agentId);
          failedSwitches.delete(input.agentId);
          setSwitchNotice(input.agentId, "succeeded", `Switched to ${targetProfile.name}.`);
          publishState();
          return { mode: "in_place" as const };
        }
        throw storeError("invalid", `This chat already uses "${targetProfile.name}".`);
      }

      const agentRef = paseo.agents.ref(input.agentId);
      const refreshed = await agentRef.refresh();
      if (refreshed === null) throw storeError("not_found", `No agent with id ${input.agentId}.`);
      const agent = refreshed.agent;
      if (isString(agent.archivedAt)) {
        throw storeError("invalid", "This chat is archived, so it cannot switch.");
      }
      if (!isManagedProvider(agent.provider)) {
        throw storeError("invalid", "Only Claude Code, Codex, and Antigravity chats can switch in place.");
      }
      const provider = agent.provider;
      await requireSignedIn(targetProfile, targetProfile.resolvedPaths, provider);

      // The sign-in probe can take seconds, during which a turn may have started: decide busyness on a fresh snapshot.
      const freshRefreshed = await agentRef.refresh();
      if (freshRefreshed === null) throw storeError("not_found", `No agent with id ${input.agentId}.`);
      const freshAgent = freshRefreshed.agent;
      if (isBusyAgent(freshAgent)) {
        setQueuedSwitch(input.agentId, input.profileId, previousPin.profileId);
        publishState();
        return { mode: "queued" as const };
      }
      // Paseo's own items, such as heartbeats and pull request watches, outlive the session. Provider sessions stop with it.
      // Paseo refuses to list the work of a chat that never had any.
      const backgroundWork = (freshAgent.backgroundWork?.count ?? 0) > 0 ? await agentRef.backgroundWork.list() : [];
      if (backgroundWork.some((item) => !item.id.startsWith("heartbeat:") && !item.id.startsWith("daemon:"))) {
        throw storeError("conflict", "Wait for this chat's background work to finish, then switch.");
      }

      const sessionId =
        (isString(freshAgent.persistence?.sessionId) ? freshAgent.persistence.sessionId : null) ??
        (isString(freshAgent.runtimeInfo?.sessionId) ? freshAgent.runtimeInfo.sessionId : null);
      const targetPaths = targetProfile.resolvedPaths;
      /** Restores the previous pin only when it is still the one this switch wrote. */
      const restorePreviousPin = async (): Promise<boolean> => {
        const currentPin = store.snapshot().agentPins[input.agentId] as AgentPin | undefined;
        if (currentPin?.profileId !== input.profileId) return false;
        await store.mutate((draft) => profileDraftOps.setPin(draft, previousPin));
        return true;
      };

      await serialize(`profile:${targetProfile.id}`, async () => {
        // Re-read the pin under the profile lock: a switch with a stale snapshot must never clobber a newer pin.
        const currentPin = store.snapshot().agentPins[input.agentId] as AgentPin | undefined;
        if (currentPin?.profileId !== previousPin.profileId) {
          throw storeError("conflict", "This chat's profile changed while switching. Try again.");
        }
        if (sessionId !== null) {
          const sourceProfile = requirePinnedProfile(state, previousPin);
          const sourcePaths =
            sourceProfile.resolvedPaths ??
            resolveLayout(profileInputOf(sourceProfile), deps.homeDir, deps.dataDir, deps.platform, hostDirs).paths;
          const copy = await copyProviderSession({
            provider,
            sourcePaths,
            targetPaths,
            cwd: freshAgent.cwd,
            sessionId,
            platform: deps.platform,
          });
          // Providers report a missing session only on the next message, after the restart has already succeeded.
          if (!copy.found && (await readTranscript(agentRef.timeline)) !== null) {
            throw storeError("conflict", "Could not find this chat's history, so it cannot switch. Continue in a new chat instead.");
          }
        }

        await store.mutate((draft) =>
          profileDraftOps.setPin(draft, {
            agentId: input.agentId,
            profileId: input.profileId,
            source: "switched",
            ruleId: null,
            matchedPattern: null,
            pinnedAt: deps.now(),
          }),
        );
      });

      // A turn that started during the copy must not be reloaded mid-flight: roll the pin back and queue instead.
      const beforeReload = await agentRef.refresh();
      if (beforeReload === null) throw storeError("not_found", `No agent with id ${input.agentId}.`);
      if (isBusyAgent(beforeReload.agent)) {
        await restorePreviousPin().catch((error: unknown) => {
          deps.log(`Could not restore previous profile pin for ${input.agentId}: ${errorMessage(error)}`);
        });
        setQueuedSwitch(input.agentId, input.profileId, previousPin.profileId);
        publishState();
        return { mode: "queued" as const };
      }

      try {
        await agentRef.reload();
      } catch (error) {
        const restored = await restorePreviousPin().catch((restoreError: unknown) => {
          deps.log(`Could not restore previous profile pin for ${input.agentId}: ${errorMessage(restoreError)}`);
          return false;
        });
        throw new Error(
          restored
            ? `Could not switch to "${targetProfile.name}", so this chat stays on its previous profile. ${errorMessage(error)}`
            : `Could not switch to "${targetProfile.name}", and this chat's profile may have changed. Check its profile pill. ${errorMessage(error)}`,
        );
      }

      dropQueuedSwitch(input.agentId);
      const hadFailedSwitch = failedSwitches.delete(input.agentId);
      if (hadFailedSwitch && options.fromQueue !== true) publishState();
      if (options.fromQueue === true) {
        setSwitchNotice(input.agentId, "succeeded", `Switched to ${targetProfile.name}.`);
        publishState();
      }
      forgetUsageLimit(input.agentId);
      return { mode: "in_place" as const };
    });
  }

  const MAX_QUEUED_SWITCH_ATTEMPTS = 5;

  /** Applies a queued switch at a turn boundary; retries a bounded number of times for transient failures. */
  async function applyQueuedSwitch(agentId: string, paseo: PaseoApi): Promise<void> {
    if (disposed) return;
    const queued = queuedSwitches.get(agentId);
    if (queued === undefined) return;
    clearQueuedSwitchTimer(agentId);
    const stillQueued = () => queuedSwitches.get(agentId)?.profileId === queued.profileId;
    const attempt = (queuedSwitchAttempts.get(agentId) ?? 0) + 1;
    queuedSwitchAttempts.set(agentId, attempt);
    const fail = (message: string) => {
      dropQueuedSwitch(agentId);
      failedSwitches.set(agentId, { profileId: queued.profileId, message, failedAt: deps.now() });
      while (failedSwitches.size > 50) {
        failedSwitches.delete(failedSwitches.keys().next().value as string);
      }
      setSwitchNotice(agentId, "failed", message);
      publishState();
    };
    try {
      const result = await performSwitchInPlace({ agentId, profileId: queued.profileId }, paseo, { fromQueue: true });
      if (result.mode === "queued" && stillQueued()) {
        if (attempt >= MAX_QUEUED_SWITCH_ATTEMPTS) {
          fail("Could not switch this chat because it stayed busy. Switch again when it is idle.");
        } else {
          scheduleQueuedRetry(agentId, paseo);
          publishState();
        }
      }
    } catch (error) {
      if (!stillQueued()) return;
      if (!isTerminalSwitchError(error) && attempt < MAX_QUEUED_SWITCH_ATTEMPTS) {
        scheduleQueuedRetry(agentId, paseo);
        publishState();
        return;
      }
      const message = error instanceof Error ? error.message : "Could not switch this chat.";
      deps.log(`Queued switch failed for ${agentId}: ${message}`);
      fail(message);
    }
  }
  const stampChains = new Map<string, Promise<void>>();
  let stampSweepStarted = false;

  /** Stamps this chat's agent ID into its metadata so composer items can identify their chat. */
  function stampAgentIdentity(
    paseo: PaseoApi,
    agentId: string,
    knownMetadata?: Readonly<Record<string, unknown>>,
  ): void {
    if (disposed || knownMetadata?.[AGENT_ID_METADATA_KEY] === agentId) return;
    const previous = stampChains.get(agentId) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(async () => {
      if (disposed) return;
      const handle = paseo.agents.ref(agentId);
      const refreshed = await handle.refresh().catch(() => null);
      const agent = refreshed?.agent;
      if (!agent || agent.archivedAt || !isManagedProvider(agent.provider)) return;
      if (agent.metadata?.[AGENT_ID_METADATA_KEY] === agentId) return;
      await handle.setMetadata({ [AGENT_ID_METADATA_KEY]: agentId }).catch(() => undefined);
    });
    stampChains.set(agentId, run);
    void run
      .catch(() => undefined)
      .finally(() => {
        if (stampChains.get(agentId) === run) stampChains.delete(agentId);
      });
  }

  /** Stamps chats that were already live when the plugin loaded, once per plugin run. */
  function stampLiveAgentsOnce(paseo: PaseoApi): void {
    if (stampSweepStarted || disposed) return;
    stampSweepStarted = true;
    void paseo.agents
      .list()
      .then((listed) => {
        for (const entry of listed.entries) {
          const agent = entry.agent;
          if (agent.archivedAt || agent.status === "closed" || !isManagedProvider(agent.provider)) continue;
          stampAgentIdentity(paseo, agent.id, agent.metadata);
        }
      })
      .catch(() => {
        stampSweepStarted = false;
      });
  }

  const unhooks: Array<() => void> = [
    server.addHook("agent.open.before", async ({ request }, context) => handleAgentOpen(request, context.paseo)),
    // A chat is pinned before Paseo lists it, so the sidebar badges are refreshed once it appears.
    server.addHook("agent.create.after", async ({ agent }, { paseo }) => {
      publishState();
      stampAgentIdentity(paseo, agent.id, agent.metadata);
      stampLiveAgentsOnce(paseo);
    }),
    server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
      forgetUsageLimit(agent.id);
      stampAgentIdentity(paseo, agent.id, agent.metadata);
    }),
    server.addHook("agent.turn.after", async ({ agent, outcome }, context) => {
      clearAuthCaches();
      if (outcome.kind === "failed" && isUsageLimitError(outcome.error) && !usageLimitedChats.has(agent.id)) {
        usageLimitedChats.add(agent.id);
        publishState();
      }
      if (queuedSwitches.has(agent.id)) {
        void applyQueuedSwitch(agent.id, context.paseo);
      }
    }),
    server.addHook("agent.archive.after", async ({ agent }) => {
      usageLimitedChats.delete(agent.id);
      dropQueuedSwitch(agent.id);
      failedSwitches.delete(agent.id);
      publishState();
    }),
  ];

  // One state payload is built per change and shared by every watcher, so N watchers cost one build.
  const stateWatchers = new Set<StateWatcher>();
  let stateChain: Promise<void> = Promise.resolve();
  let unsubscribeStore: (() => void) | null = null;

  function publishState(only: StateWatcher | null = null): void {
    stateChain = stateChain
      .then(async () => {
        const targets = (only === null ? [...stateWatchers] : [only]).filter(
          (watcher) => stateWatchers.has(watcher) && !watcher.signal.aborted,
        );
        const first = targets[0];
        if (first === undefined) return;
        const payload = { state: await buildState(first.paseo, false) };
        await Promise.allSettled(targets.map((watcher) => Promise.resolve(watcher.push(payload))));
      })
      .catch((error: unknown) => deps.log(`Could not send the profile state: ${errorMessage(error)}`));
  }

  async function watchStore(): Promise<void> {
    const store = await getStore();
    unsubscribeStore ??= store.subscribe(() => publishState());
  }

  server.handle(getStateRpc, async (_input, context) => ({ state: await buildState(context.paseo, true) }));

  server.handle(watchStateSubscription, (_input, context) => {
    const watcher: StateWatcher = context;
    stateWatchers.add(watcher);
    watchStore()
      .then(() => publishState(watcher))
      .catch((error: unknown) => deps.log(`Could not watch the profile state: ${errorMessage(error)}`));
    return () => {
      stateWatchers.delete(watcher);
    };
  });

  server.handle(getAuthStatusRpc, async (input) => {
    const refresh = input.refresh === true;
    if (refresh) clearAuthCaches(input.profileId);
    return authStatus(input.profileId, refresh);
  });
  server.handle(getMcpStatusRpc, async (input) => {
    if (input.refresh) { if (input.profileId === undefined) mcpCache.clear(); else mcpCache.delete(input.profileId); }
    return mcpStatus(input.profileId, input.refresh ?? false);
  });
  server.handle(allowMcpCredentialServerRpc, async (input) => {
    const store = await getStore();
    const profile = requireProfile(store.snapshot(), input.profileId);
    if (input.allowed) {
      if (!needsIsolation(effectiveInputOf(profile), input.providerId)) {
        throw storeError(
          "conflict",
          `"${profile.name}" uses your existing CLI logins for ${PROVIDER_DISPLAY_NAMES[input.providerId]}, so there is nothing to share into it.`,
        );
      }
      const listed = await hostCredentialServerList(input.providerId);
      if (!listed.some((entry) => entry.name === input.serverName)) {
        throw storeError(
          "conflict",
          `"${input.serverName}" was not found on this computer with a key in its settings. Refresh and try again.`,
        );
      }
    }
    const allowed = await serialize(`profile:${profile.id}`, async () => {
      const result = await store.mutate((draft) =>
        profileDraftOps.setMcpCredentialAllowance(draft, profile.id, input.providerId, input.serverName, input.allowed),
      );
      const current = findProfile(store.snapshot(), profile.id);
      if (current !== null) await prepareProfile(current);
      return result;
    });
    mcpCache.delete(profile.id);
    return { allowed };
  });
  server.handle(syncMcpRpc, async () => {
    const store = await getStore();
    const profiles = store.snapshot().profiles.filter((profile) => !profile.usesHostDefaults || profile.claudeDirOverride !== null || profile.codexDirOverride !== null || profile.agyDirOverride !== null);
    await Promise.all(profiles.map((profile) => serialize(`profile:${profile.id}`, () => prepareBestEffort(profile.id))));
    mcpCache.clear();
    return { syncedProfiles: profiles.map((profile) => profile.id) };
  });
  server.handle(copyAntigravityMcpTokenRpc, async (input) => {
    if (input.sourceProfileId === input.targetProfileId) throw storeError("conflict", "Choose a different profile to copy the MCP sign-in from.");
    await serialize(`profile:${input.targetProfileId}`, async () => {
      const store = await getStore();
      const source = requireProfile(store.snapshot(), input.sourceProfileId);
      const target = requireProfile(store.snapshot(), input.targetProfileId);
      const sourcePaths = await pathsFor(source);
      const targetPaths = await pathsFor(target);
      await copyAntigravityMcpToken({ sourceAgyDataDir: sourcePaths.agyDataDir, targetAgyDataDir: targetPaths.agyDataDir, sourceAgyGeminiDir: sourcePaths.agyGeminiDir, targetAgyGeminiDir: targetPaths.agyGeminiDir, serverName: input.serverName });
    });
    mcpCache.delete(input.targetProfileId);
    return { copied: true as const };
  });

  server.handle(acceptAccountRpc, async (input) => {
    const store = await getStore();
    const profile = requireProfile(store.snapshot(), input.profileId);
    const label = accountLabelOf((await authStatusFor(profile, false))[input.providerId]);
    if (label === null) {
      throw storeError("conflict", `"${profile.name}" is not signed in to ${PROVIDER_DISPLAY_NAMES[input.providerId]}.`);
    }
    await store.mutate((draft) => {
      if (!hasSameSignIn(draft, profile)) throw storeError("conflict", `"${profile.name}" just changed. Refresh the status, then try again.`);
      profileDraftOps.setKnownAccounts(draft, [{ profileId: profile.id, providerId: input.providerId, label }]);
    });
    return { accepted: true as const };
  });

  server.handle(createProfileRpc, async (input, context) => {
    const store = await getStore();
    const created = await store.mutate((draft) =>
      profileDraftOps.createProfile(
        draft,
        {
          id: input.id,
          name: input.name,
          color: input.color,
          usesHostDefaults: input.usesHostDefaults ?? false,
          isDefault: input.isDefault ?? false,
          claudeDirOverride: input.claudeDirOverride ?? null,
          codexDirOverride: input.codexDirOverride ?? null,
          agyDirOverride: input.agyDirOverride ?? null,
        },
        deps.now(),
      ),
    );
    clearAuthCaches();
    await prepareBestEffort(created.profile.id);
    if (created.displacedProfileId !== null) await prepareBestEffort(created.displacedProfileId);
    return { profile: await profileDtoById(context.paseo, created.profile.id) };
  });

  server.handle(updateProfileRpc, async (input, context) => {
    const store = await getStore();
    const before = requireProfile(store.snapshot(), input.id);
    const updated = await store.mutate((draft) => profileDraftOps.updateProfile(draft, input.id, input, deps.now()));
    mcpCache.delete(input.id);
    clearAuthCaches();
    mcpCache.clear();
    if (profileConfigSignature(before) !== profileConfigSignature(updated.profile)) {
      await prepareBestEffort(input.id);
    }
    if (updated.displacedProfileId !== null) await prepareBestEffort(updated.displacedProfileId);
    return { profile: await profileDtoById(context.paseo, input.id) };
  });

  server.handle(deleteProfileRpc, async (input, context) => {
    const store = await getStore();
    await serialize(`profile:${input.id}`, async () => {
      const closed = await closedChats(context.paseo, store.snapshot(), input.id);
      await store.mutate((draft) => profileDraftOps.deleteProfile(draft, input.id, closed));
    });
    clearAuthCaches();
    return { deleted: true as const };
  });

  server.handle(prepareProfileRpc, async (input, context) => {
    await prepareBestEffort(input.id);
    clearAuthCaches(input.id);
    mcpCache.delete(input.id);
    return { profile: await profileDtoById(context.paseo, input.id) };
  });

  // Removes a profile's folders. A profile that still exists keeps its record and rules, and its prepared state is
  // reset so the next prepare starts clean. An ID whose profile is already deleted only has its folders removed.
  server.handle(cleanupProfileRpc, async (input, context) => {
    const store = await getStore();
    const removed = await serialize(`profile:${input.id}`, async () => {
      const profile = findProfile(store.snapshot(), input.id);
      if (profile !== null) {
        const closed = await closedChats(context.paseo, store.snapshot(), input.id);
        const blocked = removeBlockReason(store.snapshot(), profile, closed);
        if (blocked !== null) throw storeError("conflict", blocked);
      }
      // First, so a Keychain failure leaves the profile as it was instead of half reset.
      if (deps.platform === "darwin") {
        const isolated = { profileId: input.id, usesHostDefaults: false, claudeDirOverride: null, codexDirOverride: null, agyDirOverride: null };
        const { claudeDir } = resolveLayout(isolated, deps.homeDir, deps.dataDir, deps.platform).paths;
        await deleteClaudeKeychainCredentials(claudeDir, { env: probeDeps().env, runCommand: deps.runCommand });
      }
      const result = await cleanupProfileData(input.id, deps.dataDir);
      if (profile !== null) {
        await store.mutate((draft) => profileDraftOps.resetPreparation(draft, input.id));
      }
      return result;
    });
    clearAuthCaches(input.id);
    mcpCache.delete(input.id);
    return removed;
  });

  server.handle(updateSettingsRpc, async (input) => {
    const store = await getStore();
    const before = store.snapshot().settings;
    const settings = await store.mutate((draft) => profileDraftOps.setSettings(draft, input));
    if (before.shareMcpServers !== settings.shareMcpServers || before.shareCodexMcpSignIns !== settings.shareCodexMcpSignIns) {
      mcpCache.clear();
      await Promise.all(store.snapshot().profiles.filter((profile) => !profile.usesHostDefaults || profile.claudeDirOverride !== null || profile.codexDirOverride !== null).map((profile) =>
        serialize(`profile:${profile.id}`, () => prepareBestEffort(profile.id)),
      ));
    }
    return { settings };
  });

  server.handle(assignProjectRpc, async (input) => {
    const store = await getStore();
    await store.mutate((draft) => profileDraftOps.setProjectAssignment(draft, input.projectId, input.profileId));
    return { projectId: input.projectId, profileId: input.profileId };
  });

  server.handle(createRuleRpc, async (input) => {
    const store = await getStore();
    const rule: RoutingRuleDto = {
      id: randomUUID(),
      kind: input.kind,
      pattern: input.pattern,
      profileId: input.profileId,
      priority: input.priority ?? 0,
      createdAt: deps.now(),
    };
    await store.mutate((draft) => profileDraftOps.createRule(draft, rule));
    return { rule };
  });

  server.handle(updateRuleRpc, async (input) => {
    const store = await getStore();
    const { id, ...patch } = input;
    const rule = await store.mutate((draft) => profileDraftOps.updateRule(draft, id, patch));
    return { rule: { ...rule } };
  });

  server.handle(deleteRuleRpc, async (input) => {
    const store = await getStore();
    await store.mutate((draft) => profileDraftOps.deleteRule(draft, input.id));
    return { deleted: true as const };
  });

  server.handle(resolvePreviewRpc, async (input, context: PluginHandlerContext) => {
    const store = await getStore();
    const state = store.snapshot();
    let scope: AgentContext = EMPTY_CONTEXT;
    // The folder whose git remote the rules compare against: the project root, or the cwd outside any project.
    let directory: string | null = null;
    if (isString(input.workspaceId)) {
      scope = await locateContext(context.paseo, { workspaceId: input.workspaceId, cwd: "" });
      directory = scope.projectRootPath ?? scope.workspaceDir;
    } else if (isString(input.projectId)) {
      const { projects } = await context.paseo.projects.list();
      const project = projects.find((candidate) => candidate.projectId === input.projectId);
      if (project === undefined) throw storeError("not_found", `No project with id ${input.projectId}.`);
      scope = {
        projectId: project.projectId,
        workspaceDir: null,
        projectRootPath: project.projectRootPath,
        paths: [project.projectRootPath],
      };
      directory = project.projectRootPath;
    } else if (isString(input.cwd)) {
      const cwd = expandHomeDir(input.cwd, deps.homeDir);
      scope = await locateContext(context.paseo, { workspaceId: null, cwd });
      directory = scope.projectRootPath ?? cwd;
    }
    const projectDecides = scope.projectId !== null && state.projectAssignments[scope.projectId] !== undefined;
    const gitRemoteUrl = directory === null || projectDecides ? null : await gitRemoteUrlFor(state, directory);
    const resolution = resolveProfileForContext(
      resolverInputFor(state, {
        reason: null,
        pin: null,
        requestedProfileId: null,
        ancestorAgentIds: [],
        context: scope,
        gitRemoteUrl,
      }),
    );
    return { resolved: previewOf(state, resolution) };
  });

  server.handle(getAgentProfileRpc, async (input, context: PluginHandlerContext) => {
    const store = await getStore();
    const state = store.snapshot();
    const limitReached = usageLimitedChats.has(input.agentId);
    const pin = state.agentPins[input.agentId] as AgentPin | undefined;
    if (pin !== undefined) {
      requirePinnedProfile(state, pin);
      return {
        agentId: input.agentId,
        managed: true,
        pinned: true,
        resolved: previewOf(state, pin),
        limitReached,
      };
    }
    const refreshed = await context.paseo.agents.ref(input.agentId).refresh();
    if (refreshed === null) throw storeError("not_found", `No agent with id ${input.agentId}.`);
    const agent = refreshed.agent;
    if (!isManagedProvider(agent.provider)) {
      return { agentId: input.agentId, managed: false, pinned: false, resolved: null, limitReached };
    }
    const resolution = await planAgent(context.paseo, state, {
      reason: null,
      pin: null,
      workspaceId: agent.workspaceId ?? null,
      cwd: agent.cwd,
      parentAgentId: agent.labels[PARENT_AGENT_LABEL] ?? null,
      requestedProfileId: requestedProfileIdOf(agent.metadata ?? {}),
    });
    return { agentId: input.agentId, managed: true, pinned: false, resolved: previewOf(state, resolution), limitReached };
  });

  server.handle(continueInNewChatRpc, async (input, context: PluginHandlerContext) => {
    const store = await getStore();
    const state = store.snapshot();
    const profile = requireProfile(state, input.profileId);
    const paths = await pathsFor(profile);
    const agentRef = context.paseo.agents.ref(input.agentId);
    const refreshed = await agentRef.refresh();
    if (refreshed === null) throw storeError("not_found", `No agent with id ${input.agentId}.`);
    const source = refreshed.agent;
    if (!isManagedProvider(source.provider)) {
      throw storeError("invalid", "Account Profiles supports only Claude Code, Codex, and Antigravity chats.");
    }
    if (!isString(source.workspaceId)) {
      throw storeError("invalid", "This chat has no workspace to start a new chat in.");
    }
    await requireSignedIn(profile, paths, source.provider);

    let prompt: string | undefined;
    if (input.carryContext === true) {
      try {
        const transcript = await readTranscript(agentRef.timeline);
        if (transcript !== null) {
          const sourcePin = state.agentPins[input.agentId] as AgentPin | undefined;
          const sourceProfile = sourcePin !== undefined ? findProfile(state, sourcePin.profileId) : null;
          prompt = wrapHandoffPrompt(sourceProfile?.name ?? "previous", transcript);
        }
      } catch (error) {
        deps.log(`Could not read conversation history for ${input.agentId}: ${errorMessage(error)}`);
      }
    }

    const created = await context.paseo.workspaces.ref(source.workspaceId).agents.create({
      config: {
        provider: source.model ? `${source.provider}/${source.model}` : source.provider,
        modeId: source.currentModeId ?? undefined,
        thinkingOptionId: source.thinkingOptionId ?? undefined,
        options: source.options ?? undefined,
      },
      metadata: { [REQUESTED_PROFILE_METADATA_KEY]: input.profileId },
      ...(prompt === undefined ? {} : { prompt }),
    });
    return { newAgentId: created.id, workspaceId: source.workspaceId, carriedContext: prompt !== undefined };
  });

  server.handle(switchProfileRpc, async (input, context: PluginHandlerContext) => {
    const { mode } = await performSwitchInPlace(input, context.paseo);
    return { agentId: input.agentId, profileId: input.profileId, mode };
  });

  server.handle(cancelQueuedSwitchRpc, async (input) => {
    // Serialized with any switch in flight for this chat: a cancel during an apply lands right after it.
    const canceled = await serialize(`switch:${input.agentId}`, async () => dropQueuedSwitch(input.agentId));
    if (canceled) publishState();
    return { agentId: input.agentId, canceled };
  });

  server.handle(dismissSwitchFailureRpc, async (input) => {
    const dismissed = await serialize(`switch:${input.agentId}`, async () => failedSwitches.delete(input.agentId));
    if (dismissed) publishState();
    return { agentId: input.agentId, dismissed };
  });

  server.handle(getLoginCommandRpc, async (input) => {
    // The command can be pasted on any computer, so it always uses the flow that works everywhere.
    const { argv, commandPreview } = await loginFor(input.profileId, input.providerId, true);
    return { argv, commandPreview };
  });

  server.handle(openLoginTerminalRpc, async (input, context: PluginHandlerContext) => {
    const { profile, argv } = await loginFor(input.profileId, input.providerId, !(await isCallerOnThisComputer(context)));
    const terminal = await context.paseo.workspaces.ref(input.workspaceId).terminals.create({
      name: `Sign in: ${profile.name} · ${PROVIDER_DISPLAY_NAMES[input.providerId]}`,
      command: argv[0],
      args: argv.slice(1),
      size: { rows: 30, cols: 100 },
    });
    return { terminalId: terminal.id };
  });
  server.handle(getMcpLoginCommandRpc, async (input) => {
    const { argv, commandPreview } = await mcpLoginFor(input.profileId, input.providerId, input.serverName);
    return { argv, commandPreview };
  });
  server.handle(openMcpLoginTerminalRpc, async (input, context: PluginHandlerContext) => {
    const { profile, argv } = await mcpLoginFor(input.profileId, input.providerId, input.serverName);
    const terminal = await context.paseo.workspaces.ref(input.workspaceId).terminals.create({
      name: `MCP sign in: ${profile.name} · ${PROVIDER_DISPLAY_NAMES[input.providerId]} · ${input.serverName}`,
      command: argv[0], args: argv.slice(1), size: { rows: 30, cols: 100 },
    });
    return { terminalId: terminal.id };
  });

  registerUsageSources(server, {
    listIsolatedProfiles,
    preparedIsolatedPaths,
    readClaudeCredentials: (paths) =>
      readClaudeCredentials(paths, {
        platform: deps.platform,
        env: probeDeps().env,
        runCommand: deps.runCommand,
        now: deps.now,
      }),
    readClaudeEmail,
    readCodexAuth: (codexDir) => readCodexAuth(codexDir, deps.now()),
    probeAntigravityAuth: antigravityUsageAuth,
    probeAntigravityUsage: (paths) => probeAntigravityUsage(paths, probeDeps()),
    fetch: deps.fetch,
    now: deps.now,
  });

  if (deps.prepareIntervalMs > 0) {
    const timer = setInterval(kickPrepare, deps.prepareIntervalMs);
    timer.unref();
    kickPrepare();
    unhooks.push(() => clearInterval(timer));
  }

  return () => {
    disposed = true;
    unsubscribeStore?.();
    stateWatchers.clear();
    for (const timer of queuedSwitchTimers.values()) clearTimeout(timer);
    queuedSwitchTimers.clear();
    for (const unhook of unhooks) unhook();
  };
}

