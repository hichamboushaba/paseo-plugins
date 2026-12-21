import path from "node:path";

const CLAUDE_REMOVED_TOP_LEVEL_KEYS = [
  "apiKeyHelper",
  "enabledPlugins",
  "extraKnownMarketplaces",
  "skippedMarketplaces",
  "knownMarketplaces",
  "forceLoginMethod",
  "forceLoginOrgUUID",
  "awsAuthRefresh",
  "awsCredentialExport",
  "otelHeadersHelper",
];

const CLAUDE_REMOVED_ENV_KEYS = [
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_SECURESTORAGE_CONFIG_DIR",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_CUSTOM_HEADERS",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "GOOGLE_APPLICATION_CREDENTIALS",
];

const CLAUDE_REMOVED_ENV_PREFIXES = ["AWS_", "ANTHROPIC_", "CLAUDE_CODE_CLIENT_", "CLAUDE_CODE_OAUTH_", "CLAUDE_CODE_API_"];

const CODEX_REMOVED_TOP_LEVEL_KEYS = [
  "forced_login_method",
  "forced_chatgpt_workspace_id",
  "chatgpt_base_url",
  "openai_base_url",
  "cli_auth_credentials_store",
  "mcp_oauth_credentials_store",
];

const CODEX_REMOVED_PROVIDER_KEYS = ["api_key", "bearer_token", "experimental_bearer_token", "http_headers"];
const CODEX_REMOVED_PROFILE_KEYS = ["forced_login_method", "forced_chatgpt_workspace_id", "chatgpt_base_url", "openai_base_url"];
const CODEX_REMOVED_SERVER_KEYS = ["bearer_token", "api_key", "token", "http_headers"];
const ANTIGRAVITY_REMOVED_TOP_LEVEL_KEYS = [
  "apiKey",
  "api_key",
  "authToken",
  "oauthToken",
  "accessToken",
  "refreshToken",
  "credentials",
  "account",
  "email",
  "forceAccount",
];

const SECRET_NAME_PATTERN = /KEY|TOKEN|SECRET|AUTH|PASSWORD/iu;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Secret-looking names are removed, except `*_env_var` entries, which only name an environment variable. */
function isSecretName(name: string): boolean {
  return SECRET_NAME_PATTERN.test(name) && !name.endsWith("_env_var");
}

function isRemovedClaudeEnvKey(key: string): boolean {
  return CLAUDE_REMOVED_ENV_KEYS.includes(key) || CLAUDE_REMOVED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function sanitizeJsonSettings(
  rawJson: string,
  removedTopLevelKeys: readonly string[],
  isRemovedEnvKey: (key: string) => boolean,
): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return "{}\n";
  }
  if (!isPlainObject(parsed)) return "{}\n";

  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (removedTopLevelKeys.includes(key)) continue;
    if (key === "env" && isPlainObject(value)) {
      sanitized.env = Object.fromEntries(Object.entries(value).filter(([envKey]) => !isRemovedEnvKey(envKey)));
      continue;
    }
    sanitized[key] = value;
  }
  return `${JSON.stringify(sanitized, null, 2)}\n`;
}

/** Copies a Claude settings.json without plugin, marketplace, login, or credential-bearing keys. */
export function sanitizeClaudeSettings(rawJson: string): string {
  return sanitizeJsonSettings(rawJson, CLAUDE_REMOVED_TOP_LEVEL_KEYS, isRemovedClaudeEnvKey);
}

/** Copies an Antigravity settings.json without account, token, or secret-looking entries. */
export function sanitizeAntigravitySettings(rawJson: string): string {
  return sanitizeJsonSettings(rawJson, ANTIGRAVITY_REMOVED_TOP_LEVEL_KEYS, isSecretName);
}

/** Splits a TOML key or table name on dots that sit outside quotes, and strips the quotes. */
function splitKeyPath(raw: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of raw) {
    if (quote !== null) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === ".") {
      segments.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  segments.push(current.trim());
  return segments;
}

/** Reads the name inside `[table]` or `[[table]]`, honoring quotes and ignoring a trailing `# comment`. */
function tableNameOf(line: string): string[] {
  const trimmed = line.trim();
  const start = trimmed.startsWith("[[") ? 2 : 1;
  let quote: string | null = null;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed.charAt(i);
    if (quote !== null) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "]") return splitKeyPath(trimmed.slice(start, i));
  }
  return splitKeyPath(trimmed.slice(start));
}

const KEY_LINE_PATTERN =
  /^\s*((?:"(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_-]+)(?:\s*\.\s*(?:"(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_-]+))*)\s*=/u;

interface TomlLexState {
  quote: null | '"' | "'" | '"""' | "'''";
  depth: number;
}

/** Tracks strings, comments, and open brackets across a line so multi-line values stay in one statement. */
function scanTomlLine(line: string, state: TomlLexState): void {
  let i = 0;
  while (i < line.length) {
    const quote = state.quote;
    if (quote === '"""' || quote === "'''") {
      if (line.startsWith(quote, i)) {
        state.quote = null;
        i += 3;
      } else {
        i += quote === '"""' && line.charAt(i) === "\\" ? 2 : 1;
      }
      continue;
    }
    if (quote === '"' || quote === "'") {
      if (quote === '"' && line.charAt(i) === "\\") i += 2;
      else {
        if (line.charAt(i) === quote) state.quote = null;
        i++;
      }
      continue;
    }
    const ch = line.charAt(i);
    if (ch === "#") break;
    if (line.startsWith('"""', i)) {
      state.quote = '"""';
      i += 3;
      continue;
    }
    if (line.startsWith("'''", i)) {
      state.quote = "'''";
      i += 3;
      continue;
    }
    if (ch === '"' || ch === "'") state.quote = ch;
    else if (ch === "[" || ch === "{") state.depth++;
    else if (ch === "]" || ch === "}") state.depth = Math.max(0, state.depth - 1);
    i++;
  }
  // A basic or literal single-line string cannot continue past the end of its line.
  if (state.quote === '"' || state.quote === "'") state.quote = null;
}

/** Groups physical lines into TOML statements: a key/value pair or a table header, with any continuation lines. */
function tomlStatements(lines: readonly string[]): string[][] {
  const statements: string[][] = [];
  const state: TomlLexState = { quote: null, depth: 0 };
  let current: string[] | null = null;
  for (const line of lines) {
    current ??= [];
    current.push(line);
    scanTomlLine(line, state);
    if (state.quote === null && state.depth === 0) {
      statements.push(current);
      current = null;
    }
  }
  if (current !== null) statements.push(current);
  return statements;
}

/** Keys that appear in an inline table value, such as `env = { API_KEY = "x" }`. */
function inlineTableKeys(value: string): string[] {
  const keys: string[] = [];
  for (const match of value.matchAll(/(?:^|[{,])\s*("[^"]*"|'[^']*'|[A-Za-z0-9_.-]+)\s*=/gu)) {
    const raw = match[1] ?? "";
    keys.push(raw.replace(/^["']|["']$/gu, ""));
  }
  return keys;
}

function isCodexKeyDropped(tablePath: readonly string[], keyPath: readonly string[]): boolean {
  const path = [...tablePath, ...keyPath];
  const root = path[0];
  const sub = path[2];
  if (path.length === 1) {
    return CODEX_REMOVED_TOP_LEVEL_KEYS.includes(path[0] ?? "");
  }
  if (root === "model_providers" && path.length >= 3) {
    return CODEX_REMOVED_PROVIDER_KEYS.includes(sub ?? "");
  }
  if (root === "profiles" && path.length >= 3) {
    return CODEX_REMOVED_PROFILE_KEYS.includes(sub ?? "");
  }
  if (root === "mcp_servers" && path.length >= 3) {
    if (path[2] === "env_http_headers") return false;
    if (path.length === 3) return CODEX_REMOVED_SERVER_KEYS.includes(sub ?? "") || isSecretName(sub ?? "");
    if (sub === "env") return isSecretName(path[3] ?? "");
    return CODEX_REMOVED_SERVER_KEYS.includes(sub ?? "");
  }
  return false;
}

/** An inline table that carries a removed or secret-looking key is dropped whole. */
function inlineTableIsDropped(tablePath: readonly string[], keyPath: readonly string[], value: string): boolean {
  const root = tablePath[0] ?? keyPath[0];
  if (!["model_providers", "profiles", "mcp_servers"].includes(root ?? "")) return false;
  if (root === "mcp_servers" && [...tablePath, ...keyPath].at(-1) === "env_http_headers") return false;
  const removed = [...CODEX_REMOVED_PROVIDER_KEYS, ...CODEX_REMOVED_PROFILE_KEYS, ...CODEX_REMOVED_SERVER_KEYS];
  return inlineTableKeys(value).some((key) => removed.includes(key) || isSecretName(key));
}

interface CodexMcpEntry {
  readonly dotted: string[];
  readonly headed: string[];
}

function extractCodexMcpEntries(rawToml: string): Map<string, CodexMcpEntry> {
  const result = new Map<string, CodexMcpEntry>();
  let tablePath: string[] = [];
  const entryFor = (name: string): CodexMcpEntry => {
    let entry = result.get(name);
    if (entry === undefined) {
      entry = { dotted: [], headed: [] };
      result.set(name, entry);
    }
    return entry;
  };
  for (const statement of tomlStatements(rawToml.split(/\r?\n/u))) {
    const first = statement[0] ?? "";
    if (/^\s*\[/u.test(first)) {
      tablePath = tableNameOf(first);
      if (tablePath[0] === "mcp_servers" && tablePath[1]) entryFor(tablePath[1]).headed.push(...statement);
      continue;
    }
    if (tablePath[0] === "mcp_servers" && tablePath[1]) {
      entryFor(tablePath[1]).headed.push(...statement);
      continue;
    }
    const match = KEY_LINE_PATTERN.exec(first);
    if (match === null || tablePath.length !== 0) continue;
    const keyPath = splitKeyPath(match[1] ?? "");
    if (keyPath[0] !== "mcp_servers" || !keyPath[1]) continue;
    entryFor(keyPath[1]).dotted.push(...statement);
  }
  return result;
}

/** Returns the raw TOML statements belonging to each MCP server, preserving credentials and comments verbatim. */
export function extractCodexMcpServers(rawToml: string): Map<string, string[]> {
  return new Map([...extractCodexMcpEntries(rawToml)].map(([name, entry]) => [name, [...entry.dotted, ...entry.headed]]));
}

/** Reconciles host MCP definitions while preserving all non-MCP profile content. */
export function reconcileCodexConfig(profileToml: string, hostToml: string, previouslyMirrored: readonly string[], shareMcpServers: boolean, shareCodexMcpSignIns: boolean): { config: string; mirroredKeys: string[] } {
  const hostServers = shareMcpServers ? extractCodexMcpEntries(hostToml) : new Map<string, CodexMcpEntry>();
  const profileServers = extractCodexMcpEntries(profileToml);
  const retained = new Map([...profileServers].filter(([name]) => !shareMcpServers || !previouslyMirrored.includes(name)));
  const merged = new Map([...retained, ...hostServers]);
  const kept: string[] = [];
  let tablePath: string[] = [];
  for (const statement of tomlStatements(profileToml.split(/\r?\n/u))) {
    const first = statement[0] ?? "";
    if (/^\s*\[/u.test(first)) {
      tablePath = tableNameOf(first);
      if (tablePath[0] === "mcp_servers") continue;
      kept.push(...statement);
    } else {
      const match = KEY_LINE_PATTERN.exec(first);
      const keyPath = match === null ? [] : splitKeyPath(match[1] ?? "");
      const dottedServer = tablePath.length === 0 && keyPath[0] === "mcp_servers";
      const managedStore = tablePath.length === 0 && keyPath.length === 1 && ["cli_auth_credentials_store", "mcp_oauth_credentials_store"].includes(keyPath[0] ?? "");
      if (tablePath[0] !== "mcp_servers" && !dottedServer && !managedStore) kept.push(...statement);
    }
  }
  const body = kept.join("\n").replace(/^\n+/u, "").replace(/\s+$/u, "");
  const required = ['cli_auth_credentials_store = "file"'];
  if (!shareCodexMcpSignIns) required.push('mcp_oauth_credentials_store = "file"');
  const dotted = [...merged.values()].flatMap((entry) => entry.dotted).join("\n").replace(/^\n+/u, "").replace(/\s+$/u, "");
  const headed = [...merged.values()].flatMap((entry) => entry.headed).join("\n").replace(/^\n+/u, "").replace(/\s+$/u, "");
  return {
    config: `${[...required, dotted, body, headed].filter(Boolean).join("\n")}\n`,
    mirroredKeys: shareMcpServers ? [...hostServers.keys()] : [...previouslyMirrored],
  };
}

/**
 * Removes login and endpoint overrides from a Codex config.toml. Handles quoted and dotted keys,
 * inline comments on table headers, and multi-line strings and arrays, so a stripped key never
 * leaves a broken fragment behind.
 */
export function sanitizeCodexConfig(rawToml: string): string {
  const kept: string[] = [];
  let tablePath: string[] = [];

  for (const statement of tomlStatements(rawToml.split(/\r?\n/u))) {
    const first = statement[0] ?? "";
    if (/^\s*\[/u.test(first)) {
      tablePath = tableNameOf(first);
      if (tablePath[2] === "http_headers" && ["model_providers", "mcp_servers"].includes(tablePath[0] ?? "")) continue;
      kept.push(...statement);
      continue;
    }
    const keyMatch = KEY_LINE_PATTERN.exec(first);
    if (keyMatch === null) {
      kept.push(...statement);
      continue;
    }
    const keyPath = splitKeyPath(keyMatch[1] ?? "");
    const value = statement.join("\n").slice(statement.join("\n").indexOf("=") + 1);
    if (isCodexKeyDropped(tablePath, keyPath) || inlineTableIsDropped(tablePath, keyPath, value.trim())) continue;
    kept.push(...statement);
  }

  const body = kept.join("\n").replace(/^\n+/u, "").replace(/\s+$/u, "");
  const requiredTopLevel = ['cli_auth_credentials_store = "file"', 'mcp_oauth_credentials_store = "file"'];
  return `${[...requiredTopLevel, body].filter((part) => part !== "").join("\n")}\n`;
}

/** Expands `~`, resolves against homeDir, and resolves symlinks in the nearest existing ancestor. Works for folders that do not exist yet. */
export function normalizePathWithAncestorRealpath(
  rawPath: string,
  homeDir: string,
  realpathFn: (target: string) => string,
): string {
  const trimmed = rawPath.trim();
  const expanded =
    trimmed === "~" ? homeDir : trimmed.startsWith("~/") ? path.join(homeDir, trimmed.slice(2)) : trimmed;
  const resolved = path.resolve(homeDir, expanded);
  const missing: string[] = [];
  let existing = resolved;
  for (;;) {
    try {
      const real = path.join(realpathFn(existing), ...missing.slice().reverse());
      const withoutTrailing = real.length > 1 ? real.replace(/\/+$/u, "") : real;
      return withoutTrailing.normalize("NFC");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(existing);
      if (parent === existing) return resolved.normalize("NFC");
      missing.push(path.basename(existing));
      existing = parent;
    }
  }
}

/**
 * Normalizes a CLAUDE_CONFIG_DIR override. Returns null when it would point at ~/.claude,
 * because Claude then moves ~/.claude.json into the profile folder.
 */
export function normalizeClaudeConfigDir(
  rawPath: string,
  homeDir: string,
  realpathFn: (target: string) => string = (target) => target,
  caseInsensitive: boolean = process.platform === "darwin",
): string | null {
  if (rawPath.trim() === "") return null;
  const normalized = normalizePathWithAncestorRealpath(rawPath, homeDir, realpathFn);
  const defaultDir = normalizePathWithAncestorRealpath(path.join(homeDir, ".claude"), homeDir, realpathFn);
  const same = caseInsensitive
    ? normalized.toLowerCase() === defaultDir.toLowerCase()
    : normalized === defaultDir;
  return same ? null : normalized;
}
