import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { copyAntigravityMcpToken, extractAntigravityServerUrl, parseAgyMcpList, parseAntigravityMcpConfig, parseClaudeMcpList, parseCodexMcpListJson } from "./mcp-probes.js";
import { mcpLoginArgv, resolveLayout, type ProfilePathInput } from "./isolation.js";

const profile: ProfilePathInput = { profileId: "work", usesHostDefaults: false, claudeDirOverride: null, codexDirOverride: null, agyDirOverride: null };
const home = "/tmp/home", data = "/tmp/data";
const paths = resolveLayout(profile, home, data, "linux").paths;

test("parseClaudeMcpList maps connection states and transports", () => {
  const rows = parseClaudeMcpList("docs: (HTTP) https://host - ✔ Connected\nqueue: (SSE) https://host - ! Needs authentication\nlocal: command node - - Not checked (stdio)\nbroken: (HTTP) https://host - ✘ Connection failed\nclaude.ai Claude Docs: connector - ! Needs authentication");
  assert.deepEqual(rows.map((row) => [row.name, row.transport, row.status, row.canLogin]), [["docs", "http", "connected", true], ["queue", "sse", "needs_auth", true], ["local", "stdio", "local", false], ["broken", "http", "error", true], ["claude.ai Claude Docs", "unknown", "needs_auth", true]]);
});

test("parseCodexMcpListJson maps auth safely without exposing secret headers or URLs", () => {
  const raw = JSON.stringify([
    { name: "oauth", transport: { type: "streamable_http", url: "https://x?token=hidden" }, auth_status: "o_auth" },
    { name: "needs", transport: { type: "http" }, auth_status: "not_logged_in" },
    { name: "header", transport: { type: "http", http_headers: { Authorization: "hidden-value" } }, auth_status: "not_logged_in" },
    { name: "bearer", transport: { type: "sse" }, auth_status: "bearer_token" },
    { name: "local", transport: { type: "stdio" }, auth_status: "unsupported" },
  ]);
  const parsed = parseCodexMcpListJson(raw);
  assert.deepEqual(parsed.map((row) => [row.status, row.canLogin]), [["signed_in", true], ["needs_auth", true], ["header_auth", false], ["header_auth", false], ["local", false]]);
  assert.doesNotMatch(JSON.stringify(parsed), /hidden|https/u);
});

test("parseAgyMcpList skips the header and reports local stdio", () => {
  const rows = parseAgyMcpList("NAME TYPE STATUS COMMAND/URL\nfiles stdio connected node\nremote http connected https://secret");
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => [row.name, row.status, row.canLogin]), [["files", "local", false], ["remote", "unknown", false]]);
});

test("mcpLoginArgv scopes isolated paths, leaves host paths inherited, and rejects option injection", () => {
  assert.deepEqual(mcpLoginArgv(profile, paths, "claude", "docs"), ["env", `CLAUDE_CONFIG_DIR=${paths.claudeDir}`, "claude", "mcp", "login", "docs"]);
  assert.deepEqual(mcpLoginArgv({ ...profile, usesHostDefaults: true }, resolveLayout({ ...profile, usesHostDefaults: true }, home, data, "linux").paths, "codex", "docs"), ["codex", "mcp", "login", "docs"]);
  assert.throws(() => mcpLoginArgv(profile, paths, "codex", "-x"), /Invalid MCP/u);
  assert.throws(() => mcpLoginArgv(profile, paths, "codex", "a\u0000b"), /Invalid MCP/u);
  assert.deepEqual(mcpLoginArgv(profile, paths, "antigravity", "docs"), ["env", `HOME=${paths.agyHomeDir}`, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1", "agy", "--no-server"]);
  assert.deepEqual(mcpLoginArgv({ ...profile, usesHostDefaults: true }, resolveLayout({ ...profile, usesHostDefaults: true }, home, data, "linux").paths, "antigravity", "docs"), ["agy", "--no-server"]);
});

test("parseAntigravityMcpConfig maps local, header, OAuth and missing sign-ins without exposing secrets", () => {
  const raw = JSON.stringify({ mcpServers: {
    local: { command: "node" },
    header: { type: "http", url: "https://header.test/?secret=q", headers: { Authorization: "header-secret" } },
    oauth: { type: "http", serverUrl: "https://oauth.test/mcp" },
    missing: { type: "sse", url: "https://missing.test" },
  } });
  const parsed = parseAntigravityMcpConfig(raw, JSON.stringify({ "https://oauth.test/mcp": { token: "oauth-secret" } }));
  assert.deepEqual(parsed.map(({ name, status }) => [name, status]), [["local", "local"], ["header", "header_auth"], ["oauth", "signed_in"], ["missing", "needs_auth"]]);
  assert.doesNotMatch(JSON.stringify(parsed), /https:|secret/u);
  assert.equal(parseAntigravityMcpConfig(JSON.stringify({ flat: { type: "http", url: "http://flat.test" } }), "not-json")[0]?.status, "error");
  assert.equal(extractAntigravityServerUrl(raw, "oauth"), "https://oauth.test/mcp");
  assert.equal(extractAntigravityServerUrl(raw, "local"), null);
});

test("copyAntigravityMcpToken copies only one server record and preserves tokens and advisory lock", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "ap-mcp-token-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sourceData = path.join(root, "source-data"), targetData = path.join(root, "target-data"), sourceGemini = path.join(root, "source-gemini"), targetGemini = path.join(root, "target-gemini");
  await mkdir(path.join(targetGemini, "config"), { recursive: true });
  await writeFile(path.join(targetGemini, "config", "mcp_config.json"), JSON.stringify({ mcpServers: { docs: { url: "https://docs.test/mcp" } } }));
  await mkdir(sourceData, { recursive: true });
  await writeFile(path.join(sourceData, "mcp_oauth_tokens.json"), JSON.stringify({ "https://docs.test/mcp": { token: "source-token", client_id: "client" }, "https://other.test": { token: "other-source" } }));
  await mkdir(targetData, { recursive: true });
  const tokenPath = path.join(targetData, "mcp_oauth_tokens.json");
  const lockPath = `${tokenPath}.write.lock`;
  await writeFile(lockPath, "");
  await writeFile(tokenPath, JSON.stringify({ "https://other.test": { token: "keep" }, "antigravity-oauth-token": { token: "separate" } }));
  await copyAntigravityMcpToken({ sourceAgyDataDir: sourceData, targetAgyDataDir: targetData, sourceAgyGeminiDir: sourceGemini, targetAgyGeminiDir: targetGemini, serverName: "docs" });
  const tokens = JSON.parse(await readFile(tokenPath, "utf8"));
  assert.deepEqual(tokens["https://docs.test/mcp"], { token: "source-token", client_id: "client" });
  assert.deepEqual(tokens["https://other.test"], { token: "keep" });
  assert.deepEqual(tokens["antigravity-oauth-token"], { token: "separate" });
  assert.equal((await stat(lockPath)).size, 0);
  assert.equal((await stat(tokenPath)).mode & 0o777, 0o600);
  const newData = path.join(root, "new-target");
  await copyAntigravityMcpToken({ sourceAgyDataDir: sourceData, targetAgyDataDir: newData, sourceAgyGeminiDir: sourceGemini, targetAgyGeminiDir: targetGemini, serverName: "docs" });
  assert.equal((await stat(path.join(newData, "mcp_oauth_tokens.json"))).mode & 0o777, 0o600);
  await assert.rejects(copyAntigravityMcpToken({ sourceAgyDataDir: path.join(root, "missing-source"), targetAgyDataDir: newData, sourceAgyGeminiDir: sourceGemini, targetAgyGeminiDir: targetGemini, serverName: "docs" }), /No Antigravity MCP sign-in/u);
  await writeFile(tokenPath, "{broken");
  await assert.rejects(copyAntigravityMcpToken({ sourceAgyDataDir: sourceData, targetAgyDataDir: targetData, sourceAgyGeminiDir: sourceGemini, targetAgyGeminiDir: targetGemini, serverName: "docs" }), /left unchanged/u);
  assert.equal(await readFile(tokenPath, "utf8"), "{broken");
});
