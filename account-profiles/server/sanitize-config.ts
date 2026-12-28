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
  return sanitizeJsonSettings(
    rawJson,
    CLAUDE_REMOVED_TOP_LEVEL_KEYS,
    (key) => isRemovedClaudeEnvKey(key) || isSecretName(key),
  );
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

const CREDENTIAL_NAME_PATTERN = /KEY|TOKEN|SECRET|AUTH|PASS|PWD|CREDENTIAL|COOKIE/iu;

function isCredentialName(name: string): boolean {
  return CREDENTIAL_NAME_PATTERN.test(name) && !name.endsWith("_env_var");
}

const KEY_VALUE_PREFIXES = [
  "sk-", "sk_", "rk_", "pk_live", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "github_pat_", "glpat-",
  "xoxb-", "xoxp-", "xoxa-", "xoxs-", "xoxr-", "AIza", "ya29.", "AKIA", "ASIA", "lin_api_",
  "ctx7sk", "npm_", "hf_", "eyJ",
];

/** True when a value is nothing but `${VAR}` references (optionally after an auth scheme), so it stores no key itself. */
function isReferenceOnlyValue(value: string): boolean {
  const stripped = value.trim().replace(/^(?:Bearer|Basic|Token)\s+/iu, "");
  return stripped !== "" && stripped.replace(/\$\{[A-Za-z_][A-Za-z0-9_]*\}/gu, "") === "";
}

/** True for `${NAME:-default}` with a non-empty default: the default itself is stored credential material. */
function hasReferenceDefault(value: string): boolean {
  return /\$\{[^}]*:-.+\}/u.test(value);
}

function looksLikeKeyValue(value: string): boolean {
  if (KEY_VALUE_PREFIXES.some((prefix) => value.startsWith(prefix))) return true;
  return (
    value.length >= 24 &&
    /^[A-Za-z0-9._~+=-]+$/u.test(value) &&
    /[A-Za-z]/u.test(value) &&
    /[0-9]/u.test(value)
  );
}

/** True for `scheme://user:password@host` anywhere in a string, as in a Postgres connection string. */
function valueHasAddressCredentials(value: string): boolean {
  return /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/\s:@/]+:[^/\s:@/]+@/u.test(value);
}

function urlHasCredential(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.username !== "" || url.password !== "") return true;
    for (const [name, paramValue] of url.searchParams) {
      if (isCredentialName(name) || looksLikeKeyValue(paramValue)) return true;
    }
    return url.pathname.split("/").some((segment) => {
      try {
        return looksLikeKeyValue(decodeURIComponent(segment));
      } catch {
        return looksLikeKeyValue(segment);
      }
    });
  } catch {
    return /[/?&][A-Za-z0-9_-]*(?:key|token|secret|auth|password|credential)[A-Za-z0-9_-]*=/iu.test(value);
  }
}

const KEY_FLAG_PATTERN = /^--?[A-Za-z0-9_-]*(?:api[-_]?key|token|secret|auth|password|credential)[A-Za-z0-9_-]*(?:[=:]|$)/iu;

function argLooksCredential(arg: string): boolean {
  if (KEY_FLAG_PATTERN.test(arg)) return true;
  if (/authorization\s*:/iu.test(arg) || valueHasAddressCredentials(arg)) return true;
  const eq = arg.indexOf("=");
  return looksLikeKeyValue(eq >= 0 ? arg.slice(eq + 1) : arg) || looksLikeKeyValue(arg);
}

/**
 * Field labels explaining why a Claude MCP server definition must not be copied between profiles: it carries a
 * key, password, or token in its own settings. Labels name fields only, never values. Empty means safe to share.
 */
export function claudeMcpCredentialReasons(definition: unknown): string[] {
  if (!isPlainObject(definition)) return ["definition"];
  const reasons = new Set<string>();
  const handled = new Set(["headers", "headersHelper", "env", "url", "args"]);
  if (isPlainObject(definition.headers)) {
    for (const [name, value] of Object.entries(definition.headers)) {
      if (typeof value !== "string" || !isReferenceOnlyValue(value)) reasons.add(`headers (${name})`);
    }
  }
  if (typeof definition.headersHelper === "string" && definition.headersHelper.trim() !== "") {
    reasons.add("headersHelper");
  }
  if (isPlainObject(definition.env)) {
    for (const [name, value] of Object.entries(definition.env)) {
      if (typeof value !== "string") {
        if (isCredentialName(name)) reasons.add(`env (${name})`);
      } else if (
        looksLikeKeyValue(value) ||
        hasReferenceDefault(value) ||
        valueHasAddressCredentials(value) ||
        (isCredentialName(name) && !isReferenceOnlyValue(value))
      ) {
        reasons.add(`env (${name})`);
      }
    }
  }
  if (typeof definition.url === "string" && urlHasCredential(definition.url)) reasons.add("url");
  if (Array.isArray(definition.args)) {
    for (const arg of definition.args) {
      if (typeof arg === "string" && argLooksCredential(arg)) reasons.add("args");
    }
  }
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      for (const value of node) walk(value, path);
      return;
    }
    if (!isPlainObject(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (path === "" && handled.has(key)) continue;
      const label = path === "" ? key : `${path}.${key}`;
      if (typeof value === "string") {
        if (
          (isCredentialName(key) && !isReferenceOnlyValue(value)) ||
          looksLikeKeyValue(value) ||
          hasReferenceDefault(value) ||
          valueHasAddressCredentials(value)
        ) {
          reasons.add(label);
        }
      } else {
        walk(value, label);
      }
    }
  };
  walk(definition, "");
  return [...reasons];
}

function tomlStringValues(rhs: string): string[] {
  const values: string[] = [];
  for (const match of rhs.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/gu)) {
    values.push(match[1] ?? match[2] ?? "");
  }
  return values;
}

/**
 * Field labels explaining why a Codex MCP server's TOML statements must not be copied between profiles.
 * Reuses the sanitizer's dropped-key rules, plus the same value checks as Claude. Labels never include values.
 */
export function codexMcpCredentialReasons(statements: readonly string[]): string[] {
  const reasons = new Set<string>();
  let tablePath: string[] = [];
  for (const statement of tomlStatements([...statements])) {
    const first = statement[0] ?? "";
    if (/^\s*\[/u.test(first)) {
      tablePath = tableNameOf(first);
      continue;
    }
    const match = KEY_LINE_PATTERN.exec(first);
    if (match === null) continue;
    const full = [...tablePath, ...splitKeyPath(match[1] ?? "")];
    if (full[0] !== "mcp_servers") continue;
    const joined = statement.join("\n");
    addCodexCredentialReasons(full, joined.slice(joined.indexOf("=") + 1), reasons);
  }
  return [...reasons];
}

/** Checks one setting, given its full key path. An inline table is checked entry by entry, as if each were its own line. */
function addCodexCredentialReasons(full: readonly string[], rhs: string, reasons: Set<string>): void {
  const rel = full.slice(2);
  const label = rel[0] === "env" && rel[1] ? `env (${rel[1]})` : rel.join(".") || "key";
  if (isCodexKeyDropped([], full)) {
    reasons.add(label);
    return;
  }
  // env_http_headers only names variables, so its values are never credentials themselves.
  if (rel[0] === "env_http_headers") return;
  const entries = inlineTableEntries(rhs);
  if (entries !== null) {
    const before = reasons.size;
    for (const [key, value] of entries) addCodexCredentialReasons([...full, ...splitKeyPath(key)], value, reasons);
    if (reasons.size === before && inlineTableIsDropped([], full, rhs.trim())) reasons.add(label);
    return;
  }
  const lastKey = rel.at(-1) ?? "";
  for (const value of tomlStringValues(rhs)) {
    const found =
      lastKey === "url"
        ? urlHasCredential(value)
        : lastKey === "args"
          ? argLooksCredential(value)
          : looksLikeKeyValue(value) ||
            valueHasAddressCredentials(value) ||
            (rel[0] === "env" && isCredentialName(rel[1] ?? "") && !isReferenceOnlyValue(value));
    if (found) reasons.add(label);
  }
}

/** Splits `{ a = 1, b = { c = 2 } }` into its top-level keys and raw values, or returns null for any other value. */
function inlineTableEntries(value: string): Array<[string, string]> | null {
  const text = value.trim();
  if (!text.startsWith("{")) return null;
  const entries: Array<[string, string]> = [];
  let depth = 0;
  let quote = "";
  let start = 1;
  let equals = -1;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (quote !== "") {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'") quote = char;
    else if (char === "=" && depth === 1 && equals < 0) equals = index;
    else if (char === "{" || char === "[") depth += 1;
    else if (char === "}" || char === "]") depth -= 1;
    if ((char === "," && depth === 1) || (char === "}" && depth === 0)) {
      if (equals >= 0) entries.push([text.slice(start, equals).trim(), text.slice(equals + 1, index)]);
      start = index + 1;
      equals = -1;
      if (depth === 0) break;
    }
  }
  return entries;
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
    if (match === null) continue;
    const keyPath = splitKeyPath(match[1] ?? "");
    if (tablePath.length === 1 && tablePath[0] === "mcp_servers" && keyPath[0]) {
      // Written under a bare [mcp_servers] header: kept as the same key spelled from the root.
      entryFor(keyPath[0]).dotted.push(`mcp_servers.${first.trimStart()}`, ...statement.slice(1));
      continue;
    }
    if (tablePath.length !== 0 || keyPath[0] !== "mcp_servers" || !keyPath[1]) continue;
    entryFor(keyPath[1]).dotted.push(...statement);
  }
  return result;
}

/** Returns the raw TOML statements belonging to each MCP server, preserving credentials and comments verbatim. */
export function extractCodexMcpServers(rawToml: string): Map<string, string[]> {
  return new Map([...extractCodexMcpEntries(rawToml)].map(([name, entry]) => [name, [...entry.dotted, ...entry.headed]]));
}

/** Reconciles host MCP definitions while preserving all non-MCP profile content. Servers carrying a key are
 * withheld unless named in `allowedServers`; previously mirrored names are always dropped first, so turning
 * sharing off (or revoking a server) removes copies instead of leaving them behind. */
export function reconcileCodexConfig(profileToml: string, hostToml: string, previouslyMirrored: readonly string[], shareMcpServers: boolean, shareCodexMcpSignIns: boolean, allowedServers: readonly string[] = []): { config: string; mirroredKeys: string[] } {
  const hostAll = shareMcpServers ? extractCodexMcpEntries(hostToml) : new Map<string, CodexMcpEntry>();
  const hostServers = new Map(
    [...hostAll].filter(
      ([name, entry]) =>
        allowedServers.includes(name) || codexMcpCredentialReasons([...entry.dotted, ...entry.headed]).length === 0,
    ),
  );
  const profileServers = extractCodexMcpEntries(profileToml);
  const retained = new Map([...profileServers].filter(([name]) => !previouslyMirrored.includes(name)));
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
    mirroredKeys: shareMcpServers ? [...hostServers.keys()] : [],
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
      // The seed carries no MCP servers at all: only the sharing step adds them, so a withheld server cannot
      // survive here as a stripped, broken copy.
      if (tablePath[0] === "mcp_servers") continue;
      if (tablePath[2] === "http_headers" && tablePath[0] === "model_providers") continue;
      kept.push(...statement);
      continue;
    }
    if (tablePath[0] === "mcp_servers") continue;
    const keyMatch = KEY_LINE_PATTERN.exec(first);
    if (keyMatch === null) {
      kept.push(...statement);
      continue;
    }
    const keyPath = splitKeyPath(keyMatch[1] ?? "");
    if (tablePath.length === 0 && keyPath[0] === "mcp_servers") continue;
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
