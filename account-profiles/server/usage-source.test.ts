import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { hashAccountKey } from "@getpaseo/plugin/server/usage";
import type { ProviderAuthStatus, ResolvedProfilePaths } from "../shared/types.js";
import { claudeKeychainService, readClaudeCredentials, type RunCommand } from "./auth-probes.js";
import { antigravityUsageSource, claudeUsageSource, codexUsageSource, type IsolatedProfile, type UsageSourcesDeps } from "./usage-source.js";

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

function makePaths(root: string, id: string): ResolvedProfilePaths {
  const base = path.join(root, id);
  return {
    claudeDir: path.join(base, "claude"),
    codexDir: path.join(base, "codex"),
    agyHomeDir: path.join(base, "agy-home"),
    agyGeminiDir: path.join(base, "agy-home", ".gemini"),
    agyDataDir: path.join(base, "agy-home", ".gemini", "antigravity-cli"),
  };
}

function makeAuth(status: ProviderAuthStatus["status"], email: string | null = null): ProviderAuthStatus {
  return {
    status,
    email,
    accountId: null,
    planLabel: null,
    authMethod: null,
    configDir: "",
    message: null,
    checkedAt: NOW,
  };
}

function baseDeps(profiles: IsolatedProfile[], overrides: Partial<UsageSourcesDeps> = {}): UsageSourcesDeps {
  return {
    listIsolatedProfiles: async () => profiles,
    preparedIsolatedPaths: async (id) => profiles.find((p) => p.id === id)?.paths ?? null,
    readClaudeCredentials: async () => null,
    readClaudeEmail: async () => null,
    readCodexAuth: async () => ({ kind: "unauthenticated" }),
    probeAntigravityAuth: async () => makeAuth("unauthenticated"),
    probeAntigravityUsage: async () => ({
      status: "unavailable",
      problem: { kind: "no_quota", detail: "Sign in to Antigravity to see usage." },
    }),
    fetch: async () => {
      throw new Error("unexpected fetch");
    },
    now: () => NOW,
    ...overrides,
  };
}

test("all three SVG usage icons pass Paseo validation and use currentColor", () => {
  for (const name of ["claude.svg", "codex.svg", "antigravity.svg"]) {
    const svg = readFileSync(path.join(import.meta.dirname, "..", "assets", name), "utf8");
    assert.equal(findSvgIconProblem(svg), null, name);
    assert.match(svg, /viewBox="0 0 24 24"/u, name);
    assert.match(svg, /currentColor/u, name);
  }
});

test("all three usage sources declare providers[] without singular provider", () => {
  const deps = baseDeps([]);
  const claude = claudeUsageSource(deps);
  const codex = codexUsageSource(deps);
  const agy = antigravityUsageSource(deps);

  assert.equal("provider" in claude, false);
  assert.equal("provider" in codex, false);
  assert.equal("provider" in agy, false);

  assert.deepEqual({ id: claude.id, icon: claude.icon, providers: claude.providers, refresh: claude.refresh, cacheTtlMs: claude.cacheTtlMs }, {
    id: "account-profiles-claude",
    icon: "assets/claude.svg",
    providers: ["claude"],
    refresh: "automatic",
    cacheTtlMs: 600_000,
  });
  assert.deepEqual({ id: codex.id, icon: codex.icon, providers: codex.providers, refresh: codex.refresh, cacheTtlMs: codex.cacheTtlMs }, {
    id: "account-profiles-codex",
    icon: "assets/codex.svg",
    providers: ["codex"],
    refresh: "automatic",
    cacheTtlMs: 300_000,
  });
  assert.deepEqual({ id: agy.id, icon: agy.icon, providers: agy.providers, refresh: agy.refresh }, {
    id: "account-profiles-antigravity",
    icon: "assets/antigravity.svg",
    providers: ["antigravity"],
    refresh: "manual",
  });
});

test("readClaudeCredentials checks macOS Keychain NFC SHA-256 service (-a then legacy) and falls back to .credentials.json", async (t: TestContext) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "ap-claude-creds-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const nfdDir = path.join(root, "cafe\u0301");
  const nfcDir = nfdDir.normalize("NFC");
  mkdirSync(nfcDir, { recursive: true });
  const paths = { ...makePaths(root, "work"), claudeDir: nfcDir };
  const expectedService = `Claude Code-credentials-${hashAccountKey(nfcDir).slice(0, 8)}`;
  assert.equal(claudeKeychainService(nfdDir), expectedService);

  const calls: string[][] = [];
  const legacyHit: RunCommand = async (file, args) => {
    assert.equal(file, "security");
    calls.push([...args]);
    if (args.includes("-a")) return { exitCode: 44, stdout: "", stderr: "not found" };
    return {
      exitCode: 0,
      stdout: JSON.stringify({ claudeAiOauth: { accessToken: "tok-keychain", expiresAt: NOW + 60_000 } }),
      stderr: "",
    };
  };
  const fromKeychain = await readClaudeCredentials(paths, {
    platform: "darwin",
    env: { USER: "alice" },
    runCommand: legacyHit,
    now: () => NOW,
  });
  assert.equal(fromKeychain?.accessToken, "tok-keychain");
  assert.deepEqual(calls, [
    ["find-generic-password", "-a", "alice", "-w", "-s", expectedService],
    ["find-generic-password", "-w", "-s", expectedService],
  ]);

  // Fallback to .credentials.json when Keychain returns nothing.
  writeFileSync(
    path.join(nfcDir, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "tok-file", subscriptionType: "pro" } }),
  );
  const fromFile = await readClaudeCredentials(paths, {
    platform: "darwin",
    env: { USER: "alice" },
    runCommand: async () => ({ exitCode: 44, stdout: "", stderr: "" }),
    now: () => NOW,
  });
  assert.equal(fromFile?.accessToken, "tok-file");
  assert.equal(fromFile?.subscriptionType, "pro");

  // Non-darwin skips Keychain entirely.
  let securityCalled = false;
  const onLinux = await readClaudeCredentials(paths, {
    platform: "linux",
    env: {},
    runCommand: async () => {
      securityCalled = true;
      return { exitCode: 1, stdout: "", stderr: "" };
    },
    now: () => NOW,
  });
  assert.equal(securityCalled, false);
  assert.equal(onLinux?.accessToken, "tok-file");
});

test("claudeUsageSource skips signed-out profiles, labels signed-in profiles, and handles 429/401/expired/network errors", async () => {
  const work = { id: "work", name: "Work", paths: makePaths("/tmp", "work") };
  const idle = { id: "idle", name: "Idle", paths: makePaths("/tmp", "idle") };

  let fetchMode: "ok" | "429" | "401" | "throw" = "ok";
  let credsMode: "valid" | "expired" | "missing" = "valid";
  const seenHeaders: Record<string, string>[] = [];

  const source = claudeUsageSource(
    baseDeps([work, idle], {
      readClaudeCredentials: async (paths) => {
        if (paths.claudeDir === idle.paths.claudeDir) return null;
        if (credsMode === "missing") return null;
        return {
          accessToken: "secret-claude-token",
          expiresAtMs: credsMode === "expired" ? NOW - 1_000 : NOW + 60_000,
          expired: credsMode === "expired",
          subscriptionType: "max",
          rateLimitTier: "default_claude_max_5x",
        };
      },
      readClaudeEmail: async (dir) => (dir === work.paths.claudeDir ? "work@acme.test" : null),
      fetch: async (url, init) => {
        assert.equal(url, "https://api.anthropic.com/api/oauth/usage");
        seenHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));
        if (fetchMode === "throw") throw new Error("boom secret-claude-token");
        if (fetchMode === "429") {
          return new Response("", { status: 429, headers: { "retry-after": "15" } });
        }
        if (fetchMode === "401") return new Response("", { status: 401 });
        return new Response(JSON.stringify({ five_hour: { utilization: 10 }, seven_day: { utilization: 50 } }), {
          status: 200,
        });
      },
    }),
  );

  assert.deepEqual(await source.discover({ kind: "session", provider: "claude", env: {} }), []);
  const accounts = await source.discover({ kind: "global" });
  assert.deepEqual(accounts, [
    {
      key: hashAccountKey("claude:work"),
      label: "Work · work@acme.test",
      harness: "Claude",
      provider: "claude",
      input: { profileId: "work" },
    },
  ]);

  const ok = await source.fetch({ profileId: "work" });
  assert.equal(ok.status, "available");
  if (ok.status === "available") assert.equal(ok.planLabel, "Work · Max 5x");
  assert.equal(seenHeaders[0]?.["anthropic-beta"], "oauth-2025-04-20");
  assert.equal(seenHeaders[0]?.authorization, "Bearer secret-claude-token");

  fetchMode = "429";
  const limited = await source.fetch({ profileId: "work" });
  assert.deepEqual(limited, {
    status: "error",
    error: "Rate limited by Claude.",
    retryAt: new Date(NOW + 60_000).toISOString(),
  });

  fetchMode = "401";
  assert.deepEqual(await source.fetch({ profileId: "work" }), {
    status: "unavailable",
    problem: { kind: "rejected", status: 401, refreshedBy: "claude" },
  });

  fetchMode = "throw";
  const netErr = await source.fetch({ profileId: "work" });
  assert.equal(netErr.status, "error");
  assert.equal(JSON.stringify(netErr).includes("secret-claude-token"), false);

  credsMode = "expired";
  assert.deepEqual(await source.fetch({ profileId: "work" }), {
    status: "unavailable",
    problem: { kind: "expired", expiresAt: new Date(NOW - 1_000).toISOString(), refreshedBy: "claude" },
  });

  credsMode = "missing";
  assert.equal((await source.fetch({ profileId: "work" })).status, "unavailable");
});

test("codexUsageSource skips signed-out and API key profiles, sends required headers, and maps error states", async () => {
  const work = { id: "work", name: "Work", paths: makePaths("/tmp", "work") };
  const apiKey = { id: "apikey", name: "API", paths: makePaths("/tmp", "apikey") };
  const idle = { id: "idle", name: "Idle", paths: makePaths("/tmp", "idle") };

  let fetchMode: "ok" | "html" | "403" = "ok";
  let workExpired = false;
  const seenHeaders: Record<string, string>[] = [];

  const source = codexUsageSource(
    baseDeps([work, apiKey, idle], {
      readCodexAuth: async (dir) => {
        if (dir === apiKey.paths.codexDir) return { kind: "api_key" };
        if (dir === idle.paths.codexDir) return { kind: "unauthenticated" };
        return {
          kind: "oauth",
          accessToken: "secret-codex-token",
          accountId: "acc-123",
          email: "codex@acme.test",
          planType: "pro",
          isFedramp: true,
          expiresAtMs: workExpired ? NOW - 5_000 : NOW + 60_000,
          expired: workExpired,
        };
      },
      fetch: async (url, init) => {
        assert.equal(url, "https://chatgpt.com/backend-api/wham/usage");
        seenHeaders.push(Object.fromEntries(new Headers(init?.headers).entries()));
        if (fetchMode === "html") return new Response("<html>login</html>", { status: 200 });
        if (fetchMode === "403") return new Response("", { status: 403 });
        return new Response(
          JSON.stringify({
            plan_type: "pro",
            rate_limit: {
              primary_window: { used_percent: 42, limit_window_seconds: 18_000, reset_at: 1_800_000_000 },
            },
          }),
          { status: 200 },
        );
      },
    }),
  );

  assert.deepEqual(await source.discover({ kind: "session", provider: "codex", env: {} }), []);
  assert.deepEqual(await source.discover({ kind: "global" }), [
    {
      key: hashAccountKey("codex:work"),
      label: "Work · codex@acme.test",
      harness: "Codex",
      provider: "codex",
      input: { profileId: "work" },
    },
  ]);

  const ok = await source.fetch({ profileId: "work" });
  assert.equal(ok.status, "available");
  if (ok.status === "available") assert.equal(ok.planLabel, "Work · Pro");
  assert.equal(seenHeaders[0]?.originator, "paseo");
  assert.equal(seenHeaders[0]?.["chatgpt-account-id"], "acc-123");
  assert.equal(seenHeaders[0]?.["x-openai-fedramp"], "true");

  fetchMode = "html";
  assert.equal((await source.fetch({ profileId: "work" })).status, "error");

  fetchMode = "403";
  assert.deepEqual(await source.fetch({ profileId: "work" }), {
    status: "unavailable",
    problem: { kind: "rejected", status: 403, refreshedBy: "codex" },
  });

  workExpired = true;
  assert.deepEqual(await source.fetch({ profileId: "work" }), {
    status: "unavailable",
    problem: { kind: "expired", expiresAt: new Date(NOW - 5_000).toISOString(), refreshedBy: "codex" },
  });

  assert.deepEqual(await source.fetch({ profileId: "apikey" }), {
    status: "unavailable",
    problem: { kind: "no_quota", detail: "Usage limits are not available for API key sign-ins." },
  });
});

test("antigravityUsageSource filters global to authenticated profiles and serves session scope only for PASEO_ACCOUNT_PROFILE_ID", async () => {
  const work = { id: "work", name: "Work", paths: makePaths("/tmp", "work") };
  const idle = { id: "idle", name: "Idle", paths: makePaths("/tmp", "idle") };

  const source = antigravityUsageSource(
    baseDeps([work, idle], {
      probeAntigravityAuth: async (id) => (id === "work" ? makeAuth("authenticated", "agy@acme.test") : makeAuth("unauthenticated")),
      probeAntigravityUsage: async () => ({
        status: "available",
        windows: [
          { id: "5h-g", label: "Gemini: 5h", shortLabel: "5h", summary: true, usedPct: 20, resetsAt: null, durationSeconds: 18_000, tone: "ok" },
          { id: "wk-g", label: "Gemini: wk", shortLabel: "wk", summary: true, usedPct: 60, resetsAt: null, durationSeconds: 604_800, tone: "ok" },
          { id: "cu-g", label: "Gemini: custom", shortLabel: undefined, usedPct: 10, resetsAt: null, durationSeconds: undefined, tone: "ok" },
        ],
      }),
    }),
  );

  assert.deepEqual(await source.discover({ kind: "global" }), [
    {
      key: hashAccountKey("antigravity:work"),
      label: "Work · agy@acme.test",
      harness: "Antigravity",
      provider: "antigravity",
      input: { profileId: "work" },
    },
  ]);

  assert.deepEqual(await source.discover({ kind: "session", provider: "codex", env: { PASEO_ACCOUNT_PROFILE_ID: "work" } }), []);
  assert.deepEqual(await source.discover({ kind: "session", provider: "antigravity", env: {} }), []);
  assert.deepEqual(await source.discover({ kind: "session", provider: "antigravity", env: { PASEO_ACCOUNT_PROFILE_ID: "ghost" } }), []);
  assert.deepEqual(await source.discover({ kind: "session", provider: "antigravity", env: { PASEO_ACCOUNT_PROFILE_ID: "work" } }), [
    {
      key: hashAccountKey("antigravity:work"),
      label: "Work · agy@acme.test",
      harness: "Antigravity",
      provider: "antigravity",
      input: { profileId: "work" },
    },
  ]);

  const report = await source.fetch({ profileId: "work" });
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.planLabel, "Work");
  assert.deepEqual(
    report.windows.map((w) => ({ id: w.id, summary: w.summary })),
    [
      { id: "5h-g", summary: true },
      { id: "wk-g", summary: true },
      { id: "cu-g", summary: undefined },
    ],
  );
});
