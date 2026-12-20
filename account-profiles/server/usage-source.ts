import type { PluginServerContext, UsageReport, UsageSourceRegistration, UsageWindow as PaseoUsageWindow } from "@getpaseo/plugin/server";
import { hashAccountKey, toneFromUsedPct, unavailable, type UsageAccount } from "@getpaseo/plugin/server/usage";
import { z } from "zod";
import { profileIdSchema, type ManagedProviderId } from "../shared/providers.js";
import type { ProviderAuthStatus, ResolvedProfilePaths } from "../shared/types.js";
import {
  parseClaudeOAuthUsage,
  parseCodexWhamUsageReport,
  parseRetryAfterMs,
  type ClaudeOAuthCredentials,
  type CodexAuthMetadata,
  type UsagePayload,
  type UsageWindow,
} from "./usage-parsers.js";

export const CLAUDE_USAGE_SOURCE_ID = "account-profiles-claude";
export const CODEX_USAGE_SOURCE_ID = "account-profiles-codex";
export const ANTIGRAVITY_USAGE_SOURCE_ID = "account-profiles-antigravity";

const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const CLAUDE_OAUTH_BETA = "oauth-2025-04-20";
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const FETCH_TIMEOUT_MS = 15_000;
const CLAUDE_CACHE_TTL_MS = 600_000;
const CODEX_CACHE_TTL_MS = 300_000;

export interface IsolatedProfile {
  readonly id: string;
  readonly name: string;
  readonly paths: ResolvedProfilePaths;
}

export interface UsageSourcesDeps {
  /** Prepared profiles where `needsIsolation(profile, provider)` is true. Host-default profiles are excluded. */
  listIsolatedProfiles(provider: ManagedProviderId): Promise<IsolatedProfile[]>;
  /** Prepared folders for an isolated profile of `provider`, or null when missing, host-default, or not ready. */
  preparedIsolatedPaths(profileId: string, provider: ManagedProviderId): Promise<ResolvedProfilePaths | null>;
  readClaudeCredentials(paths: ResolvedProfilePaths): Promise<ClaudeOAuthCredentials | null>;
  readClaudeEmail(claudeDir: string): Promise<string | null>;
  readCodexAuth(codexDir: string): Promise<CodexAuthMetadata | null>;
  /** Cached Antigravity auth status probe (60s TTL in plugin.ts). */
  probeAntigravityAuth(profileId: string, paths: ResolvedProfilePaths): Promise<ProviderAuthStatus>;
  probeAntigravityUsage(paths: ResolvedProfilePaths): Promise<UsagePayload>;
  fetch: typeof fetch;
  now: () => number;
}

const usageInputSchema = z.object({ profileId: profileIdSchema });

const WINDOW_DURATION_SECONDS: Record<UsageWindow["kind"], number | undefined> = {
  "five-hour": 18_000,
  weekly: 604_800,
  custom: undefined,
};

const WINDOW_SHORT_LABEL: Record<UsageWindow["kind"], string | undefined> = {
  "five-hour": "5h",
  weekly: "wk",
  custom: undefined,
};

async function fetchWithTimeout(fetchFn: typeof fetch, url: string, headers: Record<string, string>): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchFn(url, { method: "GET", headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function accountLabel(profileName: string, email: string | null): string {
  return email ? `${profileName} \u00b7 ${email}` : profileName;
}

function makeAccount(
  provider: ManagedProviderId,
  harness: string,
  profile: IsolatedProfile,
  email: string | null,
): UsageAccount {
  return {
    key: hashAccountKey(`${provider}:${profile.id}`),
    label: accountLabel(profile.name, email),
    harness,
    provider,
    input: { profileId: profile.id },
  };
}

/** Maps the Antigravity usage result onto Paseo's usage report. */
export function usageReportOf(payload: UsagePayload): UsageReport {
  switch (payload.status) {
    case "ok":
      return {
        status: "available",
        windows: payload.windows.map((window): PaseoUsageWindow => {
          const summary = window.kind === "five-hour" || window.kind === "weekly";
          return {
            id: window.id,
            label: window.label,
            shortLabel: WINDOW_SHORT_LABEL[window.kind],
            ...(summary ? { summary: true } : {}),
            usedPct: window.usedPercent,
            resetsAt: window.resetsAt,
            durationSeconds: WINDOW_DURATION_SECONDS[window.kind],
            tone: toneFromUsedPct(window.usedPercent),
          };
        }),
      };
    case "not_installed":
      return unavailable({ kind: "no_quota", detail: "Antigravity is not installed on this computer." });
    case "unauthenticated":
      return unavailable({ kind: "no_quota", detail: "Sign in to Antigravity to see usage." });
    case "expired":
      return unavailable({ kind: "no_quota", detail: "The Antigravity sign-in has expired." });
    case "error":
      return { status: "error", error: payload.message };
  }
}

export function claudeUsageSource(deps: UsageSourcesDeps): UsageSourceRegistration {
  return {
    id: CLAUDE_USAGE_SOURCE_ID,
    label: "Claude",
    icon: "assets/claude.svg",
    providers: ["claude"],
    input: usageInputSchema,
    refresh: "automatic",
    cacheTtlMs: CLAUDE_CACHE_TTL_MS,
    async discover(scope): Promise<UsageAccount[]> {
      // Paseo's built-in Claude source handles active sessions via CLAUDE_CONFIG_DIR.
      if (scope.kind === "session") return [];
      const profiles = await deps.listIsolatedProfiles("claude");
      const accounts: UsageAccount[] = [];
      for (const profile of profiles) {
        const creds = await deps.readClaudeCredentials(profile.paths);
        if (creds === null) continue;
        const email = await deps.readClaudeEmail(profile.paths.claudeDir);
        accounts.push(makeAccount("claude", "Claude", profile, email));
      }
      return accounts;
    },
    async fetch(input): Promise<UsageReport> {
      const parsed = usageInputSchema.safeParse(input);
      if (!parsed.success) return { status: "error", error: "This account profile reference is not valid." };
      const paths = await deps.preparedIsolatedPaths(parsed.data.profileId, "claude");
      if (paths === null) {
        return unavailable({ kind: "no_quota", detail: "This account profile is not ready yet. Try again shortly." });
      }
      const creds = await deps.readClaudeCredentials(paths);
      if (creds === null) {
        return unavailable({ kind: "no_quota", detail: "Sign in to Claude Code for this profile to see usage." });
      }
      const now = deps.now();
      if (creds.expiresAtMs !== null && creds.expiresAtMs <= now) {
        return unavailable({
          kind: "expired",
          expiresAt: new Date(creds.expiresAtMs).toISOString(),
          refreshedBy: "claude",
        });
      }
      let response: Response;
      try {
        response = await fetchWithTimeout(deps.fetch, CLAUDE_USAGE_URL, {
          Authorization: `Bearer ${creds.accessToken}`,
          Accept: "application/json",
          "anthropic-beta": CLAUDE_OAUTH_BETA,
        });
      } catch {
        return { status: "error", error: "Could not reach Claude usage API." };
      }
      if (response.status === 429) {
        const retryMs = parseRetryAfterMs(response.headers.get("retry-after"), now);
        return {
          status: "error",
          error: "Rate limited by Claude.",
          retryAt: new Date(now + retryMs).toISOString(),
        };
      }
      if (response.status === 401 || response.status === 403) {
        return unavailable({ kind: "rejected", status: response.status, refreshedBy: "claude" });
      }
      if (!response.ok) {
        return { status: "error", error: `Claude usage API returned ${response.status}.` };
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return { status: "error", error: "Claude usage response was malformed." };
      }
      return parseClaudeOAuthUsage(body, {
        subscriptionType: creds.subscriptionType,
        rateLimitTier: creds.rateLimitTier,
      });
    },
  };
}

export function codexUsageSource(deps: UsageSourcesDeps): UsageSourceRegistration {
  return {
    id: CODEX_USAGE_SOURCE_ID,
    label: "Codex",
    icon: "assets/codex.svg",
    providers: ["codex"],
    input: usageInputSchema,
    refresh: "automatic",
    cacheTtlMs: CODEX_CACHE_TTL_MS,
    async discover(scope): Promise<UsageAccount[]> {
      // Paseo's built-in Codex source handles active sessions via CODEX_HOME.
      if (scope.kind === "session") return [];
      const profiles = await deps.listIsolatedProfiles("codex");
      const accounts: UsageAccount[] = [];
      for (const profile of profiles) {
        const auth = await deps.readCodexAuth(profile.paths.codexDir);
        if (auth === null || auth.kind !== "oauth") continue;
        accounts.push(makeAccount("codex", "Codex", profile, auth.email));
      }
      return accounts;
    },
    async fetch(input): Promise<UsageReport> {
      const parsed = usageInputSchema.safeParse(input);
      if (!parsed.success) return { status: "error", error: "This account profile reference is not valid." };
      const paths = await deps.preparedIsolatedPaths(parsed.data.profileId, "codex");
      if (paths === null) {
        return unavailable({ kind: "no_quota", detail: "This account profile is not ready yet. Try again shortly." });
      }
      const auth = await deps.readCodexAuth(paths.codexDir);
      if (auth === null) return { status: "error", error: "Codex sign-in file could not be read." };
      if (auth.kind === "unauthenticated") {
        return unavailable({ kind: "no_quota", detail: "Sign in to Codex for this profile to see usage." });
      }
      if (auth.kind === "api_key") {
        return unavailable({ kind: "no_quota", detail: "Usage limits are not available for API key sign-ins." });
      }
      const now = deps.now();
      if (auth.expired) {
        return unavailable({
          kind: "expired",
          expiresAt: new Date(auth.expiresAtMs ?? now).toISOString(),
          refreshedBy: "codex",
        });
      }
      const headers: Record<string, string> = {
        Authorization: `Bearer ${auth.accessToken}`,
        Accept: "application/json",
        originator: "paseo",
      };
      if (auth.accountId !== null) headers["chatgpt-account-id"] = auth.accountId;
      if (auth.isFedramp) headers["X-OpenAI-Fedramp"] = "true";

      let response: Response;
      try {
        response = await fetchWithTimeout(deps.fetch, CODEX_USAGE_URL, headers);
      } catch {
        return { status: "error", error: "Could not reach Codex usage API." };
      }
      if (response.status === 401 || response.status === 403) {
        return unavailable({ kind: "rejected", status: response.status, refreshedBy: "codex" });
      }
      if (!response.ok) {
        return { status: "error", error: `Codex usage API returned ${response.status}.` };
      }
      let text: string;
      try {
        text = await response.text();
      } catch {
        return { status: "error", error: "Codex usage response could not be read." };
      }
      if (text.trim().startsWith("<")) return { status: "error", error: "Codex usage API returned HTML." };
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return { status: "error", error: "Codex usage response was malformed." };
      }
      return parseCodexWhamUsageReport(body, { planType: auth.planType });
    },
  };
}

export function antigravityUsageSource(deps: UsageSourcesDeps): UsageSourceRegistration {
  return {
    id: ANTIGRAVITY_USAGE_SOURCE_ID,
    label: "Antigravity",
    icon: "assets/antigravity.svg",
    providers: ["antigravity"],
    input: usageInputSchema,
    refresh: "manual",
    async discover(scope): Promise<UsageAccount[]> {
      const profiles = await deps.listIsolatedProfiles("antigravity");
      if (scope.kind === "session") {
        if (scope.provider !== "antigravity") return [];
        const profileId = scope.env.PASEO_ACCOUNT_PROFILE_ID;
        if (!profileId) return [];
        const match = profiles.find((profile) => profile.id === profileId);
        if (match === undefined) return [];
        const auth = await deps.probeAntigravityAuth(match.id, match.paths);
        return [makeAccount("antigravity", "Antigravity", match, auth.email)];
      }
      const accounts: UsageAccount[] = [];
      for (const profile of profiles) {
        const auth = await deps.probeAntigravityAuth(profile.id, profile.paths);
        if (auth.status !== "authenticated") continue;
        accounts.push(makeAccount("antigravity", "Antigravity", profile, auth.email));
      }
      return accounts;
    },
    async fetch(input): Promise<UsageReport> {
      const parsed = usageInputSchema.safeParse(input);
      if (!parsed.success) return { status: "error", error: "This account profile reference is not valid." };
      const paths = await deps.preparedIsolatedPaths(parsed.data.profileId, "antigravity");
      if (paths === null) {
        return unavailable({ kind: "no_quota", detail: "This account profile is not ready yet. Try again shortly." });
      }
      return usageReportOf(await deps.probeAntigravityUsage(paths));
    },
  };
}

export function registerUsageSources(server: PluginServerContext, deps: UsageSourcesDeps): void {
  server.registerUsageSource(claudeUsageSource(deps));
  server.registerUsageSource(codexUsageSource(deps));
  server.registerUsageSource(antigravityUsageSource(deps));
}
