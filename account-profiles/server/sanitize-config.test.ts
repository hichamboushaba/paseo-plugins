import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import {
  normalizeClaudeConfigDir,
  normalizePathWithAncestorRealpath,
  sanitizeAntigravitySettings,
  sanitizeClaudeSettings,
  sanitizeCodexConfig,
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
  assert.match(sanitized, /command = "docs-mcp"/u);
  assert.match(sanitized, /REGION = "eu"/u);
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

test("normalizeClaudeConfigDir returns null when the override is the default ~/.claude or blank", () => {
  const home = "/Users/ana";
  const realpath = (target: string) => target;
  assert.equal(normalizeClaudeConfigDir("", home, realpath, false), null);
  assert.equal(normalizeClaudeConfigDir("~/.claude", home, realpath, false), null);
  assert.equal(normalizeClaudeConfigDir("/Users/ANA/.CLAUDE", home, realpath, true), null);
  assert.equal(normalizeClaudeConfigDir("~/work-claude/", home, realpath, false), "/Users/ana/work-claude");
});
