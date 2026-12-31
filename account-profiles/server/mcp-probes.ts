import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { ProviderMcpStatus, McpServerStatus, ResolvedProfilePaths } from "../shared/types.js";
import type { ManagedProviderId } from "../shared/providers.js";
import type { ProbeDeps } from "./auth-probes.js";

function transportOf(value: string): McpServerStatus["transport"] {
  if (/\(HTTP\)|streamable_http/iu.test(value)) return "http";
  if (/\(SSE\)/iu.test(value)) return "sse";
  if (/\bstdio\b|\bcommand\b/iu.test(value)) return "stdio";
  return "unknown";
}

export function parseClaudeMcpList(text: string): McpServerStatus[] {
  const results: McpServerStatus[] = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = /^\s*(.+?):\s*(.*?)\s+-\s*(✔ Connected|! Needs authentication|✘.*|Failed.*|- Not checked.*)\s*$/iu.exec(line);
    if (match === null) continue;
    const name = (match[1] ?? "").trim();
    const detail = match[2] ?? "";
    const statusText = (match[3] ?? "").toLowerCase();
    const transport = transportOf(detail);
    const canLogin = transport === "http" || transport === "sse" || /^claude\.ai\b/iu.test(name);
    const status: McpServerStatus["status"] = statusText.includes("connected") ? "connected" : statusText.includes("needs authentication") ? "needs_auth" : statusText.includes("not checked") ? "local" : "error";
    results.push({ name, transport, status, enabled: true, canLogin: status === "local" ? false : canLogin, message: status === "error" ? "Connection failed" : null, copyFromProfileIds: [] });
  }
  return results;
}

function record(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }

export function parseCodexMcpListJson(text: string): McpServerStatus[] {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((item): McpServerStatus[] => {
    if (!record(item) || typeof item.name !== "string") return [];
    const tr = record(item.transport) ? item.transport : {};
    const rawType = tr.type;
    const transport: McpServerStatus["transport"] = rawType === "stdio" ? "stdio" : rawType === "streamable_http" || rawType === "http" ? "http" : rawType === "sse" ? "sse" : "unknown";
    const hasHeaderAuth = (record(tr.http_headers) && Object.keys(tr.http_headers).length > 0) || (record(tr.env_http_headers) && Object.keys(tr.env_http_headers).length > 0) || (typeof tr.bearer_token_env_var === "string" && tr.bearer_token_env_var.length > 0);
    const auth = typeof item.auth_status === "string" ? item.auth_status : "";
    const status: McpServerStatus["status"] = auth === "o_auth" || auth === "logged_in" ? "signed_in" : auth === "bearer_token" || auth === "not_logged_in" && hasHeaderAuth ? "header_auth" : auth === "not_logged_in" ? "needs_auth" : auth === "unsupported" ? "local" : "unknown";
    return [{ name: item.name, transport, status, enabled: item.enabled !== false, canLogin: status === "signed_in" || status === "needs_auth" || status === "unknown" && transport !== "stdio", message: null, copyFromProfileIds: [] }];
  });
}

export function parseAgyMcpList(text: string): McpServerStatus[] {
  return text.split(/\r?\n/u).flatMap((line) => {
    const cells = line.trim().split(/\s+/u);
    if (cells.length < 2 || (cells[0] ?? "").toUpperCase() === "NAME") return [];
    const type = cells[1] ?? "";
    const transport = /stdio/iu.test(type) ? "stdio" : /http/iu.test(type) ? "http" : /sse/iu.test(type) ? "sse" : "unknown";
    return [{ name: cells[0] ?? "", transport: transport as McpServerStatus["transport"], status: transport === "stdio" ? "local" as const : "unknown" as const, enabled: true, canLogin: false, message: null, copyFromProfileIds: [] }];
  });
}

export function parseAntigravityMcpConfig(rawConfig: string, rawTokens: string | null): McpServerStatus[] {
  let config: unknown;
  try { config = JSON.parse(rawConfig); } catch { return []; }
  if (!record(config)) return [];
  const servers = record(config.mcpServers) ? config.mcpServers : config;
  let tokens: Record<string, unknown> = {};
  let tokenInvalid = false;
  if (rawTokens !== null) {
    try { const parsed: unknown = JSON.parse(rawTokens); if (!record(parsed)) tokenInvalid = true; else tokens = parsed; }
    catch { tokenInvalid = true; }
  }
  return Object.entries(servers).flatMap(([name, value]): McpServerStatus[] => {
    if (!record(value)) return [];
    const type = typeof value.type === "string" ? value.type.toLowerCase() : "";
    const url = typeof value.serverUrl === "string" ? value.serverUrl : typeof value.url === "string" ? value.url : null;
    const transport: McpServerStatus["transport"] = type === "sse" ? "sse" : type === "stdio" ? "stdio" : type === "http" || type === "streamable_http" || url !== null ? "http" : typeof value.command === "string" ? "stdio" : "unknown";
    const headerAuth = record(value.headers) && Object.keys(value.headers).length > 0;
    const tokenRecord = url !== null && record(tokens[url]) ? tokens[url] as Record<string, unknown> : null;
    const token = tokenRecord?.token;
    const hasToken = typeof token === "string" ? token.length > 0 : record(token) && Object.keys(token).length > 0;
    const remote = transport === "http" || transport === "sse";
    const status: McpServerStatus["status"] = transport === "stdio" ? "local" : !remote ? "unknown" : headerAuth ? "header_auth" : tokenInvalid ? "error" : hasToken ? "signed_in" : "needs_auth";
    return [{ name, transport, status, enabled: value.enabled !== false, canLogin: remote && !headerAuth, message: tokenInvalid && remote && !headerAuth ? "Could not read Antigravity MCP token file." : null, copyFromProfileIds: [] }];
  });
}

export function extractAntigravityServerUrl(rawConfig: string, serverName: string): string | null {
  try {
    const parsed: unknown = JSON.parse(rawConfig);
    if (!record(parsed)) return null;
    const servers = record(parsed.mcpServers) ? parsed.mcpServers : parsed;
    const cfg = servers[serverName];
    if (!record(cfg)) return null;
    const raw = typeof cfg.serverUrl === "string" ? cfg.serverUrl : typeof cfg.url === "string" ? cfg.url : null;
    if (raw === null) return null;
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? raw : null;
  } catch { return null; }
}

export async function copyAntigravityMcpToken(input: { sourceAgyDataDir: string; targetAgyDataDir: string; sourceAgyGeminiDir: string; targetAgyGeminiDir: string; serverName: string }): Promise<void> {
  const configPath = path.join(input.targetAgyGeminiDir, "config", "mcp_config.json");
  let rawConfig: string;
  try { rawConfig = await fs.readFile(configPath, "utf8"); } catch { throw new Error("Could not read target Antigravity MCP configuration."); }
  const url = extractAntigravityServerUrl(rawConfig, input.serverName);
  if (url === null) throw new Error(`No HTTP or HTTPS URL found for MCP server "${input.serverName}" in the target profile.`);
  const sourcePath = path.join(input.sourceAgyDataDir, "mcp_oauth_tokens.json");
  let source: unknown;
  try { source = JSON.parse(await fs.readFile(sourcePath, "utf8")); } catch { throw new Error(`No Antigravity MCP sign-in was found for "${input.serverName}" in the source profile.`); }
  const entry = record(source) ? source[url] : undefined;
  if (!record(entry) || !(typeof entry.token === "string" && entry.token.length > 0) && !(record(entry.token) && Object.keys(entry.token).length > 0)) throw new Error(`No Antigravity MCP sign-in was found for "${input.serverName}" in the source profile.`);
  const targetPath = path.join(input.targetAgyDataDir, "mcp_oauth_tokens.json");
  let target: Record<string, unknown> = {};
  try { const parsed: unknown = JSON.parse(await fs.readFile(targetPath, "utf8")); if (!record(parsed)) throw new Error("invalid"); target = parsed; }
  catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw new Error("Could not read target Antigravity MCP token file; existing tokens were left unchanged."); }
  await fs.mkdir(input.targetAgyDataDir, { recursive: true, mode: 0o700 });
  const staging = `${targetPath}.${randomUUID()}.tmp`;
  try { await fs.writeFile(staging, `${JSON.stringify({ ...target, [url]: entry }, null, 2)}\n`, { mode: 0o600 }); await fs.rename(staging, targetPath); await fs.chmod(targetPath, 0o600); }
  catch (error) { await fs.rm(staging, { force: true }); throw error; }
}

function environment(deps: ProbeDeps, paths: ResolvedProfilePaths, provider: ManagedProviderId): NodeJS.ProcessEnv {
  const env = { ...deps.env };
  const homeDir = deps.homeDir.normalize("NFC");
  if (provider === "claude") {
    delete env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    if (paths.claudeDir !== path.join(homeDir, ".claude").normalize("NFC")) env.CLAUDE_CONFIG_DIR = paths.claudeDir;
  }
  if (provider === "codex" && paths.codexDir !== path.join(homeDir, ".codex").normalize("NFC")) {
    env.CODEX_HOME = paths.codexDir;
  }
  if (provider === "antigravity" && paths.agyHomeDir !== homeDir) {
    env.HOME = paths.agyHomeDir;
    env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = "1";
  }
  return env;
}

export async function probeMcpStatuses(paths: ResolvedProfilePaths, deps: ProbeDeps): Promise<{ claude: ProviderMcpStatus; codex: ProviderMcpStatus; antigravity: ProviderMcpStatus }> {
  const probe = async (provider: ManagedProviderId, args: string[], timeoutMs: number, parse: (text: string) => McpServerStatus[]): Promise<ProviderMcpStatus> => {
    try {
      const result = await deps.runCommand(provider === "antigravity" ? "agy" : provider, args, { env: environment(deps, paths, provider), timeoutMs });
      if (result.exitCode !== 0) return { status: "error", servers: [], message: "Could not read MCP server status.", checkedAt: Date.now(), credentialServers: [] };
      return { status: "ok", servers: parse(result.stdout), message: null, checkedAt: Date.now(), credentialServers: [] };
    } catch (error) {
      const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
      return { status: missing ? "not_installed" : "error", servers: [], message: missing ? `${provider} CLI is not installed.` : "Could not read MCP server status.", checkedAt: Date.now(), credentialServers: [] };
    }
  };
  const antigravityFromDisk = async (): Promise<ProviderMcpStatus | null> => {
    const configPath = path.join(paths.agyGeminiDir, "config", "mcp_config.json");
    let config: string;
    try { config = await fs.readFile(configPath, "utf8"); }
    catch (error) { if (error instanceof Error && "code" in error && error.code === "ENOENT") return null; return { status: "error", servers: [], message: "Could not read Antigravity MCP configuration.", checkedAt: Date.now(), credentialServers: [] }; }
    let tokens: string | null = null;
    try { tokens = await fs.readFile(path.join(paths.agyDataDir, "mcp_oauth_tokens.json"), "utf8"); }
    catch (error) { if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) tokens = "<invalid>"; }
    return { status: "ok", servers: parseAntigravityMcpConfig(config, tokens), message: null, checkedAt: Date.now(), credentialServers: [] };
  };
  const [claude, codex, diskAgy] = await Promise.all([probe("claude", ["mcp", "list"], 15_000, parseClaudeMcpList), probe("codex", ["mcp", "list", "--json"], 10_000, parseCodexMcpListJson), antigravityFromDisk()]);
  const antigravity = diskAgy ?? await probe("antigravity", ["mcp", "list"], 10_000, parseAgyMcpList);
  return { claude, codex, antigravity };
}
