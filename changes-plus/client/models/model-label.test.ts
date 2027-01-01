import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatThinkingFallback,
  type ProviderEntryLike,
  resolveFallbackAgentModel,
  resolveModelDisplay,
} from "./model-label.js";

const PROVIDERS: ProviderEntryLike[] = [
  {
    provider: "claude",
    status: "ready",
    enabled: true,
    label: "Claude",
    models: [
      {
        id: "claude-opus-4-6",
        label: "Opus 4.6",
        aliases: ["opus"],
        isDefault: true,
        defaultThinkingOptionId: "medium",
        thinkingOptions: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
        ],
      },
      {
        id: "claude-haiku-4-5",
        label: "Haiku 4.5",
      },
    ],
  },
];

test("resolveModelDisplay uses catalog labels for model and thinking option", () => {
  assert.deepEqual(
    resolveModelDisplay(PROVIDERS, { provider: "claude", model: "claude-opus-4-6", thinking: "high" }),
    { provider: "claude", modelLabel: "Opus 4.6", thinkingLabel: "High" },
  );
  assert.deepEqual(
    resolveModelDisplay(PROVIDERS, { provider: "claude", model: "opus", thinking: null }),
    { provider: "claude", modelLabel: "Opus 4.6", thinkingLabel: "Medium" },
  );
});

test("resolveModelDisplay omits thinking when model has no thinking options and none was set", () => {
  assert.deepEqual(
    resolveModelDisplay(PROVIDERS, { provider: "claude", model: "claude-haiku-4-5", thinking: null }),
    { provider: "claude", modelLabel: "Haiku 4.5", thinkingLabel: null },
  );
});

test("resolveModelDisplay falls back cleanly when provider snapshot is missing or unknown", () => {
  assert.deepEqual(
    resolveModelDisplay([], { provider: "codex", model: "gpt-5.4", thinking: "xhigh" }),
    { provider: "codex", modelLabel: "gpt-5.4", thinkingLabel: "XHigh" },
  );
  assert.equal(formatThinkingFallback("very_high"), "Very High");
});

test("resolveFallbackAgentModel prefers agent snapshot and falls back to first ready provider", () => {
  assert.deepEqual(
    resolveFallbackAgentModel(PROVIDERS, { provider: "claude", model: "claude-opus-4-6", thinkingOptionId: "low" }),
    { provider: "claude", modelLabel: "Opus 4.6", thinkingLabel: "Low" },
  );
  assert.deepEqual(resolveFallbackAgentModel(PROVIDERS, null), {
    provider: "claude",
    modelLabel: "Opus 4.6",
    thinkingLabel: "Medium",
  });
  assert.equal(resolveFallbackAgentModel([], null), null);
});
