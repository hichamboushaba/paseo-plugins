import assert from "node:assert/strict";
import { test } from "node:test";
import { isUsageLimitError } from "./usage-limit.js";

test("isUsageLimitError recognizes the limit messages the providers send", () => {
  assert.equal(isUsageLimitError({ message: "You've hit your 5-hour limit · resets 11:30pm" }), true);
  assert.equal(isUsageLimitError({ message: "You've hit your session limit" }), true);
  assert.equal(isUsageLimitError({ message: "You’ve hit your weekly limit" }), true);
  assert.equal(isUsageLimitError({ message: "You've hit your usage limit" }), true);
  assert.equal(isUsageLimitError({ message: "You've hit your limit" }), true);
  assert.equal(isUsageLimitError({ message: "You've hit your Claude Max usage limit" }), true);
  assert.equal(isUsageLimitError({ message: "Turn failed: usageLimitExceeded" }), true);
  assert.equal(
    isUsageLimitError({ message: "5-hour third-party usage limit reached. Switch to Gemini models or wait" }),
    true,
  );
});

test("isUsageLimitError recognizes the usageLimitExceeded code, whatever the message", () => {
  assert.equal(isUsageLimitError({ message: "Request failed", code: "usageLimitExceeded" }), true);
});

test("isUsageLimitError recognizes RESOURCE_EXHAUSTED unless it asks to retry or mentions a rate limit", () => {
  assert.equal(isUsageLimitError({ message: "RESOURCE_EXHAUSTED: quota used up" }), true);
  assert.equal(isUsageLimitError({ message: "quota exceeded", code: "RESOURCE_EXHAUSTED" }), true);
  assert.equal(isUsageLimitError({ message: "RESOURCE_EXHAUSTED: please retry in 30s" }), false);
  assert.equal(isUsageLimitError({ message: "RESOURCE_EXHAUSTED: rate limit exceeded" }), false);
});

test("isUsageLimitError ignores context, rate, overload, and output-token errors", () => {
  assert.equal(isUsageLimitError({ message: "This request exceeds the context limit" }), false);
  assert.equal(isUsageLimitError({ message: "rate limited, retrying" }), false);
  assert.equal(isUsageLimitError({ message: "API Error: 529 overloaded" }), false);
  assert.equal(isUsageLimitError({ message: "Reached the maximum output token limit" }), false);
});
