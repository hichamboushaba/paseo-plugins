import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatRelativeTime, MINUTE_MS } from "./time.js";

const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);

describe("formatRelativeTime", () => {
  it("returns null for invalid, zero, or negative timestamps", () => {
    assert.equal(formatRelativeTime(0, NOW), null);
    assert.equal(formatRelativeTime(-1000, NOW), null);
    assert.equal(formatRelativeTime(Number.NaN, NOW), null);
    assert.equal(formatRelativeTime(Number.POSITIVE_INFINITY, NOW), null);
    assert.equal(formatRelativeTime(Number.NEGATIVE_INFINITY, NOW), null);
  });

  it("formats timestamps under one minute (and future timestamps) as now", () => {
    assert.equal(formatRelativeTime(NOW, NOW), "now");
    assert.equal(formatRelativeTime(NOW - 59_999, NOW), "now");
    assert.equal(formatRelativeTime(NOW + 30_000, NOW), "now");
  });

  it("formats minutes", () => {
    assert.equal(formatRelativeTime(NOW - MINUTE_MS, NOW), "1m");
    assert.equal(formatRelativeTime(NOW - 59 * MINUTE_MS - 59_000, NOW), "59m");
  });

  it("formats hours", () => {
    assert.equal(formatRelativeTime(NOW - HOUR_MS, NOW), "1h");
    assert.equal(formatRelativeTime(NOW - 23 * HOUR_MS - 59 * MINUTE_MS, NOW), "23h");
  });

  it("formats days", () => {
    assert.equal(formatRelativeTime(NOW - DAY_MS, NOW), "1d");
    assert.equal(formatRelativeTime(NOW - 6 * DAY_MS - 23 * HOUR_MS, NOW), "6d");
  });

  it("formats weeks", () => {
    assert.equal(formatRelativeTime(NOW - 7 * DAY_MS, NOW), "1w");
    assert.equal(formatRelativeTime(NOW - 29 * DAY_MS, NOW), "4w");
  });

  it("formats timestamps 30 days or older as a short month/day date", () => {
    const older = NOW - 30 * DAY_MS;
    const expected = new Date(older).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    assert.equal(formatRelativeTime(older, NOW), expected);
    assert.ok(expected.length > 0 && !expected.includes("ago"));
  });
});
