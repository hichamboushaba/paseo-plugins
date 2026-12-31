import { execFile, type ExecFileException } from "node:child_process";
import { constants as fsConstants, promises as fs } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";
import { hashAccountKey, unavailable, type UsageReport } from "@getpaseo/plugin/server/usage";
import type { DuplicateAccountWarning, ProviderAuthStatus, ProviderStatusMap, ResolvedProfilePaths } from "../shared/types.js";
import { MANAGED_PROVIDERS, type ManagedProviderId } from "../shared/providers.js";
import {
  codexPlanLabel,
  isRecord,
  parseAntigravityUsageJson,
  parseClaudeCredentials,
  parseCodexAuthMetadata,
  type ClaudeOAuthCredentials,
  type CodexAuthMetadata,
} from "./usage-parsers.js";

interface CommandOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
}

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type RunCommand = (file: string, args: readonly string[], options: CommandOptions) => Promise<CommandResult>;

export interface ProbeDeps {
  readonly env: NodeJS.ProcessEnv;
  readonly homeDir: string;
  readonly runCommand: RunCommand;
}

const DEFAULT_MAX_BUFFER = 1024 * 1024;
const AUTH_TIMEOUT_MS = 6_000;
const CLAUDE_KEYCHAIN_TIMEOUT_MS = 2_000;
const CLAUDE_KEYCHAIN_SERVICE_PREFIX = "Claude Code-credentials";
const CLAUDE_KEYCHAIN_ACCOUNT_PATTERN = /^[a-zA-Z0-9._-]+$/;
const CLAUDE_KEYCHAIN_FALLBACK_ACCOUNT = "claude-code-user";
/** The exit code of `security` for errSecItemNotFound. */
const KEYCHAIN_ITEM_NOT_FOUND = 44;
const MAX_KEYCHAIN_DELETES = 5;
const ANTIGRAVITY_USAGE_TIMEOUT_MS = 20_000;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u;
const ANTIGRAVITY_SIGNED_OUT_PATTERN = /not signed in|sign in/iu;
const ANTIGRAVITY_USAGE_SIGNED_OUT_PATTERN = /please sign in/iu;
const ZEROSUB_PLUGIN_ID = "zerosub";

export const runCommand: RunCommand = (file, args, options) =>
  new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        env: options.env,
        timeout: options.timeoutMs,
        maxBuffer: DEFAULT_MAX_BUFFER,
        encoding: "utf8",
        windowsHide: true,
      },
      (error: ExecFileException | null, stdout: string, stderr: string) => {
        if (error === null) return resolve({ exitCode: 0, stdout, stderr });
        // A non-numeric code means the process never exited: spawn failure, timeout, or abort.
        if (typeof error.code !== "number") return reject(error);
        return resolve({ exitCode: error.code, stdout, stderr });
      },
    );
  });

export async function resolveExecutableOnPath(command: string, pathEnv: string): Promise<string | null> {
  for (const dir of pathEnv.split(path.delimiter)) {
    if (dir === "") continue;
    const candidate = path.join(dir, command);
    try {
      await fs.access(candidate, fsConstants.X_OK);
      if ((await fs.stat(candidate)).isFile()) return candidate;
    } catch {
      // Not an executable in this PATH entry; keep looking.
    }
  }
  return null;
}

function pathEnvOf(env: NodeJS.ProcessEnv): string {
  return env.PATH ?? "";
}

function parseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function claudePlanLabel(raw: string | null): string | null {
  const planId = (raw ?? "").replace(/^claude\s+/iu, "").trim().toLowerCase();
  return planId === "" ? null : capitalize(planId);
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function authStatus(
  status: ProviderAuthStatus["status"],
  configDir: string,
  fields: Partial<Pick<ProviderAuthStatus, "email" | "accountId" | "planLabel" | "authMethod" | "message">> = {},
): ProviderAuthStatus {
  return {
    status,
    email: null,
    accountId: null,
    planLabel: null,
    authMethod: null,
    message: null,
    ...fields,
    configDir,
    checkedAt: Date.now(),
  };
}

export function providerStatusUnavailable(message: string): ProviderStatusMap {
  const status = authStatus("error", "", { message });
  return { claude: status, codex: status, antigravity: status };
}

// Claude: isolated when the folder is not ~/.claude. Host default inherits the host environment.

function isolatedClaudeDir(paths: ResolvedProfilePaths, homeDir: string): boolean {
  // Resolved paths are NFC, so the home folder is compared in NFC too (macOS can report NFD).
  return paths.claudeDir !== path.join(homeDir, ".claude").normalize("NFC");
}

/** The environment for a Claude probe. A secure-storage override is always dropped, as a launch drops it. */
function claudeEnv(paths: ResolvedProfilePaths, deps: ProbeDeps): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...deps.env };
  delete env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  if (isolatedClaudeDir(paths, deps.homeDir)) env.CLAUDE_CONFIG_DIR = paths.claudeDir;
  return env;
}

interface ClaudeAccountFields {
  readonly accountUuid: string | null;
  readonly emailAddress: string | null;
  readonly subscriptionType: string | null;
  readonly organizationType: string | null;
}

const NO_CLAUDE_ACCOUNT: ClaudeAccountFields = {
  accountUuid: null,
  emailAddress: null,
  subscriptionType: null,
  organizationType: null,
};

// Reads only non-secret account fields from a .claude.json file; a missing file is normal.
async function readClaudeAccountFile(file: string): Promise<ClaudeAccountFields> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch {
    return NO_CLAUDE_ACCOUNT;
  }
  const oauth = parseJsonRecord(raw)?.oauthAccount;
  if (!isRecord(oauth)) return NO_CLAUDE_ACCOUNT;
  return {
    accountUuid: stringOrNull(oauth.accountUuid),
    emailAddress: stringOrNull(oauth.emailAddress),
    subscriptionType: stringOrNull(oauth.subscriptionType),
    organizationType: stringOrNull(oauth.organizationType),
  };
}

/** Reads only the non-secret email from an isolated profile's `.claude.json`. */
export async function readClaudeEmail(claudeDir: string): Promise<string | null> {
  return (await readClaudeAccountFile(path.join(claudeDir, ".claude.json"))).emailAddress;
}

function claudeKeychainAccount(env: NodeJS.ProcessEnv = process.env): string {
  const user = env.USER || userInfo().username;
  return CLAUDE_KEYCHAIN_ACCOUNT_PATTERN.test(user) ? user : CLAUDE_KEYCHAIN_FALLBACK_ACCOUNT;
}

/** Matches Claude Code's macOS Keychain naming for an isolated `CLAUDE_CONFIG_DIR` (first 8 hex chars of NFC SHA-256). */
export function claudeKeychainService(claudeDir: string): string {
  return `${CLAUDE_KEYCHAIN_SERVICE_PREFIX}-${hashAccountKey(claudeDir.normalize("NFC")).slice(0, 8)}`;
}

async function readClaudeKeychainCredentials(
  service: string,
  account: string,
  deps: { readonly env: NodeJS.ProcessEnv; readonly runCommand: RunCommand; readonly nowMs: number },
): Promise<ClaudeOAuthCredentials | null> {
  const lookups = [
    ["find-generic-password", "-a", account, "-w", "-s", service],
    ["find-generic-password", "-w", "-s", service],
  ];
  for (const args of lookups) {
    let result: CommandResult;
    try {
      result = await deps.runCommand("security", args, {
        env: deps.env,
        timeoutMs: CLAUDE_KEYCHAIN_TIMEOUT_MS,
      });
    } catch {
      continue;
    }
    const raw = result.exitCode === 0 ? result.stdout.trim() : "";
    if (raw === "") continue;
    const parsed = parseClaudeCredentials(raw, deps.nowMs);
    if (parsed !== null) return parsed;
  }
  return null;
}

/** Removes an isolated Claude profile's sign-in from the macOS Keychain. Throws when an entry may still be there. */
export async function deleteClaudeKeychainCredentials(
  claudeDir: string,
  deps: { readonly env: NodeJS.ProcessEnv; readonly runCommand: RunCommand },
): Promise<void> {
  // The service name is a hash of this profile's folder, so every match belongs to it. Each run deletes one entry.
  for (let attempt = 0; attempt < MAX_KEYCHAIN_DELETES; attempt += 1) {
    const result = await deps
      .runCommand("security", ["delete-generic-password", "-s", claudeKeychainService(claudeDir)], {
        env: deps.env,
        timeoutMs: CLAUDE_KEYCHAIN_TIMEOUT_MS,
      })
      .catch(() => null);
    if (result?.exitCode === KEYCHAIN_ITEM_NOT_FOUND) return;
    if (result?.exitCode !== 0) break;
  }
  throw new Error("Could not remove this profile's Claude Code sign-in from the macOS Keychain. Nothing was reset. Try again.");
}

/** Reads an isolated Claude profile's OAuth credentials from macOS Keychain first, then `.credentials.json`. */
export async function readClaudeCredentials(
  paths: ResolvedProfilePaths,
  deps: {
    readonly platform: NodeJS.Platform;
    readonly env: NodeJS.ProcessEnv;
    readonly runCommand: RunCommand;
    readonly now: () => number;
  },
): Promise<ClaudeOAuthCredentials | null> {
  const nowMs = deps.now();
  if (deps.platform === "darwin") {
    const keychain = await readClaudeKeychainCredentials(
      claudeKeychainService(paths.claudeDir),
      claudeKeychainAccount(deps.env),
      { env: deps.env, runCommand: deps.runCommand, nowMs },
    );
    if (keychain !== null) return keychain;
  }
  try {
    return parseClaudeCredentials(await fs.readFile(path.join(paths.claudeDir, ".credentials.json"), "utf8"), nowMs);
  } catch {
    return null;
  }
}

function loginExpiresAtMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
  }
  return null;
}

export async function probeClaudeAuthStatus(paths: ResolvedProfilePaths, deps: ProbeDeps): Promise<ProviderAuthStatus> {
  const claudePath = await resolveExecutableOnPath("claude", pathEnvOf(deps.env));
  if (claudePath === null) return authStatus("not_installed", paths.claudeDir);

  const env = claudeEnv(paths, deps);
  let result: CommandResult;
  try {
    result = await deps.runCommand(claudePath, ["auth", "status", "--json"], {
      env,
      timeoutMs: AUTH_TIMEOUT_MS,
    });
  } catch {
    return authStatus("error", paths.claudeDir, { message: "Claude sign-in status could not be checked." });
  }

  // `claude auth status --json` exits 1 when signed out but still prints its JSON, so the exit code is ignored.
  const status = parseJsonRecord(result.stdout);
  if (status === null) {
    return authStatus("error", paths.claudeDir, { message: "Claude sign-in status could not be read." });
  }
  if (status.loggedIn === false) return authStatus("unauthenticated", paths.claudeDir);
  if (status.loggedIn !== true) {
    return authStatus("error", paths.claudeDir, { message: "Claude sign-in status could not be read." });
  }

  // Claude keeps this file in CLAUDE_CONFIG_DIR when that is set, and in the home folder otherwise.
  const account = await readClaudeAccountFile(path.join(env.CLAUDE_CONFIG_DIR || deps.homeDir, ".claude.json"));
  const fields = {
    email: stringOrNull(status.email) ?? account.emailAddress,
    accountId: account.accountUuid,
    planLabel: claudePlanLabel(stringOrNull(status.subscriptionType) ?? account.subscriptionType ?? account.organizationType),
    authMethod: stringOrNull(status.authMethod),
  };
  const expiresAt = loginExpiresAtMs(status.loginExpiresAt);
  if (expiresAt !== null && expiresAt <= Date.now()) return authStatus("expired", paths.claudeDir, fields);
  return authStatus("authenticated", paths.claudeDir, fields);
}

// Codex: auth.json is read in memory only. Tokens never leave this module.

export async function readCodexAuth(codexDir: string, nowMs: number = Date.now()): Promise<CodexAuthMetadata | null> {
  try {
    return parseCodexAuthMetadata(await fs.readFile(path.join(codexDir, "auth.json"), "utf8"), nowMs);
  } catch (error) {
    return isMissing(error) ? { kind: "unauthenticated" as const } : null;
  }
}

export async function probeCodexAuthStatus(paths: ResolvedProfilePaths, deps: ProbeDeps): Promise<ProviderAuthStatus> {
  if ((await resolveExecutableOnPath("codex", pathEnvOf(deps.env))) === null) {
    return authStatus("not_installed", paths.codexDir);
  }
  const auth = await readCodexAuth(paths.codexDir);
  if (auth === null) return authStatus("error", paths.codexDir, { message: "Codex sign-in file could not be read." });
  if (auth.kind === "unauthenticated") return authStatus("unauthenticated", paths.codexDir);
  if (auth.kind === "api_key") {
    return authStatus("authenticated", paths.codexDir, { authMethod: "api_key", planLabel: "API key" });
  }
  return authStatus(auth.expired ? "expired" : "authenticated", paths.codexDir, {
    email: auth.email,
    accountId: auth.accountId,
    planLabel: codexPlanLabel(auth.planType),
    authMethod: "chatgpt",
  });
}

// Antigravity: isolated when the agy home is not the real home. Host default inherits the host environment.

function isolatedAgyHome(paths: ResolvedProfilePaths, homeDir: string): boolean {
  return paths.agyHomeDir !== homeDir.normalize("NFC");
}

function antigravityEnv(paths: ResolvedProfilePaths, deps: ProbeDeps): NodeJS.ProcessEnv {
  return isolatedAgyHome(paths, deps.homeDir)
    ? { ...deps.env, HOME: paths.agyHomeDir, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" }
    : { ...deps.env };
}

export async function probeAntigravityAuthStatus(
  paths: ResolvedProfilePaths,
  deps: ProbeDeps,
): Promise<ProviderAuthStatus> {
  const agyPath = await resolveExecutableOnPath("agy", pathEnvOf(deps.env));
  if (agyPath === null) return authStatus("not_installed", paths.agyDataDir);

  let result: CommandResult;
  try {
    result = await deps.runCommand(agyPath, ["login", "--status"], {
      env: antigravityEnv(paths, deps),
      timeoutMs: AUTH_TIMEOUT_MS,
    });
  } catch {
    return authStatus("error", paths.agyDataDir, { message: "Antigravity sign-in status could not be checked." });
  }
  // A signed-out message can arrive with exit code 0, so it is checked before success.
  if (ANTIGRAVITY_SIGNED_OUT_PATTERN.test(`${result.stdout}\n${result.stderr}`)) {
    return authStatus("unauthenticated", paths.agyDataDir);
  }
  if (result.exitCode === 0) {
    return authStatus("authenticated", paths.agyDataDir, { email: EMAIL_PATTERN.exec(result.stdout)?.[0] ?? null });
  }
  return authStatus("error", paths.agyDataDir, { message: "Antigravity sign-in status check failed." });
}

export async function probeAntigravityUsage(paths: ResolvedProfilePaths, deps: ProbeDeps): Promise<UsageReport> {
  const agyPath = await resolveExecutableOnPath("agy", pathEnvOf(deps.env));
  if (agyPath === null) return unavailable({ kind: "no_quota", detail: "Antigravity is not installed on this computer." });

  let result: CommandResult;
  try {
    result = await deps.runCommand(agyPath, ["usage", "--json"], {
      env: antigravityEnv(paths, deps),
      timeoutMs: ANTIGRAVITY_USAGE_TIMEOUT_MS,
    });
  } catch {
    return { status: "error", error: "Antigravity usage could not be read." };
  }
  if (result.exitCode !== 0) {
    return ANTIGRAVITY_USAGE_SIGNED_OUT_PATTERN.test(`${result.stdout}\n${result.stderr}`)
      ? unavailable({ kind: "no_quota", detail: "Sign in to Antigravity to see usage." })
      : { status: "error", error: "Antigravity usage command failed." };
  }
  return parseAntigravityUsageJson(result.stdout);
}

/** Groups profiles whose sign-in shares an account ID or email. Emails compare case-insensitively. */
export function duplicateWarnings(
  byProfile: Record<string, ProviderStatusMap>,
): DuplicateAccountWarning[] {
  const groups = new Map<string, { providerId: ManagedProviderId; accountLabel: string; profileIds: string[] }>();
  const add = (providerId: ManagedProviderId, kind: string, value: string, profileId: string): void => {
    const key = `${providerId}|${kind}|${value}`;
    const group = groups.get(key) ?? { providerId, accountLabel: value, profileIds: [] };
    group.profileIds.push(profileId);
    groups.set(key, group);
  };
  for (const [profileId, providers] of Object.entries(byProfile)) {
    for (const providerId of MANAGED_PROVIDERS) {
      const status = providers[providerId];
      if (status.accountId) add(providerId, "account", status.accountId, profileId);
      if (status.email) add(providerId, "email", status.email.toLowerCase(), profileId);
    }
  }
  return [...groups.values()].filter((group) => group.profileIds.length > 1);
}

/**
 * True when the Paseo daemon config enables the zerosub plugin, which can change which account a
 * provider uses. Reads only the enable flags; the file can hold secrets, so its contents never leave this function.
 */
export async function detectZeroSubActive(paseoHome: string): Promise<boolean> {
  let raw: string;
  try {
    raw = await fs.readFile(path.join(paseoHome, "config.json"), "utf8");
  } catch {
    // A missing or unreadable config means no zerosub conflict can be confirmed.
    return false;
  }
  const config = parseJsonRecord(raw);
  if (config === null || config.pluginsEnabled !== true) return false;
  const plugins = isRecord(config.plugins) ? config.plugins : null;
  const zerosub = plugins?.[ZEROSUB_PLUGIN_ID];
  return isRecord(zerosub) && zerosub.enabled !== false;
}

