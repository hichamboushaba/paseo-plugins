import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  detectZeroSubActive,
  duplicateWarnings,
  probeAntigravityAuthStatus,
  probeAntigravityUsage,
  probeClaudeAuthStatus,
  probeCodexAuthStatus,
  type CommandResult,
  type ProbeDeps,
} from "./auth-probes.js";
import type { ProviderStatusMap, ResolvedProfilePaths } from "../shared/types.js";

function status(overrides: Partial<ProviderStatusMap["claude"]> = {}): ProviderStatusMap["claude"] {
  return {
    status: "authenticated",
    email: null,
    accountId: null,
    planLabel: null,
    authMethod: null,
    configDir: "/x",
    message: null,
    checkedAt: 1,
    ...overrides,
  };
}

function providers(parts: { claude?: Partial<ProviderStatusMap["claude"]>; codex?: Partial<ProviderStatusMap["claude"]>; antigravity?: Partial<ProviderStatusMap["claude"]> }): ProviderStatusMap {
  return { claude: status(parts.claude), codex: status(parts.codex), antigravity: status(parts.antigravity) };
}

test("duplicateWarnings groups profiles that share an account ID or an email, ignoring email case", () => {
  const warnings = duplicateWarnings({
    personal: providers({ claude: { accountId: "acc-1", email: "Ana@Example.com" } }),
    work: providers({ claude: { accountId: "acc-1" }, antigravity: { email: "ana@example.com" } }),
    client: providers({ codex: { email: "other@example.com" } }),
  });
  // Only the shared Claude account is reported: the emails sit under different providers or profiles.
  assert.deepEqual(warnings, [{ providerId: "claude", accountLabel: "acc-1", profileIds: ["personal", "work"] }]);
});

test("detectZeroSubActive is false without a config file, with plugins disabled, or with zerosub not enabled", async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ap-zerosub-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  assert.equal(await detectZeroSubActive(home), false);
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ pluginsEnabled: false, plugins: { zerosub: { enabled: true } } }));
  assert.equal(await detectZeroSubActive(home), false);
  writeFileSync(path.join(home, "config.json"), JSON.stringify({ pluginsEnabled: true, plugins: { zerosub: { enabled: false } } }));
  assert.equal(await detectZeroSubActive(home), false);
});

test("detectZeroSubActive is true when plugins are on and zerosub is enabled, without reading any secret value into its result", async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "ap-zerosub-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  writeFileSync(
    path.join(home, "config.json"),
    JSON.stringify({ pluginsEnabled: true, plugins: { zerosub: { source: { kind: "directory", path: "/x" }, enabled: true } }, apiKey: "sk-secret" }),
  );
  assert.equal(await detectZeroSubActive(home), true);
});

test("an Antigravity sign-in check treats a signed-out message as signed out even with exit code 0", async (t) => {
  const bin = mkdtempSync(path.join(os.tmpdir(), "ap-agy-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(path.join(bin, "agy"), "#!/bin/sh\nexit 0\n");
  chmodSync(path.join(bin, "agy"), 0o755);
  const paths: ResolvedProfilePaths = { claudeDir: "/c", codexDir: "/d", agyHomeDir: "/h", agyGeminiDir: "/g", agyDataDir: "/a" };
  const runCommand = async (): Promise<CommandResult> => ({ exitCode: 0, stdout: "You are not signed in.", stderr: "" });
  const result = await probeAntigravityAuthStatus(paths, { env: { PATH: bin }, homeDir: "/home/ana", runCommand });
  assert.equal(result.status, "unauthenticated");
});

interface ProbeFixture {
  home: string;
  paths: ResolvedProfilePaths;
  deps(runCommand: ProbeDeps["runCommand"], env?: NodeJS.ProcessEnv): ProbeDeps;
}

/** A host home with fake claude, codex and agy on PATH, and the host-default folder layout. */
function probeFixture(t: { after(fn: () => void): void }): ProbeFixture {
  const root = mkdtempSync(path.join(os.tmpdir(), "ap-probe-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  mkdirSync(home);
  mkdirSync(bin);
  for (const name of ["claude", "codex", "agy"]) {
    writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n");
    chmodSync(path.join(bin, name), 0o755);
  }
  const paths: ResolvedProfilePaths = {
    claudeDir: path.join(home, ".claude"),
    codexDir: path.join(home, ".codex"),
    agyHomeDir: home,
    agyGeminiDir: path.join(home, ".gemini"),
    agyDataDir: path.join(home, ".gemini", "antigravity-cli"),
  };
  return {
    home,
    paths,
    deps: (runCommand, env = {}) => ({ env: { PATH: bin, ...env }, homeDir: home, runCommand }),
  };
}

function jwt(payload: Record<string, unknown>): string {
  return ["header", Buffer.from(JSON.stringify(payload)).toString("base64url"), "signature"].join(".");
}

function commandReturning(result: CommandResult): ProbeDeps["runCommand"] {
  return async () => result;
}

test("a Claude probe treats exit code 1 with loggedIn false as signed out", async (t) => {
  const f = probeFixture(t);
  const status = await probeClaudeAuthStatus(
    f.paths,
    f.deps(commandReturning({ exitCode: 1, stdout: '{"loggedIn":false}', stderr: "" })),
  );
  assert.equal(status.status, "unauthenticated");
});

test("a Claude login whose expiry has passed is reported as expired, and a future expiry as signed in", async (t) => {
  const f = probeFixture(t);
  const past = JSON.stringify({ loggedIn: true, email: "ana@example.com", loginExpiresAt: "2001-01-01T00:00:00Z" });
  const future = JSON.stringify({ loggedIn: true, email: "ana@example.com", loginExpiresAt: Date.now() + 3_600_000 });
  assert.equal((await probeClaudeAuthStatus(f.paths, f.deps(commandReturning({ exitCode: 0, stdout: past, stderr: "" })))).status, "expired");
  assert.equal((await probeClaudeAuthStatus(f.paths, f.deps(commandReturning({ exitCode: 0, stdout: future, stderr: "" })))).status, "authenticated");
});

test("a Claude login takes the account and plan from .claude.json when the status output has no email", async (t) => {
  const f = probeFixture(t);
  writeFileSync(
    path.join(f.home, ".claude.json"),
    JSON.stringify({ oauthAccount: { accountUuid: "acc-9", emailAddress: "fallback@example.com", subscriptionType: "pro" } }),
  );
  const status = await probeClaudeAuthStatus(
    f.paths,
    f.deps(commandReturning({ exitCode: 0, stdout: '{"loggedIn":true}', stderr: "" })),
  );
  assert.deepEqual(
    { status: status.status, email: status.email, accountId: status.accountId, planLabel: status.planLabel },
    { status: "authenticated", email: "fallback@example.com", accountId: "acc-9", planLabel: "Pro" },
  );
});

test("a Claude login on a moved CLAUDE_CONFIG_DIR takes its account from that folder, not from the home folder", async (t) => {
  const f = probeFixture(t);
  const moved = path.join(f.home, "claude-alt");
  mkdirSync(moved);
  writeFileSync(path.join(f.home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-home" } }));
  writeFileSync(path.join(moved, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "acc-moved" } }));
  const run = commandReturning({ exitCode: 0, stdout: '{"loggedIn":true}', stderr: "" });
  assert.equal((await probeClaudeAuthStatus(f.paths, f.deps(run, { CLAUDE_CONFIG_DIR: moved }))).accountId, "acc-moved");
});

test("a Claude probe never passes a secure-storage override to the CLI, and isolated profiles get their own config folder", async (t) => {
  const f = probeFixture(t);
  const seen: NodeJS.ProcessEnv[] = [];
  const capture: ProbeDeps["runCommand"] = async (_file, _args, options) => {
    seen.push(options.env);
    return { exitCode: 0, stdout: '{"loggedIn":true}', stderr: "" };
  };
  const secure = { CLAUDE_SECURESTORAGE_CONFIG_DIR: "/secure" };
  await probeClaudeAuthStatus(f.paths, f.deps(capture, secure));
  const isolatedPaths = { ...f.paths, claudeDir: path.join(f.home, "profiles", "work", "claude") };
  await probeClaudeAuthStatus(isolatedPaths, f.deps(capture, secure));
  assert.equal(seen[0]?.CLAUDE_SECURESTORAGE_CONFIG_DIR, undefined);
  assert.equal(seen[0]?.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(seen[1]?.CLAUDE_SECURESTORAGE_CONFIG_DIR, undefined);
  assert.equal(seen[1]?.CLAUDE_CONFIG_DIR, isolatedPaths.claudeDir);
});

test("a Claude probe reads a decomposed home folder as the host folder, not as an isolated one", async (t) => {
  const f = probeFixture(t);
  // The resolved folder is NFC, while the home folder reported by macOS can arrive in NFD.
  const nfdHome = path.join(f.home, "Cafe\u0301");
  const nfcHome = path.join(f.home, "Caf\u00e9");
  const seen: NodeJS.ProcessEnv[] = [];
  const nfdDeps: ProbeDeps = {
    env: { PATH: f.deps(commandReturning({ exitCode: 0, stdout: "", stderr: "" })).env.PATH ?? "" },
    homeDir: nfdHome,
    runCommand: async (_file, _args, options) => {
      seen.push(options.env);
      return { exitCode: 0, stdout: '{"loggedIn":true}', stderr: "" };
    },
  };
  await probeClaudeAuthStatus({ ...f.paths, claudeDir: path.join(nfcHome, ".claude") }, nfdDeps);
  assert.equal(seen[0]?.CLAUDE_CONFIG_DIR, undefined);
});

test("a Codex probe with no auth.json file reports signed out", async (t) => {
  const f = probeFixture(t);
  const status = await probeCodexAuthStatus(f.paths, f.deps(commandReturning({ exitCode: 0, stdout: "", stderr: "" })));
  assert.equal(status.status, "unauthenticated");
});

test("a Codex probe reads an OAuth login's email and reports an expired token as expired", async (t) => {
  const f = probeFixture(t);
  mkdirSync(f.paths.codexDir);
  const write = (exp: number) =>
    writeFileSync(
      path.join(f.paths.codexDir, "auth.json"),
      JSON.stringify({
        tokens: {
          access_token: jwt({ exp, "https://api.openai.com/profile": { email: "dev@example.com" }, "https://api.openai.com/auth": { chatgpt_plan_type: "plus" } }),
          account_id: "acc-1",
        },
      }),
    );
  const unused = f.deps(commandReturning({ exitCode: 0, stdout: "", stderr: "" }));
  write(Math.floor(Date.now() / 1000) + 3600);
  const live = await probeCodexAuthStatus(f.paths, unused);
  assert.deepEqual(
    { status: live.status, email: live.email, authMethod: live.authMethod, accountId: live.accountId },
    { status: "authenticated", email: "dev@example.com", authMethod: "chatgpt", accountId: "acc-1" },
  );
  write(1);
  assert.equal((await probeCodexAuthStatus(f.paths, unused)).status, "expired");
});

test("a Codex probe reports an API key as signed in with that method, and unreadable JSON as signed out", async (t) => {
  const f = probeFixture(t);
  mkdirSync(f.paths.codexDir);
  const unused = f.deps(commandReturning({ exitCode: 0, stdout: "", stderr: "" }));
  writeFileSync(path.join(f.paths.codexDir, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "sk-test" }));
  const apiKey = await probeCodexAuthStatus(f.paths, unused);
  assert.deepEqual({ status: apiKey.status, authMethod: apiKey.authMethod }, { status: "authenticated", authMethod: "api_key" });
  writeFileSync(path.join(f.paths.codexDir, "auth.json"), "{not json");
  assert.equal((await probeCodexAuthStatus(f.paths, unused)).status, "unauthenticated");
});

test("a Codex sign-in file that cannot be read at all is an error, not a signed-out state", async (t) => {
  const f = probeFixture(t);
  mkdirSync(path.join(f.paths.codexDir, "auth.json"), { recursive: true });
  const status = await probeCodexAuthStatus(f.paths, f.deps(commandReturning({ exitCode: 0, stdout: "", stderr: "" })));
  assert.equal(status.status, "error");
  assert.equal(status.message, "Codex sign-in file could not be read.");
});

test("an Antigravity usage check with a 'please sign in' message reports signed out", async (t) => {
  const f = probeFixture(t);
  const usage = await probeAntigravityUsage(
    f.paths,
    f.deps(commandReturning({ exitCode: 1, stdout: "", stderr: "Error: please sign in first" })),
  );
  assert.deepEqual(usage, {
    status: "unavailable",
    problem: { kind: "no_quota", detail: "Sign in to Antigravity to see usage." },
  });
});

test("an Antigravity usage check that fails for any other reason reports a generic error", async (t) => {
  const f = probeFixture(t);
  const usage = await probeAntigravityUsage(
    f.paths,
    f.deps(commandReturning({ exitCode: 2, stdout: "", stderr: "network unreachable" })),
  );
  assert.deepEqual(usage, { status: "error", error: "Antigravity usage command failed." });
});

