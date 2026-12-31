import { randomUUID } from "node:crypto";
import { promises as fs, realpathSync, type Stats } from "node:fs";
import path from "node:path";
import type { ManagedProviderId } from "../shared/providers.js";
import type { ResolvedProfilePaths } from "../shared/types.js";
import { buildAgyShimScript, buildAgyWrapScript } from "./agy-shim.js";
import {
  claudeMcpCredentialReasons,
  normalizeClaudeConfigDir,
  normalizePathWithAncestorRealpath,
  sanitizeAntigravitySettings,
  sanitizeClaudeSettings,
  sanitizeCodexConfig,
  reconcileCodexConfig,
} from "./sanitize-config.js";

export interface ProfilePathInput {
  readonly profileId: string;
  readonly usesHostDefaults: boolean;
  readonly claudeDirOverride: string | null;
  readonly codexDirOverride: string | null;
  readonly agyDirOverride: string | null;
}

/** Where the existing CLI logins live when the daemon's own environment moves them away from `~/.claude` or `~/.codex`. */
export interface HostDirs {
  readonly claudeDir: string | null;
  readonly codexDir: string | null;
}

const DEFAULT_HOST_DIRS: HostDirs = { claudeDir: null, codexDir: null };

/** Launches on the existing CLI logins inherit these variables and cannot unset them, so every other step follows them too. */
export function hostDirsFromEnv(env: NodeJS.ProcessEnv): HostDirs {
  const dirOf = (value: string | undefined) => (value === undefined || value === "" ? null : path.resolve(value));
  return { claudeDir: dirOf(env.CLAUDE_CONFIG_DIR), codexDir: dirOf(env.CODEX_HOME) };
}

interface ProfileLayout {
  readonly paths: ResolvedProfilePaths;
  readonly normalizedOverrides: {
    readonly claudeDirOverride: string | null;
    readonly codexDirOverride: string | null;
    readonly agyDirOverride: string | null;
  };
}

interface PreparedProfile extends ProfileLayout {
  readonly shimPath: string;
  readonly wrapPath: string;
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function lstatOrNull(target: string): Promise<Stats | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function statOrNull(target: string): Promise<Stats | null> {
  try {
    return await fs.stat(target);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function readOptional(target: string): Promise<string | null> {
  try {
    return await fs.readFile(target, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

function nfc(value: string): string {
  return value.normalize("NFC");
}

/** Removes the shim folder from a colon-separated PATH, so `agy` resolves to the real CLI. */
export function withoutShimDir(pathEnv: string, shimBinDir: string): string {
  return pathEnv
    .split(path.delimiter)
    .filter((dir) => dir !== "" && dir !== shimBinDir)
    .join(path.delimiter);
}

export function shellQuote(value: string): string {
  return /^[A-Za-z0-9_./:=@%+-]+$/u.test(value) ? value : `'${value.replace(/'/gu, `'\\''`)}'`;
}

/** A provider runs in its own folders when the profile is isolated or overrides that provider's folder. */
export function needsIsolation(profile: ProfilePathInput, providerId: ManagedProviderId): boolean {
  return !profile.usesHostDefaults || providerOverride(profile, providerId) !== null;
}

function providerOverride(profile: ProfilePathInput, providerId: ManagedProviderId): string | null {
  switch (providerId) {
    case "claude":
      return profile.claudeDirOverride;
    case "codex":
      return profile.codexDirOverride;
    case "antigravity":
      return profile.agyDirOverride;
  }
}

/** Expands and resolves an override path, returning null for blank values or paths pointing at the host's own folder. */
function normalizeNonHostOverride(
  raw: string | null,
  hostDir: string,
  homeDir: string,
  platform: NodeJS.Platform,
): string | null {
  if (raw === null || raw.trim() === "") return null;
  const resolved = nfc(normalizePathWithAncestorRealpath(raw, homeDir, (target) => realpathSync(target)));
  const resolvedHost = nfc(normalizePathWithAncestorRealpath(hostDir, homeDir, (target) => realpathSync(target)));
  const same = platform === "darwin" ? resolved.toLowerCase() === resolvedHost.toLowerCase() : resolved === resolvedHost;
  return same ? null : resolved;
}

export function resolveLayout(
  input: ProfilePathInput,
  homeDir: string,
  dataDir: string,
  platform: NodeJS.Platform,
  hostDirs: HostDirs = DEFAULT_HOST_DIRS,
): ProfileLayout {
  const claudeOverride =
    input.claudeDirOverride === null || input.claudeDirOverride.trim() === ""
      ? null
      : normalizeClaudeConfigDir(input.claudeDirOverride, homeDir, (target) => realpathSync(target), platform === "darwin");
  const codexDirOverride = normalizeNonHostOverride(input.codexDirOverride, path.join(homeDir, ".codex"), homeDir, platform);
  const agyDirOverride = normalizeNonHostOverride(
    input.agyDirOverride,
    path.join(homeDir, ".gemini", "antigravity-cli"),
    homeDir,
    platform,
  );

  const base = path.join(dataDir, "profiles", input.profileId);
  const claudeDir = claudeOverride ?? (input.usesHostDefaults ? (hostDirs.claudeDir ?? path.join(homeDir, ".claude")) : path.join(base, "claude"));
  const codexDir = codexDirOverride ?? (input.usesHostDefaults ? (hostDirs.codexDir ?? path.join(homeDir, ".codex")) : path.join(base, "codex"));

  const sharesHostAntigravity = input.usesHostDefaults && agyDirOverride === null;
  const agyHomeDir = sharesHostAntigravity ? homeDir : path.join(base, "antigravity-home");
  const agyGeminiDir = path.join(agyHomeDir, ".gemini");
  const agyDataDir = sharesHostAntigravity
    ? path.join(agyGeminiDir, "antigravity-cli")
    : (agyDirOverride ?? path.join(agyGeminiDir, "antigravity-cli"));

  return {
    paths: {
      claudeDir: nfc(claudeDir),
      codexDir: nfc(codexDir),
      agyHomeDir: nfc(agyHomeDir),
      agyGeminiDir: nfc(agyGeminiDir),
      agyDataDir: nfc(agyDataDir),
    },
    normalizedOverrides: { claudeDirOverride: claudeOverride, codexDirOverride, agyDirOverride },
  };
}

/** Symlinks a host file or folder into an isolated folder, skipping anything already present. */
async function linkIfMissing(source: string, link: string): Promise<void> {
  if ((await statOrNull(source)) === null) return;
  if ((await lstatOrNull(link)) !== null) return;
  await fs.symlink(source, link);
}

/** Writes a transformed copy of a host file once. Later runs never overwrite it. */
async function seedOnce(source: string, dest: string, transform: (raw: string) => string): Promise<void> {
  if ((await lstatOrNull(dest)) !== null) return;
  const raw = await readOptional(source);
  if (raw === null) return;
  await fs.writeFile(dest, transform(raw), { mode: 0o600 });
}

async function pointSymlink(target: string, link: string): Promise<void> {
  const existing = await lstatOrNull(link);
  if (existing === null) {
    await fs.symlink(target, link);
    return;
  }
  if (!existing.isSymbolicLink()) {
    throw new Error(
      `"${link}" already exists. Move it elsewhere, then retry setup.`,
    );
  }
  if ((await fs.readlink(link)) === target) return;
  await fs.unlink(link);
  await fs.symlink(target, link);
}

/** Writes a script beside its target and renames it into place, so a running `agy` never reads a half-written file. */
async function writeScript(scriptPath: string, script: string): Promise<void> {
  if ((await readOptional(scriptPath)) !== script) {
    const staging = `${scriptPath}.${randomUUID()}.tmp`;
    await fs.writeFile(staging, script, { mode: 0o755 });
    try {
      await fs.rename(staging, scriptPath);
    } catch (error) {
      await fs.rm(staging, { force: true });
      throw error;
    }
  }
  await fs.chmod(scriptPath, 0o755);
}

export function shimBinDirOf(dataDir: string): string {
  return path.join(dataDir, "bin");
}

/** Writes the `agy` PATH shim and the `agy-wrap` launch wrap into the plugin's bin folder. */
async function ensureAgyScripts(dataDir: string): Promise<{ shimPath: string; wrapPath: string }> {
  const shimBinDir = shimBinDirOf(dataDir);
  await fs.mkdir(shimBinDir, { recursive: true, mode: 0o755 });
  const shimPath = path.join(shimBinDir, "agy");
  const wrapPath = path.join(shimBinDir, "agy-wrap");
  await writeScript(shimPath, buildAgyShimScript());
  await writeScript(wrapPath, buildAgyWrapScript());
  return { shimPath, wrapPath };
}

async function prepareIsolatedClaude(claudeDir: string, homeDir: string): Promise<void> {
  const hostDir = path.join(homeDir, ".claude");
  await fs.mkdir(claudeDir, { recursive: true, mode: 0o700 });
  await linkIfMissing(path.join(hostDir, "CLAUDE.md"), path.join(claudeDir, "CLAUDE.md"));
  await linkIfMissing(path.join(hostDir, "skills"), path.join(claudeDir, "skills"));
  await seedOnce(path.join(hostDir, "settings.json"), path.join(claudeDir, "settings.json"), sanitizeClaudeSettings);
}

async function prepareIsolatedCodex(codexDir: string, homeDir: string): Promise<void> {
  const hostDir = path.join(homeDir, ".codex");
  await fs.mkdir(codexDir, { recursive: true, mode: 0o700 });
  await linkIfMissing(path.join(hostDir, "AGENTS.md"), path.join(codexDir, "AGENTS.md"));
  await linkIfMissing(path.join(hostDir, "skills"), path.join(codexDir, "skills"));
  const configPath = path.join(codexDir, "config.toml");
  if ((await lstatOrNull(configPath)) === null) {
    const raw = (await readOptional(path.join(hostDir, "config.toml"))) ?? "";
    await fs.writeFile(configPath, sanitizeCodexConfig(raw), { mode: 0o600 });
  }
}

async function acquireDirectoryLock(filePath: string): Promise<(() => Promise<void>) | null> {
  const lock = `${filePath}.lock`;
  try { await fs.mkdir(lock); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    try { if (Date.now() - (await fs.stat(lock)).mtimeMs > 30_000) { await fs.rm(lock, { recursive: true, force: true }); await fs.mkdir(lock); } else return null; }
    catch { return null; }
  }
  return async () => { await fs.rm(lock, { recursive: true, force: true }); };
}

async function writeAtomic(filePath: string, content: string): Promise<void> {
  const staging = `${filePath}.${randomUUID()}.tmp`;
  try { await fs.writeFile(staging, content, { mode: 0o600 }); await fs.rename(staging, filePath); }
  catch (error) { await fs.rm(staging, { force: true }); throw error; }
}

async function mirrorClaudeMcp(
  profileDir: string,
  hostDir: string,
  previous: readonly string[],
  share: boolean,
  allowedServers: readonly string[],
): Promise<string[] | null> {
  let host: Record<string, unknown> = {};
  if (share) {
    let hostRaw: string | null;
    try { hostRaw = await readOptional(path.join(hostDir, ".claude.json")); } catch { return null; }
    if (hostRaw !== null) {
      try {
        const parsed: unknown = JSON.parse(hostRaw);
        if (!isPlainObject(parsed)) return null;
        if (isPlainObject(parsed.mcpServers)) {
          // Servers carrying a key are withheld unless this profile is explicitly allowed to share them.
          host = Object.fromEntries(
            Object.entries(parsed.mcpServers).filter(
              ([name, definition]) => allowedServers.includes(name) || claudeMcpCredentialReasons(definition).length === 0,
            ),
          );
        }
      } catch { return null; }
    }
  }
  const target = path.join(profileDir, ".claude.json");
  if (Object.keys(host).length === 0 && (await lstatOrNull(target)) === null && previous.length === 0) return [];
  await fs.mkdir(profileDir, { recursive: true, mode: 0o700 });
  const release = await acquireDirectoryLock(target);
  if (release === null) return null;
  try {
    const raw = await readOptional(target);
    let current: Record<string, unknown> = {};
    if (raw !== null) { try { const parsed: unknown = JSON.parse(raw); if (!isPlainObject(parsed)) return null; current = parsed; } catch { return null; } }
    const oldServers = isPlainObject(current.mcpServers) ? current.mcpServers : {};
    const next = Object.fromEntries(Object.entries(oldServers).filter(([name]) => !previous.includes(name)));
    Object.assign(next, host);
    const updated = { ...current, mcpServers: next };
    const output = `${JSON.stringify(updated, null, 2)}\n`;
    if (raw !== output) await writeAtomic(target, output);
    return Object.keys(host);
  } finally { await release(); }
}

function isPlainObject(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

async function prepareIsolatedAntigravity(
  paths: ResolvedProfilePaths,
  homeDir: string,
  overrideDir: string | null,
): Promise<void> {
  await fs.mkdir(paths.agyGeminiDir, { recursive: true, mode: 0o700 });
  await linkIfMissing(path.join(homeDir, ".gemini", "config"), path.join(paths.agyGeminiDir, "config"));
  const cliLink = path.join(paths.agyGeminiDir, "antigravity-cli");
  if (overrideDir === null) {
    if ((await lstatOrNull(cliLink))?.isSymbolicLink()) await fs.unlink(cliLink);
    await fs.mkdir(cliLink, { recursive: true, mode: 0o700 });
  } else {
    await fs.mkdir(overrideDir, { recursive: true, mode: 0o700 });
    await pointSymlink(overrideDir, cliLink);
  }
  await seedOnce(
    path.join(homeDir, ".gemini", "antigravity-cli", "settings.json"),
    path.join(paths.agyDataDir, "settings.json"),
    sanitizeAntigravitySettings,
  );
}

/** Creates or refreshes a profile's folders. Throws when a folder cannot be prepared. */
export async function ensureProfilePrepared(
  input: ProfilePathInput,
  deps: { homeDir: string; dataDir: string; platform: NodeJS.Platform; hostDirs?: HostDirs },
  options: {
    shareMcpServers?: boolean;
    shareCodexMcpSignIns?: boolean;
    previousMirrored?: { claude?: readonly string[]; codex?: readonly string[] };
    allowedMcpServers?: { claude?: readonly string[]; codex?: readonly string[] };
  } = {},
): Promise<PreparedProfile & { mirroredClaudeKeys: string[]; mirroredCodexKeys: string[] }> {
  const { paths, normalizedOverrides } = resolveLayout(input, deps.homeDir, deps.dataDir, deps.platform, deps.hostDirs);
  const { shimPath, wrapPath } = await ensureAgyScripts(deps.dataDir);
  // Decided by the same rule the launch uses, on the normalized overrides, so a path that differs only in Unicode form is not mistaken for an isolated one.
  const effective: ProfilePathInput = { ...input, ...normalizedOverrides };
  let mirroredClaudeKeys = [...(options.previousMirrored?.claude ?? [])];
  let mirroredCodexKeys = [...(options.previousMirrored?.codex ?? [])];
  if (needsIsolation(effective, "claude")) {
    await prepareIsolatedClaude(paths.claudeDir, deps.homeDir);
    // Always reconciled, even with sharing off, so previously copied servers are removed instead of left behind.
    mirroredClaudeKeys =
      (await mirrorClaudeMcp(
        paths.claudeDir,
        deps.homeDir,
        options.previousMirrored?.claude ?? [],
        options.shareMcpServers ?? true,
        options.allowedMcpServers?.claude ?? [],
      )) ??
      mirroredClaudeKeys;
  }
  if (needsIsolation(effective, "codex")) {
    await prepareIsolatedCodex(paths.codexDir, deps.homeDir);
    const configPath = path.join(paths.codexDir, "config.toml");
    const raw = (await readOptional(configPath)) ?? "";
    const host = (await readOptional(path.join(deps.homeDir, ".codex", "config.toml"))) ?? "";
    const result = reconcileCodexConfig(
      raw,
      host,
      options.previousMirrored?.codex ?? [],
      options.shareMcpServers ?? true,
      options.shareCodexMcpSignIns ?? false,
      options.allowedMcpServers?.codex ?? [],
    );
    if (raw !== result.config) await writeAtomic(configPath, result.config);
    mirroredCodexKeys = result.mirroredKeys;
  }
  if (needsIsolation(effective, "antigravity")) {
    await prepareIsolatedAntigravity(paths, deps.homeDir, normalizedOverrides.agyDirOverride);
  }
  return { paths, normalizedOverrides, shimPath, wrapPath, mirroredClaudeKeys, mirroredCodexKeys };
}

/** Removes a profile's folder under `<dataDir>/profiles`. Refuses any ID that would resolve outside that folder. */
export async function cleanupProfileData(
  profileId: string,
  dataDir: string,
): Promise<{ removed: boolean; path: string }> {
  const profilesRoot = path.resolve(dataDir, "profiles");
  const target = path.resolve(profilesRoot, profileId);
  if (!target.startsWith(profilesRoot + path.sep)) {
    throw new Error("Refusing to remove a folder outside the account profile data folder.");
  }
  const existed = (await lstatOrNull(target)) !== null;
  if (existed) await fs.rm(target, { recursive: true, force: true });
  return { removed: existed, path: target };
}

/**
 * The command that signs a profile into a provider, run in the profile's folders. `withCode` picks the flow that works
 * from a browser on another device; Claude Code always offers one.
 */
export function loginArgv(
  profile: ProfilePathInput,
  paths: ResolvedProfilePaths,
  providerId: ManagedProviderId,
  withCode: boolean,
): string[] {
  const isolated = needsIsolation(profile, providerId);
  switch (providerId) {
    case "claude":
      return isolated
        ? ["env", `CLAUDE_CONFIG_DIR=${paths.claudeDir}`, "claude", "auth", "login"]
        : ["claude", "auth", "login"];
    case "codex": {
      const login = ["codex", "login", ...(withCode ? ["--device-auth"] : [])];
      return isolated ? ["env", `CODEX_HOME=${paths.codexDir}`, ...login] : login;
    }
    case "antigravity": {
      const login = ["agy", "login", ...(withCode ? ["--no-browser"] : [])];
      return isolated ? ["env", `HOME=${paths.agyHomeDir}`, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1", ...login] : login;
    }
  }
}

export function mcpLoginArgv(profile: ProfilePathInput, paths: ResolvedProfilePaths, providerId: "claude" | "codex" | "antigravity", serverName: string): string[] {
  if (serverName.length < 1 || serverName.length > 200 || serverName.startsWith("-") || /[\u0000-\u001f\u007f]/u.test(serverName)) throw new Error("Invalid MCP server name.");
  if (providerId === "antigravity") return needsIsolation(profile, providerId) ? ["env", `HOME=${paths.agyHomeDir}`, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1", "agy", "--no-server"] : ["agy", "--no-server"];
  const isolated = needsIsolation(profile, providerId);
  const cli = providerId === "claude" ? "claude" : "codex";
  const envName = providerId === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  const dir = providerId === "claude" ? paths.claudeDir : paths.codexDir;
  const args = [cli, "mcp", "login", serverName];
  return isolated ? ["env", `${envName}=${dir}`, ...args] : args;
}
