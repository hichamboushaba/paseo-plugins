import {
  balanceToneFromRemaining,
  toneFromUsedPct,
  usedPctOf,
  windowFromReportedDuration,
  windowFromUsedPct,
  type UsageBalance,
  type UsageDetail,
  type UsageReport,
  type UsageWindow as PaseoUsageWindow,
} from "@getpaseo/plugin/server/usage";
import { z } from "zod";

const OPENAI_AUTH_CLAIM = "https://api.openai.com/auth";
const OPENAI_PROFILE_CLAIM = "https://api.openai.com/profile";

const RETRY_AFTER_MIN_MS = 60_000;
const RETRY_AFTER_MAX_MS = 3_600_000;
const RETRY_AFTER_DEFAULT_MS = 300_000;
const RATE_LIMIT_MULTIPLIER = /^\d+x$/i;
const SCOPED_WEEKLY_KIND = "weekly_scoped";

export type JsonRecord = Record<string, unknown>;

export interface UsageWindow {
  kind: "five-hour" | "weekly" | "custom";
  id: string;
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  model: string | null;
}

export type UsagePayload =
  | { status: "ok"; accountEmail: string | null; planLabel: string | null; windows: UsageWindow[] }
  | { status: "not_installed" | "unauthenticated" | "expired"; accountEmail: string | null; planLabel: string | null }
  | { status: "error"; message: string; accountEmail: string | null; planLabel: string | null };

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Reads the claims of a JWT without verifying it. Never returns the raw token. */
export function decodeJwtPayload(jwt: string): JsonRecord | null {
  const segments = jwt.split(".");
  const payload = segments[1];
  if (segments.length !== 3 || payload === undefined || payload === "") return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// --- Claude credentials & OAuth usage ---

const claudeCredentialsSchema = z.object({
  claudeAiOauth: z
    .object({
      accessToken: z.string().optional(),
      expiresAt: z.number().finite().optional(),
      refreshToken: z.string().optional(),
      subscriptionType: z.string().optional(),
      rateLimitTier: z.string().optional(),
      accountUuid: z.string().min(1).optional(),
      organizationUuid: z.string().min(1).optional(),
    })
    .optional(),
});

export interface ClaudeOAuthCredentials {
  readonly accessToken: string;
  readonly expiresAtMs: number | null;
  readonly expired: boolean;
  readonly subscriptionType: string | null;
  readonly rateLimitTier: string | null;
}

/** Reads Claude credentials JSON in memory. Returns null when no non-empty accessToken is present. */
export function parseClaudeCredentials(rawJson: string, nowMs: number = Date.now()): ClaudeOAuthCredentials | null {
  let json: unknown;
  try {
    json = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const parsed = claudeCredentialsSchema.safeParse(json);
  const oauth = parsed.success ? parsed.data.claudeAiOauth : undefined;
  const accessToken = nonEmptyString(oauth?.accessToken);
  if (accessToken === null) return null;
  const expiresAtMs = typeof oauth?.expiresAt === "number" ? oauth.expiresAt : null;
  return {
    accessToken,
    expiresAtMs,
    expired: expiresAtMs !== null && expiresAtMs <= nowMs,
    subscriptionType: nonEmptyString(oauth?.subscriptionType),
    rateLimitTier: nonEmptyString(oauth?.rateLimitTier),
  };
}

export function claudePlanLabel(
  subscriptionType: string | null | undefined,
  rateLimitTier?: string | null | undefined,
): string | null {
  if (!subscriptionType) return null;
  const trimmed = subscriptionType.trim();
  if (trimmed === "") return null;
  const label = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
  const tier = rateLimitTier?.split("_").pop();
  return tier && RATE_LIMIT_MULTIPLIER.test(tier) ? `${label} ${tier}` : label;
}

/** Parses `Retry-After` as seconds or an HTTP date, clamped to 60s–3600s, defaulting to 300s. */
export function parseRetryAfterMs(header: string | null | undefined, nowMs: number): number {
  const trimmed = header?.trim() ?? "";
  if (trimmed === "") return RETRY_AFTER_DEFAULT_MS;
  const seconds = Number(trimmed);
  let rawMs: number;
  if (Number.isFinite(seconds)) {
    rawMs = seconds * 1000;
  } else {
    const at = Date.parse(trimmed);
    if (Number.isNaN(at)) return RETRY_AFTER_DEFAULT_MS;
    rawMs = at - nowMs;
  }
  return Math.min(RETRY_AFTER_MAX_MS, Math.max(RETRY_AFTER_MIN_MS, rawMs));
}

const apiNumberSchema = z.coerce.number().finite();

const claudeUsageWindowSchema = z.object({
  utilization: apiNumberSchema,
  resets_at: z.string().nullish(),
});

const claudeScopeLabelSchema = z.object({ id: z.string().nullish(), display_name: z.string().nullish() }).nullish();

const claudeLimitSchema = z.object({
  kind: z.string(),
  percent: apiNumberSchema.nullish(),
  resets_at: z.string().nullish(),
  scope: z.object({ model: claudeScopeLabelSchema, surface: claudeScopeLabelSchema }).nullish(),
});

const claudeUsageResponseSchema = z.object({
  five_hour: claudeUsageWindowSchema.nullish(),
  seven_day: claudeUsageWindowSchema.nullish(),
  seven_day_opus: claudeUsageWindowSchema.nullish(),
  seven_day_omelette: claudeUsageWindowSchema.nullish(),
  limits: z.array(z.unknown()).nullish(),
  extra_usage: z
    .object({
      is_enabled: z.boolean().optional(),
      monthly_limit: apiNumberSchema.nullish(),
      used_credits: apiNumberSchema.nullish(),
      currency: z.string().nullish(),
    })
    .nullish(),
});

type ClaudeUsageResponse = z.infer<typeof claudeUsageResponseSchema>;

interface ScopedLimit {
  dimension: "model" | "surface";
  id: string | null;
  name: string;
  usedPct: number | null;
  resetsAt: string | null;
}

const LEGACY_CLAUDE_SCOPED: ReadonlyArray<{ field: "seven_day_opus" | "seven_day_omelette"; name: string }> = [
  { field: "seven_day_opus", name: "Opus" },
  { field: "seven_day_omelette", name: "Omelette" },
];

function normalizeScopedName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "_")
    .replace(/^_+|_+$/gu, "");
}

function isSameScopedLimit(a: ScopedLimit, b: ScopedLimit): boolean {
  if (a.dimension !== b.dimension) return false;
  if (a.id && b.id) return a.id === b.id;
  return normalizeScopedName(a.name) === normalizeScopedName(b.name);
}

function reconcileScopedLimits(legacy: ScopedLimit[], fromLimits: ScopedLimit[]): ScopedLimit[] {
  const reconciled = [...legacy];
  for (const limit of fromLimits) {
    const index = reconciled.findIndex((candidate) => isSameScopedLimit(candidate, limit));
    if (index === -1) {
      reconciled.push(limit);
      continue;
    }
    const twin = reconciled[index];
    reconciled[index] = {
      ...limit,
      usedPct: limit.usedPct ?? twin?.usedPct ?? null,
      resetsAt: limit.resetsAt ?? twin?.resetsAt ?? null,
    };
  }
  return reconciled;
}

function uniqueWindowId(candidate: string, taken: Set<string>): string {
  if (!taken.has(candidate)) return candidate;
  for (let suffix = 2; ; suffix += 1) {
    const next = `${candidate}_${suffix}`;
    if (!taken.has(next)) return next;
  }
}

function parseClaudeScopedLimits(limits: ClaudeUsageResponse["limits"]): ScopedLimit[] {
  if (!limits) return [];
  const parsed: ScopedLimit[] = [];
  for (const entry of limits) {
    const result = claudeLimitSchema.safeParse(entry);
    if (!result.success || result.data.kind !== SCOPED_WEEKLY_KIND) continue;
    for (const dimension of ["model", "surface"] as const) {
      const scopeEntry = result.data.scope?.[dimension];
      const id = scopeEntry?.id?.trim() || null;
      const name = scopeEntry?.display_name?.trim() || id;
      if (name) {
        parsed.push({
          dimension,
          id,
          name,
          usedPct: result.data.percent ?? null,
          resetsAt: result.data.resets_at ?? null,
        });
        break;
      }
    }
  }
  return parsed;
}

function claudeExtraUsageBalances(extraUsage: ClaudeUsageResponse["extra_usage"]): UsageBalance[] {
  if (extraUsage?.currency?.toUpperCase() !== "USD") return [];
  const used = extraUsage.used_credits == null ? undefined : extraUsage.used_credits / 100;
  const limit = extraUsage.monthly_limit == null ? undefined : extraUsage.monthly_limit / 100;
  if (used == null && limit == null) return [];
  return [
    {
      id: "extra_usage_monthly",
      label: "Extra usage",
      shortLabel: "extra",
      used,
      remaining: used != null && limit != null ? Math.max(0, limit - used) : undefined,
      limit,
      unit: "usd",
      tone: toneFromUsedPct(used != null && limit != null && limit > 0 ? (used / limit) * 100 : null),
    },
  ];
}

function claudeExtraUsageDetails(extraUsage: ClaudeUsageResponse["extra_usage"]): UsageDetail[] {
  if (extraUsage?.is_enabled === undefined) return [];
  return [{ id: "extra_usage", label: "Extra usage", value: extraUsage.is_enabled ? "Enabled" : "Disabled" }];
}

/** Maps `https://api.anthropic.com/api/oauth/usage` to Paseo's `UsageReport`. */
export function parseClaudeOAuthUsage(
  rawJson: unknown,
  meta: { subscriptionType?: string | null; rateLimitTier?: string | null } = {},
): UsageReport {
  const parsed = claudeUsageResponseSchema.safeParse(rawJson);
  if (!parsed.success) return { status: "error", error: "Claude usage response was malformed." };
  const resp = parsed.data;
  const windows: PaseoUsageWindow[] = [];

  if (resp.five_hour) {
    windows.push(
      windowFromUsedPct({
        id: "five_hour",
        label: "Session",
        shortLabel: "5h",
        summary: true,
        utilizationPct: resp.five_hour.utilization,
        durationSeconds: 18_000,
        resetsAt: resp.five_hour.resets_at ?? null,
        tone: toneFromUsedPct(resp.five_hour.utilization),
      }),
    );
  }
  if (resp.seven_day) {
    windows.push(
      windowFromUsedPct({
        id: "weekly",
        label: "Weekly",
        shortLabel: "wk",
        summary: true,
        utilizationPct: resp.seven_day.utilization,
        durationSeconds: 604_800,
        resetsAt: resp.seven_day.resets_at ?? null,
        tone: toneFromUsedPct(resp.seven_day.utilization),
      }),
    );
  }

  const legacyScoped: ScopedLimit[] = [];
  for (const spec of LEGACY_CLAUDE_SCOPED) {
    const window = resp[spec.field];
    if (window) {
      legacyScoped.push({
        dimension: "model",
        id: null,
        name: spec.name,
        usedPct: window.utilization,
        resetsAt: window.resets_at ?? null,
      });
    }
  }
  const taken = new Set<string>();
  for (const limit of reconcileScopedLimits(legacyScoped, parseClaudeScopedLimits(resp.limits))) {
    const id = uniqueWindowId(`weekly_${limit.dimension}_${limit.id ?? normalizeScopedName(limit.name)}`, taken);
    taken.add(id);
    windows.push(
      windowFromUsedPct({
        id,
        label: `Weekly \u00b7 ${limit.name}`,
        shortLabel: `wk ${limit.name}`,
        utilizationPct: limit.usedPct,
        durationSeconds: 604_800,
        resetsAt: limit.resetsAt,
        tone: toneFromUsedPct(limit.usedPct),
      }),
    );
  }

  if (windows.length === 0 && resp.extra_usage && resp.extra_usage.is_enabled !== false) {
    const usedPct = usedPctOf(resp.extra_usage.used_credits, resp.extra_usage.monthly_limit);
    if (usedPct !== null) {
      windows.push(
        windowFromUsedPct({
          id: "extra_usage_monthly",
          label: "Monthly spend",
          shortLabel: "mo",
          summary: true,
          utilizationPct: usedPct,
          resetsAt: null,
          tone: toneFromUsedPct(usedPct),
        }),
      );
    }
  }

  const planLabel = claudePlanLabel(meta.subscriptionType, meta.rateLimitTier) ?? undefined;
  return {
    status: "available",
    ...(planLabel ? { planLabel } : {}),
    windows,
    balances: claudeExtraUsageBalances(resp.extra_usage),
    details: claudeExtraUsageDetails(resp.extra_usage),
  };
}

// --- Codex auth metadata & WHAM usage ---

export type CodexAuthMetadata =
  | { kind: "api_key" }
  | { kind: "unauthenticated" }
  | {
      kind: "oauth";
      accessToken: string;
      accountId: string | null;
      email: string | null;
      planType: string | null;
      isFedramp: boolean;
      expiresAtMs: number | null;
      expired: boolean;
    };

function emailClaim(payload: JsonRecord | null): string | null {
  if (payload === null) return null;
  const profile = payload[OPENAI_PROFILE_CLAIM];
  const profileEmail = isRecord(profile) ? nonEmptyString(profile.email) : null;
  return profileEmail ?? nonEmptyString(payload.email);
}

function authClaim(payload: JsonRecord | null): JsonRecord {
  const claim = payload?.[OPENAI_AUTH_CLAIM];
  return isRecord(claim) ? claim : {};
}

/** Reads `auth.json` in memory. Tokens stay inside the returned accessToken field only. */
export function parseCodexAuthMetadata(rawAuthJson: string, nowMs: number = Date.now()): CodexAuthMetadata {
  let auth: unknown;
  try {
    auth = JSON.parse(rawAuthJson);
  } catch {
    return { kind: "unauthenticated" };
  }
  if (!isRecord(auth)) return { kind: "unauthenticated" };

  const tokens = isRecord(auth.tokens) ? auth.tokens : null;
  const accessToken = nonEmptyString(tokens?.access_token);
  if (tokens === null || accessToken === null) {
    return nonEmptyString(auth.OPENAI_API_KEY) !== null ? { kind: "api_key" } : { kind: "unauthenticated" };
  }

  const accessPayload = decodeJwtPayload(accessToken);
  const idToken = nonEmptyString(tokens.id_token);
  const idPayload = idToken === null ? null : decodeJwtPayload(idToken);
  const accessAuth = authClaim(accessPayload);
  const idAuth = authClaim(idPayload);
  const expSeconds = accessPayload?.exp;
  const expiresAtMs = typeof expSeconds === "number" ? expSeconds * 1000 : null;

  return {
    kind: "oauth",
    accessToken,
    accountId:
      nonEmptyString(tokens.account_id) ??
      nonEmptyString(accessAuth.chatgpt_account_id) ??
      nonEmptyString(idAuth.chatgpt_account_id),
    email: emailClaim(accessPayload) ?? emailClaim(idPayload),
    planType: nonEmptyString(accessAuth.chatgpt_plan_type) ?? nonEmptyString(idAuth.chatgpt_plan_type),
    isFedramp: accessAuth.chatgpt_account_is_fedramp === true || idAuth.chatgpt_account_is_fedramp === true,
    expiresAtMs,
    expired: expiresAtMs !== null && expiresAtMs <= nowMs,
  };
}

const CODEX_PLAN_LABELS: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  team: "Team",
  business: "Business",
  education: "Education",
  edu: "Education",
  enterprise: "Enterprise",
};

export function codexPlanLabel(planType: string | null): string | null {
  if (planType === null) return null;
  return CODEX_PLAN_LABELS[planType] ?? planType.charAt(0).toUpperCase() + planType.slice(1);
}

const optionalNumber = z.preprocess(
  (value) => (typeof value === "number" || (typeof value === "string" && value.trim() !== "") ? value : undefined),
  z.coerce.number().finite().optional(),
);

const codexWindowSchema = z.object({
  used_percent: optionalNumber,
  reset_at: optionalNumber,
  limit_window_seconds: optionalNumber,
});

const codexWhamResponseSchema = z.object({
  plan_type: z.string().nullish(),
  rate_limit: z
    .object({
      primary_window: codexWindowSchema.nullish(),
      secondary_window: codexWindowSchema.nullish(),
    })
    .nullish(),
  credits: z.object({ balance: optionalNumber }).nullish(),
});

/** Maps `https://chatgpt.com/backend-api/wham/usage` to Paseo's `UsageReport`. */
export function parseCodexWhamUsageReport(
  rawJson: unknown,
  meta: { planType: string | null } = { planType: null },
): UsageReport {
  const parsed = codexWhamResponseSchema.safeParse(rawJson);
  if (!parsed.success) return { status: "error", error: "Codex usage response was malformed." };
  const usage = parsed.data;
  const windows: PaseoUsageWindow[] = (["primary_window", "secondary_window"] as const).flatMap((slot) => {
    const value = usage.rate_limit?.[slot];
    if (!value) return [];
    const primary = slot === "primary_window";
    return [
      windowFromReportedDuration({
        durationSeconds: value.limit_window_seconds ?? null,
        unknown: {
          id: primary ? "unknown_primary" : "unknown_secondary",
          label: primary ? "Primary limit" : "Secondary limit",
          shortLabel: "",
        },
        summary: true,
        utilizationPct: value.used_percent,
        resetsAt: value.reset_at != null ? new Date(value.reset_at * 1000).toISOString() : null,
        tone: toneFromUsedPct(value.used_percent),
      }),
    ];
  });
  const balance = usage.credits?.balance;
  const planLabel = codexPlanLabel(usage.plan_type ?? meta.planType) ?? undefined;
  return {
    status: "available",
    ...(planLabel ? { planLabel } : {}),
    windows,
    balances:
      balance == null
        ? []
        : [
            {
              id: "credits",
              label: "Credits",
              shortLabel: "cr",
              remaining: balance,
              unit: "credits",
              tone: balanceToneFromRemaining(balance),
            },
          ],
    details: [],
  };
}

// --- Antigravity usage ---

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

function unavailable(message: string): UsagePayload {
  return { status: "error", message, accountEmail: null, planLabel: null };
}

const antigravityUsageSchema = z.object({
  status: z.literal("SUCCESS"),
  command: z.object({
    name: z.literal("usage"),
    data: z.object({
      groups: z
        .array(
          z.object({
            name: z.string().min(1),
            buckets: z
              .array(
                z.object({
                  name: z.string().min(1),
                  window: z.string().min(1),
                  remaining_fraction: z.number().min(0).max(1),
                  reset_time: z.string().nullish(),
                }),
              )
              .min(1),
          }),
        )
        .min(1),
    }),
  }),
});

/** Maps `agy usage --json`, matching BB's provider-acp parser. */
export function parseAntigravityUsageJson(stdout: string): UsagePayload {
  let json: unknown;
  try {
    json = JSON.parse(stdout);
  } catch {
    return unavailable("Antigravity returned invalid usage information.");
  }
  const parsed = antigravityUsageSchema.safeParse(json);
  if (!parsed.success) return unavailable("Antigravity returned invalid usage information.");

  const windows = parsed.data.command.data.groups.flatMap((group) =>
    group.buckets.map((bucket): UsageWindow => {
      const resetMs = bucket.reset_time ? Date.parse(bucket.reset_time) : Number.NaN;
      return {
        kind: bucket.window === "5h" ? "five-hour" : bucket.window === "weekly" ? "weekly" : "custom",
        id: `${slug(bucket.window)}-${slug(group.name)}-${slug(bucket.name)}`,
        label: `${group.name}: ${bucket.name.replace(/\s+remaining$/iu, "")}`,
        usedPercent: Math.round((1 - bucket.remaining_fraction) * 10_000) / 100,
        resetsAt: Number.isNaN(resetMs) || resetMs <= 0 ? null : new Date(resetMs).toISOString(),
        model: group.name.replace(/\s+models$/iu, ""),
      };
    }),
  );

  return { status: "ok", accountEmail: null, planLabel: null, windows };
}
