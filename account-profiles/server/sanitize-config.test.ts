import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  claudeMcpCredentialReasons,
  codexMcpCredentialReasons,
  normalizeClaudeConfigDir,
  normalizePathWithAncestorRealpath,
  sanitizeAntigravitySettings,
  sanitizeClaudeSettings,
  sanitizeCodexConfig,
  extractCodexMcpServers,
  reconcileCodexConfig,
} from "./sanitize-config.js";

test("sanitizeClaudeSettings drops plugin, marketplace, login and credential keys but keeps preferences", () => {
  const raw = JSON.stringify({
    model: "opus",
    apiKeyHelper: "/bin/key",
    enabledPlugins: { a: true },
    forceLoginMethod: "claudeai",
    env: {
      ANTHROPIC_API_KEY: "sk-secret",
      CLAUDE_CONFIG_DIR: "/somewhere",
      GITHUB_TOKEN: "ghp_secret",
      AWS_PROFILE: "prod",
      MY_FLAG: "1",
    },
  });
  const sanitized = JSON.parse(sanitizeClaudeSettings(raw));
  assert.equal(sanitized.model, "opus");
  assert.equal(sanitized.apiKeyHelper, undefined);
  assert.equal(sanitized.enabledPlugins, undefined);
  assert.equal(sanitized.forceLoginMethod, undefined);
  assert.deepEqual(sanitized.env, { MY_FLAG: "1" });
});

test("Codex seed drops MCP servers entirely; reconciliation withholds key-carrying servers unless allowed", () => {
  const raw = '[mcp_servers."my-server"]\ncommand = "node"\nhttp_headers = { Authorization = "secret" }\nenv_http_headers = { CONTEXT7_API_KEY = "CONTEXT7_API_KEY" }\n[mcp_servers."my-server".env]\nCONTEXT7_API_KEY = "CONTEXT7_API_KEY"\n';
  const seeded = sanitizeCodexConfig(raw);
  assert.doesNotMatch(seeded, /mcp_servers|env_http_headers|Authorization/u);
  const found = extractCodexMcpServers(raw);
  assert.ok(found.has("my-server"));

  const withheld = reconcileCodexConfig('model = "x"\n[mcp_servers.local]\ncommand = "local"\n', raw, [], true, false);
  assert.doesNotMatch(withheld.config, /Authorization/u);
  assert.match(withheld.config, /mcp_oauth_credentials_store = "file"/u);
  assert.deepEqual(withheld.mirroredKeys, []);

  const allowed = reconcileCodexConfig('model = "x"\n[mcp_servers.local]\ncommand = "local"\n', raw, [], true, false, ["my-server"]);
  assert.match(allowed.config, /Authorization = "secret"/u);
  assert.match(allowed.config, /CONTEXT7_API_KEY = "CONTEXT7_API_KEY"/u);
  assert.deepEqual(allowed.mirroredKeys, ["my-server"]);
  assert.doesNotMatch(reconcileCodexConfig(allowed.config, "", ["my-server"], true, true).config, /my-server/u);
});

test("Codex sanitizer drops the whole MCP server, including env-variable header references", () => {
  const cleaned = sanitizeCodexConfig('[mcp_servers.docs]\nenv_http_headers = { CONTEXT7_API_KEY = "CONTEXT7_API_KEY" }\nenv_secret_token = "zzz"\nenv = { SERVICE_TOKEN = "zzz" }\n');
  assert.doesNotMatch(cleaned, /mcp_servers|env_secret_token|SERVICE_TOKEN|"zzz"/u);
});

test("Codex reconciliation drops previously mirrored servers when sharing is off and preserves root dotted statements across CRLF and tables", () => {
  const disabled = reconcileCodexConfig('[mcp_servers.host]\r\ncommand = "old"\r\n', "", ["host"], false, true);
  assert.deepEqual(disabled.mirroredKeys, []);
  assert.doesNotMatch(disabled.config, /mcp_servers|command = "old"/u);
  const result = reconcileCodexConfig(
    '[mcp_servers.host]\r\ncommand = "old-host"\r\n[mcp_servers.local]\r\ncommand = "local"\r\n[model_providers.foo]\r\nmcp_servers = "keep"\r\n',
    'mcp_servers.local.command = "local"\r\nmcp_servers.local.args = [\r\n  "--flag"\r\n]\r\n[mcp_servers.host]\r\ncommand = "host"\r\nargs = [\r\n  "--verbose"\r\n]\r\n',
    [],
    true,
    false,
  );
  assert.equal(
    result.config,
    [
      'cli_auth_credentials_store = "file"',
      'mcp_oauth_credentials_store = "file"',
      'mcp_servers.local.command = "local"',
      "mcp_servers.local.args = [",
      '  "--flag"',
      "]",
      "[model_providers.foo]",
      'mcp_servers = "keep"',
      "[mcp_servers.host]",
      'command = "host"',
      "args = [",
      '  "--verbose"',
      "]",
      "",
    ].join("\n"),
  );
});

test("sanitizeClaudeSettings returns an empty object for unparseable or non-object input", () => {
  assert.equal(sanitizeClaudeSettings("not json"), "{}\n");
  assert.equal(sanitizeClaudeSettings("[1,2]"), "{}\n");
});

test("sanitizeAntigravitySettings removes account fields and secret-looking env names, keeps *_env_var names", () => {
  const raw = JSON.stringify({
    theme: "dark",
    refreshToken: "x",
    account: { email: "a@b.c" },
    env: { GITHUB_TOKEN: "t", PASSWORD_HINT: "y", KEY_PATH_env_var: "NAME_ONLY", LANG: "en" },
  });
  const sanitized = JSON.parse(sanitizeAntigravitySettings(raw));
  assert.equal(sanitized.theme, "dark");
  assert.equal(sanitized.refreshToken, undefined);
  assert.equal(sanitized.account, undefined);
  assert.deepEqual(sanitized.env, { KEY_PATH_env_var: "NAME_ONLY", LANG: "en" });
});

test("sanitizeCodexConfig removes login and endpoint overrides and keeps the required file-store lines", () => {
  const raw = [
    'model = "gpt-5"',
    'forced_login_method = "chatgpt"',
    'openai_base_url = "https://proxy.example"',
    "",
    '[model_providers.acme]',
    'name = "Acme"',
    'api_key = "sk-live"',
    'env_key = "ACME_API_KEY"',
    "",
    '[mcp_servers.docs]',
    'command = "docs-mcp"',
    'bearer_token = "abc"',
    '[mcp_servers.docs.env]',
    'SERVICE_TOKEN = "zzz"',
    'REGION = "eu"',
    "",
  ].join("\n");
  const sanitized = sanitizeCodexConfig(raw);
  assert.ok(sanitized.startsWith('cli_auth_credentials_store = "file"\nmcp_oauth_credentials_store = "file"\n'));
  assert.doesNotMatch(sanitized, /forced_login_method|openai_base_url|api_key = |bearer_token|SERVICE_TOKEN/u);
  assert.match(sanitized, /model = "gpt-5"/u);
  assert.match(sanitized, /env_key = "ACME_API_KEY"/u);
  assert.doesNotMatch(sanitized, /mcp_servers|docs-mcp|REGION/u);
});

test("sanitizeCodexConfig keeps a multi-line value intact when its key is removed", () => {
  const raw = ['[profiles.work]', 'openai_base_url = """', "https://x", '"""', 'model = "o3"', ""].join("\n");
  const sanitized = sanitizeCodexConfig(raw);
  assert.doesNotMatch(sanitized, /openai_base_url|https:\/\/x/u);
  assert.match(sanitized, /\[profiles\.work\]\nmodel = "o3"/u);
});

test("normalizePathWithAncestorRealpath resolves through the nearest existing ancestor and NFC-normalizes", () => {
  const home = "/Users/ana";
  const decomposed = "Cafe\u0301";
  const resolved = normalizePathWithAncestorRealpath(`~/${decomposed}/new`, home, (target) => {
    if (target === path.join(home, decomposed)) return "/Volumes/real/Caf\u00e9";
    throw Object.assign(new Error("missing"), { code: "ENOENT" });
  });
  assert.equal(resolved, "/Volumes/real/Caf\u00e9/new");
});

test("claudeMcpCredentialReasons flags literal keys but not variable references", () => {
  assert.deepEqual(
    claudeMcpCredentialReasons({ command: "npx", args: ["-y", "server"], env: { MODE: "fast" } }),
    [],
  );
  assert.deepEqual(claudeMcpCredentialReasons({ headers: { Authorization: "Bearer ${TOKEN}" } }), []);
  assert.deepEqual(claudeMcpCredentialReasons({ headers: { Authorization: "Bearer literal-value-123456" } }), [
    "headers (Authorization)",
  ]);
  assert.deepEqual(claudeMcpCredentialReasons({ env: { GREETING: "hello" } }), []);
  assert.deepEqual(claudeMcpCredentialReasons({ env: { MY_TOKEN: "${MY_TOKEN}" } }), []);
  assert.deepEqual(claudeMcpCredentialReasons({ env: { MY_TOKEN: "abc" } }), ["env (MY_TOKEN)"]);
  assert.deepEqual(claudeMcpCredentialReasons({ env: { FALLBACK: "${FALLBACK:-sk-defaultvalue}" } }), [
    "env (FALLBACK)",
  ]);
  assert.deepEqual(claudeMcpCredentialReasons({ env: { PLAIN: "sk-abcdefghijklmnopqrstuvwxyz0123456789" } }), [
    "env (PLAIN)",
  ]);
  assert.deepEqual(claudeMcpCredentialReasons({ headersHelper: "/bin/get-headers" }), ["headersHelper"]);
  assert.deepEqual(claudeMcpCredentialReasons({ url: "https://user:pass@example.com/mcp" }), ["url"]);
  assert.deepEqual(claudeMcpCredentialReasons({ url: "https://example.com/mcp?token=abc123" }), ["url"]);
  assert.deepEqual(claudeMcpCredentialReasons({ url: "https://example.com/mcp" }), []);
  assert.deepEqual(claudeMcpCredentialReasons({ args: ["--api-key", "x"] }), ["args"]);
  assert.deepEqual(claudeMcpCredentialReasons({ args: ["--token=abc"] }), ["args"]);
  assert.deepEqual(claudeMcpCredentialReasons({ oauth: { clientSecret: "shh" } }), ["oauth.clientSecret"]);
  // Connection strings and header pairs hide credentials outside dedicated fields.
  assert.deepEqual(
    claudeMcpCredentialReasons({ args: ["server-postgres", "postgresql://user:hunter2@localhost/db"] }),
    ["args"],
  );
  assert.deepEqual(claudeMcpCredentialReasons({ env: { DATABASE_URL: "postgresql://user:pw@host/db" } }), [
    "env (DATABASE_URL)",
  ]);
  assert.deepEqual(claudeMcpCredentialReasons({ args: ["--header", "Authorization: Bearer abc123"] }), ["args"]);
  assert.deepEqual(claudeMcpCredentialReasons({ env: { DB_PASS: "hunter2" } }), ["env (DB_PASS)"]);
  assert.deepEqual(claudeMcpCredentialReasons({ url: "https://mcp.example.com/sk-abc12345678901234567890/sse" }), [
    "url",
  ]);
});

test("claudeMcpCredentialReasons never includes key values in its labels", () => {
  const secret = "sk-live-1234567890abcdef";
  const reasons = claudeMcpCredentialReasons({
    headers: { Authorization: secret },
    env: { SOME_KEY: secret },
  });
  assert.ok(reasons.length > 0);
  assert.equal(reasons.join(" ").includes(secret), false);
});

test("codexMcpCredentialReasons reuses the sanitizer rules and adds value checks", () => {
  const entry = (toml: string) => {
    const found = extractCodexMcpServers(toml);
    return [...found.values()][0] ?? [];
  };
  assert.deepEqual(codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\n')), []);
  assert.deepEqual(codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\nbearer_token = "abc"\n')), [
    "bearer_token",
  ]);
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\nhttp_headers = { Authorization = "Bearer abc" }\n')),
    ["http_headers"],
  );
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\n[mcp_servers.a.http_headers]\nAuthorization = "Bearer abc"\n')),
    ["http_headers.Authorization"],
  );
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\n[mcp_servers.a.env]\nSERVICE_TOKEN = "zzz"\n')),
    ["env (SERVICE_TOKEN)"],
  );
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\nenv_http_headers = { Authorization = "MY_AUTH" }\nbearer_token_env_var = "MY_TOKEN"\n')),
    [],
  );
  assert.deepEqual(codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\nargs = ["--api-key", "x"]\n')), [
    "args",
  ]);
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\nurl = "https://user:pass@example.com/mcp"\n')),
    ["url"],
  );
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\nargs = ["postgresql://user:pw@host/db"]\n')),
    ["args"],
  );
  assert.deepEqual(
    codexMcpCredentialReasons(entry('[mcp_servers.a]\ncommand = "x"\n[mcp_servers.a.env]\nDB_PASS = "hunter2"\n')),
    ["env (DB_PASS)"],
  );
  // env_http_headers values only name variables, however long and digit-heavy the names are.
  assert.deepEqual(
    codexMcpCredentialReasons(
      entry('[mcp_servers.a]\ncommand = "x"\nenv_http_headers = { X_CUSTOM_HEADER_123456 = "X_CUSTOM_HEADER_123456" }\n'),
    ),
    [],
  );
});

test("normalizeClaudeConfigDir returns null when the override is the default ~/.claude or blank", () => {
  const home = "/Users/ana";
  const realpath = (target: string) => target;
  assert.equal(normalizeClaudeConfigDir("", home, realpath, false), null);
  assert.equal(normalizeClaudeConfigDir("~/.claude", home, realpath, false), null);
  assert.equal(normalizeClaudeConfigDir("/Users/ANA/.CLAUDE", home, realpath, true), null);
  assert.equal(normalizeClaudeConfigDir("~/work-claude/", home, realpath, false), "/Users/ana/work-claude");
});

test("Codex reconciliation keeps servers written under a bare [mcp_servers] header", () => {
  const profile = '[mcp_servers]\nlocal = { command = "npx", args = [\n  "-y",\n] }\n"my docs".url = "https://docs.example"\n[mcp_servers.other]\ncommand = "node"\n';
  const { config } = reconcileCodexConfig(profile, "", [], true, false);
  assert.match(config, /^mcp_servers\.local = \{ command = "npx", args = \[\n  "-y",\n\] \}$/mu);
  assert.match(config, /^mcp_servers\."my docs"\.url = "https:\/\/docs\.example"$/mu);
  assert.match(config, /^\[mcp_servers\.other\]\ncommand = "node"$/mu);
  assert.equal(reconcileCodexConfig(config, "", [], true, false).config, config);
});

test("a Codex server written as one inline table is checked for keys field by field", () => {
  const reasons = (value: string) => codexMcpCredentialReasons([`mcp_servers.x = ${value}`]);
  assert.deepEqual(reasons('{ command = "npx", args = ["-y", "a=b, {c}"], env = { REGION = "eu" } }'), []);
  assert.deepEqual(reasons('{ command = "npx", args = ["--token", "abc123"] }'), ["args"]);
  assert.deepEqual(reasons('{ command = "npx", env = { REGION = "eu", MY_PASS = "hunter2" } }'), ["env (MY_PASS)"]);
  assert.deepEqual(reasons('{ url = "https://x.example/mcp?token=abc123" }'), ["url"]);
});
