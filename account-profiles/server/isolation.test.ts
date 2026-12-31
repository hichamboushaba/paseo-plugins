import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildAgyShimScript, buildAgyWrapScript } from "./agy-shim.js";
import {
  cleanupProfileData,
  ensureProfilePrepared,
  loginArgv,
  needsIsolation,
  resolveLayout,
  shellQuote,
  withoutShimDir,
  type ProfilePathInput,
} from "./isolation.js";

function tempRoot(t: { after(fn: () => void): void }): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "ap-isolation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

const HOME = "/Users/ana";
const DATA = "/Users/ana/.paseo/account-profiles";

function profile(overrides: Partial<ProfilePathInput> = {}): ProfilePathInput {
  return {
    profileId: "work",
    usesHostDefaults: false,
    claudeDirOverride: null,
    codexDirOverride: null,
    agyDirOverride: null,
    ...overrides,
  };
}

test("an isolated profile keeps every provider folder under its own profile folder", () => {
  const { paths } = resolveLayout(profile(), HOME, DATA, "linux");
  assert.equal(paths.claudeDir, `${DATA}/profiles/work/claude`);
  assert.equal(paths.codexDir, `${DATA}/profiles/work/codex`);
  assert.equal(paths.agyHomeDir, `${DATA}/profiles/work/antigravity-home`);
  assert.equal(paths.agyDataDir, `${DATA}/profiles/work/antigravity-home/.gemini/antigravity-cli`);
});

test("a host-default profile shares the real home folders for every provider", () => {
  const { paths } = resolveLayout(profile({ usesHostDefaults: true }), HOME, DATA, "linux");
  assert.equal(paths.claudeDir, `${HOME}/.claude`);
  assert.equal(paths.codexDir, `${HOME}/.codex`);
  assert.equal(paths.agyHomeDir, HOME);
});

test("an override pointing at the host's own Codex folder is treated as no override", () => {
  const { paths, normalizedOverrides } = resolveLayout(
    profile({ usesHostDefaults: true, codexDirOverride: `${HOME}/.codex` }),
    HOME,
    DATA,
    "darwin",
  );
  assert.equal(normalizedOverrides.codexDirOverride, null);
  assert.equal(paths.codexDir, `${HOME}/.codex`);
});

test("a Claude override that resolves to ~/.claude is dropped, and a blank override is ignored", () => {
  const { normalizedOverrides } = resolveLayout(profile({ claudeDirOverride: "~/.claude", codexDirOverride: "   " }), HOME, DATA, "linux");
  assert.equal(normalizedOverrides.claudeDirOverride, null);
  assert.equal(normalizedOverrides.codexDirOverride, null);
});

test("needsIsolation isolates a provider when the profile is not host-default or overrides that provider", () => {
  assert.equal(needsIsolation(profile(), "codex"), true);
  assert.equal(needsIsolation(profile({ usesHostDefaults: true }), "codex"), false);
  assert.equal(needsIsolation(profile({ usesHostDefaults: true, codexDirOverride: "/x" }), "codex"), true);
  assert.equal(needsIsolation(profile({ usesHostDefaults: true, codexDirOverride: "/x" }), "claude"), false);
});

test("withoutShimDir removes only the shim folder from a PATH", () => {
  assert.equal(withoutShimDir("/a::/shim:/b", "/shim"), "/a:/b");
  assert.equal(withoutShimDir("/shim", "/shim"), "");
});

test("shellQuote leaves simple words alone and single-quotes anything else", () => {
  assert.equal(shellQuote("/usr/bin/env"), "/usr/bin/env");
  assert.equal(shellQuote("it's here"), "'it'\\''s here'");
});

test("loginArgv runs isolated sign-ins under the profile's folder and host sign-ins plainly", () => {
  const paths = resolveLayout(profile(), HOME, DATA, "linux").paths;
  assert.deepEqual(loginArgv(profile(), paths, "claude", false), ["env", `CLAUDE_CONFIG_DIR=${paths.claudeDir}`, "claude", "auth", "login"]);
  assert.deepEqual(loginArgv(profile(), paths, "codex", false), ["env", `CODEX_HOME=${paths.codexDir}`, "codex", "login"]);
  assert.deepEqual(loginArgv(profile(), paths, "antigravity", false), ["env", `HOME=${paths.agyHomeDir}`, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1", "agy", "login"]);
  const hostPaths = resolveLayout(profile({ usesHostDefaults: true }), HOME, DATA, "linux").paths;
  assert.deepEqual(loginArgv(profile({ usesHostDefaults: true }), hostPaths, "antigravity", false), ["agy", "login"]);
  assert.deepEqual(loginArgv(profile(), paths, "claude", true), loginArgv(profile(), paths, "claude", false));
  assert.deepEqual(loginArgv(profile(), paths, "codex", true), [...loginArgv(profile(), paths, "codex", false), "--device-auth"]);
  assert.deepEqual(loginArgv(profile(), paths, "antigravity", true), [...loginArgv(profile(), paths, "antigravity", false), "--no-browser"]);
});

test("ensureProfilePrepared creates isolated folders, writes the agy scripts, and links host config", (t) => {
  const root = tempRoot(t);
  const home = path.join(root, "home");
  const dataDir = path.join(root, "data");
  mkdirSync(path.join(home, ".claude"), { recursive: true });
  writeFileSync(path.join(home, ".claude", "CLAUDE.md"), "host rules\n");
  writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify({ model: "opus", env: { ANTHROPIC_API_KEY: "k" } }));
  mkdirSync(path.join(home, ".codex"), { recursive: true });
  writeFileSync(path.join(home, ".codex", "config.toml"), 'openai_base_url = "https://x"\nmodel = "o3"\n');

  return ensureProfilePrepared(profile({ profileId: "work" }), { homeDir: home, dataDir, platform: "linux" }).then((prepared) => {
    assert.equal(statSync(prepared.paths.claudeDir).isDirectory(), true);
    assert.equal(readFileSync(path.join(prepared.paths.claudeDir, "CLAUDE.md"), "utf8"), "host rules\n");
    const settings = JSON.parse(readFileSync(path.join(prepared.paths.claudeDir, "settings.json"), "utf8"));
    assert.deepEqual(settings, { model: "opus", env: {} });
    const codexConfig = readFileSync(path.join(prepared.paths.codexDir, "config.toml"), "utf8");
    assert.doesNotMatch(codexConfig, /openai_base_url/u);
    assert.match(codexConfig, /model = "o3"/u);
    assert.equal(prepared.shimPath, path.join(dataDir, "bin", "agy"));
    assert.equal(prepared.wrapPath, path.join(dataDir, "bin", "agy-wrap"));
    assert.equal(statSync(prepared.wrapPath).mode & 0o111, 0o111);
  });
});

test("ensureProfilePrepared refuses to replace a plain file where a symlink is expected", (t) => {
  const root = tempRoot(t);
  const home = path.join(root, "home");
  const dataDir = path.join(root, "data");
  mkdirSync(home, { recursive: true });
  // A real folder already sits where the agy data link would go, and it must not be replaced.
  mkdirSync(path.join(dataDir, "profiles", "work", "antigravity-home", ".gemini", "antigravity-cli"), { recursive: true });
  return ensureProfilePrepared(
    profile({ agyDirOverride: path.join(root, "agy-custom") }),
    { homeDir: home, dataDir, platform: "linux" },
  ).then(
    () => assert.fail("expected the preparation to fail"),
    (error: Error) => assert.match(error.message, /already exists/u),
  );
});

test("ensureProfilePrepared withholds Claude MCP entries carrying keys, mirrors plain ones, and preserves profile-only entries", async (t) => {
  const root = tempRoot(t), home = path.join(root, "home"), dataDir = path.join(root, "data");
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { secret: true }, projects: { x: 1 }, mcpServers: { host: { command: "host", token: "secret" } } }));
  const prepared = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" });
  const target = path.join(prepared.paths.claudeDir, ".claude.json");
  // The host server carries a token, so nothing is mirrored and no identity leaks either.
  assert.deepEqual(prepared.mirroredClaudeKeys, []);
  assert.equal(existsSync(target) ? JSON.parse(readFileSync(target, "utf8")).mcpServers?.host : undefined, undefined);

  // The same server, explicitly allowed for this profile, is copied unchanged.
  const allowed = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" }, { allowedMcpServers: { claude: ["host"] } });
  assert.deepEqual(allowed.mirroredClaudeKeys, ["host"]);
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")).mcpServers, { host: { command: "host", token: "secret" } });

  writeFileSync(target, JSON.stringify({ oauthAccount: "profile", mcpServers: { local: { command: "local" }, host: { command: "old" } } }));
  writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { host: { command: "new" } } }));
  await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" }, { previousMirrored: { claude: ["host"] } });
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), { oauthAccount: "profile", mcpServers: { local: { command: "local" }, host: { command: "new" } } });
  // With sharing off, the previously mirrored entry is removed rather than left behind.
  const off = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" }, { shareMcpServers: false, previousMirrored: { claude: ["host"] } });
  assert.deepEqual(off.mirroredClaudeKeys, []);
  assert.deepEqual(JSON.parse(readFileSync(target, "utf8")), { oauthAccount: "profile", mcpServers: { local: { command: "local" } } });
});

test("Claude MCP mirror skips busy locks and leaves corrupt profile JSON untouched", async (t) => {
  const root = tempRoot(t), home = path.join(root, "home"), dataDir = path.join(root, "data");
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { host: { command: "host" } } }));
  const prepared = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" });
  const target = path.join(prepared.paths.claudeDir, ".claude.json");
  writeFileSync(target, "{broken");
  await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" });
  assert.equal(readFileSync(target, "utf8"), "{broken");
  rmSync(target);
  mkdirSync(`${target}.lock`);
  const skipped = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" });
  assert.deepEqual(skipped.mirroredClaudeKeys, []);
});

test("malformed host Claude JSON leaves profile MCP servers and prior mirror keys intact", async (t) => {
  const root = tempRoot(t), home = path.join(root, "home"), dataDir = path.join(root, "data");
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ mcpServers: { server: { command: "host" } } }));
  const first = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" });
  const target = path.join(first.paths.claudeDir, ".claude.json");
  writeFileSync(path.join(home, ".claude.json"), "{half-written");
  const skipped = await ensureProfilePrepared(profile(), { homeDir: home, dataDir, platform: "linux" }, { previousMirrored: { claude: ["server"] } });
  assert.equal(readFileSync(target, "utf8"), '{\n  "mcpServers": {\n    "server": {\n      "command": "host"\n    }\n  }\n}\n');
  assert.deepEqual(skipped.mirroredClaudeKeys, ["server"]);
});

test("cleanupProfileData removes one profile folder and refuses an ID that would escape the profiles folder", async (t) => {
  const root = tempRoot(t);
  const dataDir = path.join(root, "data");
  mkdirSync(path.join(dataDir, "profiles", "work", "claude"), { recursive: true });
  writeFileSync(path.join(dataDir, "profiles", "work", "claude", "token.json"), "{}");
  const removed = await cleanupProfileData("work", dataDir);
  assert.equal(removed.removed, true);
  assert.equal(existsSync(path.join(dataDir, "profiles", "work")), false);
  assert.equal((await cleanupProfileData("work", dataDir)).removed, false);
  await assert.rejects(cleanupProfileData("../../etc", dataDir), /outside the account profile data folder/u);
});

test("the agy PATH shim and the agy-wrap script are valid POSIX shell", (t) => {
  const root = tempRoot(t);
  const shim = path.join(root, "agy");
  const wrap = path.join(root, "agy-wrap");
  writeFileSync(shim, buildAgyShimScript());
  writeFileSync(wrap, buildAgyWrapScript());
  chmodSync(shim, 0o755);
  chmodSync(wrap, 0o755);
  assert.equal(spawnSync("sh", ["-n", shim]).status, 0);
  assert.equal(spawnSync("sh", ["-n", wrap]).status, 0);
});

test("the agy PATH shim finds the real agy past its own folder and applies the profile's acp flags", (t) => {
  const root = tempRoot(t);
  const shimDir = path.join(root, "shim");
  const realDir = path.join(root, "real");
  mkdirSync(shimDir);
  mkdirSync(realDir);
  const shim = path.join(shimDir, "agy");
  writeFileSync(shim, buildAgyShimScript());
  chmodSync(shim, 0o755);
  const realAgy = path.join(realDir, "agy");
  writeFileSync(realAgy, '#!/bin/sh\necho "real $*|FORCE=$AGY_CLI_FORCE_FILE_TOKEN_STORAGE"\n');
  chmodSync(realAgy, 0o755);
  const env = {
    PATH: `${shimDir}:${realDir}:/usr/bin:/bin`,
    PASEO_PROFILE_SHIM_DIR: shimDir,
    PASEO_PROFILE_AGY_GEMINI_DIR: "/p/.gemini",
  };
  const acp = spawnSync(shim, ["acp", "--x"], { env, encoding: "utf8" });
  assert.equal(acp.status, 0, acp.stderr);
  assert.equal(acp.stdout.trim(), "real acp --gemini-dir /p/.gemini --app-data-dir antigravity-cli --x|FORCE=1");
});

test("agy-wrap runs agy acp with the profile's Gemini folder and the file token store", (t) => {
  const root = tempRoot(t);
  const agy = path.join(root, "agy");
  writeFileSync(agy, '#!/bin/sh\necho "agy $*|HOME=$HOME|FORCE=$AGY_CLI_FORCE_FILE_TOKEN_STORAGE"\n');
  chmodSync(agy, 0o755);
  const wrap = path.join(root, "agy-wrap");
  writeFileSync(wrap, buildAgyWrapScript());
  chmodSync(wrap, 0o755);
  const env = { ...process.env, PASEO_PROFILE_AGY_GEMINI_DIR: "/p/.gemini", PASEO_PROFILE_AGY_HOME: "/p/home" };
  const acp = spawnSync(wrap, [agy, "acp", "--flag"], { env, encoding: "utf8" });
  assert.equal(acp.status, 0, acp.stderr);
  assert.equal(acp.stdout.trim(), `agy acp --gemini-dir /p/.gemini --app-data-dir antigravity-cli --flag|HOME=${process.env.HOME}|FORCE=1`);
  const other = spawnSync(wrap, [agy, "usage"], { env, encoding: "utf8" });
  assert.equal(other.stdout.trim(), "agy usage|HOME=/p/home|FORCE=1");
});

test("agy-wrap refuses an ACP session from any command other than agy", (t) => {
  const root = tempRoot(t);
  const wrap = path.join(root, "agy-wrap");
  writeFileSync(wrap, buildAgyWrapScript());
  chmodSync(wrap, 0o755);
  const rogue = spawnSync(wrap, ["/usr/bin/some-agent", "acp"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "" } });
  assert.equal(rogue.status, 1);
  assert.match(rogue.stderr, /refusing to start an ACP session/u);
});

test("agy-wrap passes ordinary commands through unchanged", (t) => {
  const root = tempRoot(t);
  const wrap = path.join(root, "agy-wrap");
  writeFileSync(wrap, buildAgyWrapScript());
  chmodSync(wrap, 0o755);
  const echo = spawnSync(wrap, ["/bin/echo", "hello", "acp-like"], { encoding: "utf8" });
  assert.equal(echo.stdout, "hello acp-like\n");
});

test("a host-default profile whose home folder is spelled in decomposed Unicode creates no isolated folders in the home", async (t) => {
  const root = tempRoot(t);
  const home = path.join(root, "Cafe\u0301");
  mkdirSync(home, { recursive: true });
  await ensureProfilePrepared(profile({ profileId: "personal", usesHostDefaults: true }), {
    homeDir: home,
    dataDir: path.join(root, "data"),
    platform: "linux",
  });
  for (const folder of [".claude", ".codex", ".gemini"]) {
    assert.equal(existsSync(path.join(home, folder)), false, `${folder} must not be created in the host home`);
  }
});

test("agy-wrap given a bare agy with the shim folder first on PATH runs the real CLI once, with the profile flags", (t) => {
  const root = tempRoot(t);
  const shimDir = path.join(root, "shim");
  const realDir = path.join(root, "real");
  mkdirSync(shimDir);
  mkdirSync(realDir);
  const wrap = path.join(shimDir, "agy-wrap");
  writeFileSync(wrap, buildAgyWrapScript());
  chmodSync(wrap, 0o755);
  const shim = path.join(shimDir, "agy");
  writeFileSync(shim, buildAgyShimScript());
  chmodSync(shim, 0o755);
  const realAgy = path.join(realDir, "agy");
  writeFileSync(realAgy, '#!/bin/sh\necho "real $*|FORCE=$AGY_CLI_FORCE_FILE_TOKEN_STORAGE"\n');
  chmodSync(realAgy, 0o755);
  const env = {
    PATH: `${shimDir}:${realDir}:/usr/bin:/bin`,
    PASEO_PROFILE_SHIM_DIR: shimDir,
    PASEO_PROFILE_AGY_GEMINI_DIR: "/p/.gemini",
    PASEO_PROFILE_AGY_HOME: "/p/home",
  };
  const acp = spawnSync(wrap, ["agy", "acp", "--x"], { env, encoding: "utf8" });
  assert.equal(acp.status, 0, acp.stderr);
  assert.equal(acp.stdout.trim(), "real acp --gemini-dir /p/.gemini --app-data-dir antigravity-cli --x|FORCE=1");
  const usage = spawnSync(wrap, ["agy", "usage"], { env, encoding: "utf8" });
  assert.equal(usage.status, 0, usage.stderr);
  assert.equal(usage.stdout.trim(), "real usage|FORCE=1");
});

