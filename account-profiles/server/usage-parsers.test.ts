import assert from "node:assert/strict";
import test from "node:test";
import {
  claudePlanLabel,
  codexPlanLabel,
  decodeJwtPayload,
  parseAntigravityUsageJson,
  parseClaudeCredentials,
  parseClaudeOAuthUsage,
  parseCodexAuthMetadata,
  parseCodexWhamUsageReport,
  parseRetryAfterMs,
} from "./usage-parsers.js";

function jwt(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "none" })}.${encode(payload)}.sig`;
}

test("decodeJwtPayload reads claims and returns null for anything that is not a three-part JWT", () => {
  assert.deepEqual(decodeJwtPayload(jwt({ exp: 5 })), { exp: 5 });
  assert.equal(decodeJwtPayload("only.two"), null);
  assert.equal(decodeJwtPayload("a.%%%.c"), null);
});

test("parseClaudeCredentials reads OAuth token, plan metadata, and expiry", () => {
  const raw = JSON.stringify({
    claudeAiOauth: {
      accessToken: "sk-ant-oat-test",
      expiresAt: 10_000,
      subscriptionType: "max",
      rateLimitTier: "default_claude_max_20x",
    },
  });
  const active = parseClaudeCredentials(raw, 5_000);
  assert.deepEqual(active, {
    accessToken: "sk-ant-oat-test",
    expiresAtMs: 10_000,
    expired: false,
    subscriptionType: "max",
    rateLimitTier: "default_claude_max_20x",
  });
  assert.equal(parseClaudeCredentials(raw, 10_000)?.expired, true);
  assert.equal(parseClaudeCredentials(JSON.stringify({ claudeAiOauth: {} }), 5_000), null);
  assert.equal(parseClaudeCredentials("{broken", 5_000), null);
});

test("claudePlanLabel formats subscription type and multiplier tier", () => {
  assert.equal(claudePlanLabel("max", "default_claude_max_20x"), "Max 20x");
  assert.equal(claudePlanLabel("pro", null), "Pro");
  assert.equal(claudePlanLabel("team", "standard_tier"), "Team");
  assert.equal(claudePlanLabel(null, "default_claude_max_5x"), null);
});

test("parseRetryAfterMs handles seconds, HTTP dates, clamping, and defaults", () => {
  const now = Date.UTC(2026, 11, 19, 12, 0, 0);
  assert.equal(parseRetryAfterMs(null, now), 300_000);
  assert.equal(parseRetryAfterMs("invalid", now), 300_000);
  assert.equal(parseRetryAfterMs("10", now), 60_000);
  assert.equal(parseRetryAfterMs("180", now), 180_000);
  assert.equal(parseRetryAfterMs("99999", now), 3_600_000);
  assert.equal(parseRetryAfterMs(new Date(now + 120_000).toUTCString(), now), 120_000);
  assert.equal(parseRetryAfterMs(new Date(now - 5_000).toUTCString(), now), 60_000);
});

test("parseClaudeOAuthUsage maps unscoped, reconciled scoped, and extra usage fields", () => {
  const report = parseClaudeOAuthUsage(
    {
      five_hour: { utilization: 25, resets_at: "2026-12-19T15:00:00Z" },
      seven_day: { utilization: 72, resets_at: "2026-12-24T00:00:00Z" },
      seven_day_opus: { utilization: 95, resets_at: "2026-12-24T00:00:00Z" },
      limits: [
        { bad: true },
        {
          kind: "weekly_scoped",
          percent: null,
          resets_at: null,
          scope: { model: { display_name: "Opus" } },
        },
        {
          kind: "weekly_scoped",
          percent: 40,
          resets_at: "2026-12-24T00:00:00Z",
          scope: { surface: { id: "cowork", display_name: "Cowork" } },
        },
      ],
      extra_usage: { is_enabled: true, monthly_limit: 5000, used_credits: 1250, currency: "USD" },
    },
    { subscriptionType: "max", rateLimitTier: "default_claude_max_5x" },
  );
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.planLabel, "Max 5x");
  assert.deepEqual(
    report.windows.map((w) => ({ id: w.id, label: w.label, shortLabel: w.shortLabel, summary: w.summary, usedPct: w.usedPct, tone: w.tone })),
    [
      { id: "five_hour", label: "Session", shortLabel: "5h", summary: true, usedPct: 25, tone: "ok" },
      { id: "weekly", label: "Weekly", shortLabel: "wk", summary: true, usedPct: 72, tone: "warning" },
      { id: "weekly_model_opus", label: "Weekly · Opus", shortLabel: "wk Opus", summary: undefined, usedPct: 95, tone: "danger" },
      { id: "weekly_surface_cowork", label: "Weekly · Cowork", shortLabel: "wk Cowork", summary: undefined, usedPct: 40, tone: "ok" },
    ],
  );
  assert.deepEqual(report.balances, [
    { id: "extra_usage_monthly", label: "Extra usage", shortLabel: "extra", used: 12.5, remaining: 37.5, limit: 50, unit: "usd", tone: "ok" },
  ]);
  assert.deepEqual(report.details, [{ id: "extra_usage", label: "Extra usage", value: "Enabled" }]);
});

test("parseClaudeOAuthUsage falls back to extra usage window when no rate limit windows exist and errors on malformed JSON", () => {
  const report = parseClaudeOAuthUsage({
    extra_usage: { is_enabled: true, monthly_limit: 2000, used_credits: 1500, currency: "USD" },
  });
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.windows[0]?.id, "extra_usage_monthly");
  assert.equal(report.windows[0]?.usedPct, 75);
  assert.equal(report.windows[0]?.summary, true);

  assert.equal(parseClaudeOAuthUsage({ five_hour: { utilization: "nope" } }).status, "error");
});

test("parseCodexAuthMetadata reads an OAuth login's email, account, plan and expiry without exposing extra fields", () => {
  const accessToken = jwt({
    exp: 2_000,
    "https://api.openai.com/profile": { email: "dev@example.com" },
    "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: "acc-1" },
  });
  const auth = JSON.stringify({ tokens: { access_token: accessToken, id_token: jwt({}), account_id: "acc-0" } });
  const metadata = parseCodexAuthMetadata(auth, 1_000_000);
  assert.equal(metadata.kind, "oauth");
  if (metadata.kind !== "oauth") return;
  assert.equal(metadata.email, "dev@example.com");
  assert.equal(metadata.accountId, "acc-0");
  assert.equal(metadata.planType, "plus");
  assert.equal(metadata.expired, false);
  assert.equal(metadata.expiresAtMs, 2_000_000);
});

test("parseCodexAuthMetadata marks an OAuth login expired once its token has lapsed", () => {
  const auth = JSON.stringify({ tokens: { access_token: jwt({ exp: 1 }) } });
  const metadata = parseCodexAuthMetadata(auth, 5_000);
  assert.equal(metadata.kind === "oauth" && metadata.expired, true);
});

test("parseCodexAuthMetadata reports an API key, a signed-out file, and unreadable JSON distinctly", () => {
  assert.deepEqual(parseCodexAuthMetadata(JSON.stringify({ OPENAI_API_KEY: "sk-x" })), { kind: "api_key" });
  assert.deepEqual(parseCodexAuthMetadata("{}"), { kind: "unauthenticated" });
  assert.deepEqual(parseCodexAuthMetadata("{broken"), { kind: "unauthenticated" });
});

test("codexPlanLabel maps known plans and capitalizes unknown ones", () => {
  assert.equal(codexPlanLabel("edu"), "Education");
  assert.equal(codexPlanLabel("research"), "Research");
  assert.equal(codexPlanLabel(null), null);
});

test("parseCodexWhamUsageReport maps reported durations, unknown slots, credits, and plan label", () => {
  const report = parseCodexWhamUsageReport(
    {
      plan_type: "pro",
      rate_limit: {
        primary_window: { used_percent: 30, reset_at: 1_800_000_000, limit_window_seconds: 18_000 },
        secondary_window: { used_percent: 92, reset_at: 1_800_100_000, limit_window_seconds: 604_800 },
      },
      credits: { balance: 12 },
    },
    { planType: "plus" },
  );
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.equal(report.planLabel, "Pro");
  assert.deepEqual(
    report.windows.map((w) => ({ id: w.id, shortLabel: w.shortLabel, summary: w.summary, usedPct: w.usedPct, tone: w.tone })),
    [
      { id: "five_hour", shortLabel: "5h", summary: true, usedPct: 30, tone: "ok" },
      { id: "weekly", shortLabel: "wk", summary: true, usedPct: 92, tone: "danger" },
    ],
  );
  assert.equal(report.balances?.[0]?.remaining, 12);

  const fallback = parseCodexWhamUsageReport(
    { rate_limit: { primary_window: { used_percent: 10 } } },
    { planType: "plus" },
  );
  assert.equal(fallback.status, "available");
  if (fallback.status !== "available") return;
  assert.equal(fallback.planLabel, "Plus");
  assert.equal(fallback.windows[0]?.id, "unknown_primary");
  assert.equal(fallback.windows[0]?.label, "Primary limit");

  assert.equal(parseCodexWhamUsageReport("bad").status, "error");
});

test("parseAntigravityUsageJson turns remaining fractions into used percentages with stable ids", () => {
  const stdout = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [
          {
            name: "Gemini 2.5 Pro models",
            buckets: [
              { name: "Requests remaining", window: "5h", remaining_fraction: 0.25, reset_time: "2026-12-19T12:00:00Z" },
              { name: "Weekly remaining", window: "weekly", remaining_fraction: 1, reset_time: null },
              { name: "Credits", window: "monthly", remaining_fraction: 0.9, reset_time: null },
            ],
          },
        ],
      },
    },
  });
  const report = parseAntigravityUsageJson(stdout);
  assert.equal(report.status, "available");
  if (report.status !== "available") return;
  assert.deepEqual(report.windows, [
    {
      id: "5h-gemini-2-5-pro-models-requests-remaining",
      label: "Gemini 2.5 Pro models: Requests",
      shortLabel: "5h",
      summary: true,
      usedPct: 75,
      resetsAt: "2026-12-19T12:00:00.000Z",
      durationSeconds: 18_000,
      tone: "warning",
    },
    {
      id: "weekly-gemini-2-5-pro-models-weekly-remaining",
      label: "Gemini 2.5 Pro models: Weekly",
      shortLabel: "wk",
      summary: true,
      usedPct: 0,
      resetsAt: null,
      durationSeconds: 604_800,
      tone: "ok",
    },
    {
      id: "monthly-gemini-2-5-pro-models-credits",
      label: "Gemini 2.5 Pro models: Credits",
      shortLabel: undefined,
      usedPct: 10,
      resetsAt: null,
      durationSeconds: undefined,
      tone: "ok",
    },
  ]);
});

test("parseAntigravityUsageJson reports invalid output as an error rather than throwing", () => {
  assert.equal(parseAntigravityUsageJson("nope").status, "error");
  assert.equal(parseAntigravityUsageJson(JSON.stringify({ status: "FAILED" })).status, "error");
});
