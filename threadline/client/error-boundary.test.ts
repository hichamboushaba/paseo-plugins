import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createClientErrorLogger } from "../server/error-report.js";
import {
  ERROR_COMPONENT_STACK_MAX,
  ERROR_MESSAGE_MAX,
  ERROR_STACK_MAX,
  reportClientErrorInputSchema,
} from "../shared/error-report.js";
import { buildClientErrorReport } from "./error-report.js";

describe("client error reporting", () => {
  it("builds a valid truncated report from an Error instance", () => {
    const err = new TypeError("x".repeat(ERROR_MESSAGE_MAX + 50));
    err.stack = "s".repeat(ERROR_STACK_MAX + 50);

    const report = buildClientErrorReport({
      surface: "threadline",
      error: err,
      componentStack: "c".repeat(ERROR_COMPONENT_STACK_MAX + 50),
      platform: "android",
      osVersion: 35,
      compact: true,
      timestamp: "2026-12-20T18:35:00.000Z",
    });

    assert.equal(report.name, "TypeError");
    assert.equal(report.message.length, ERROR_MESSAGE_MAX);
    assert.equal(report.stack?.length, ERROR_STACK_MAX);
    assert.equal(report.componentStack?.length, ERROR_COMPONENT_STACK_MAX);
    assert.equal(report.osVersion, "35");
    assert.equal(report.compact, true);
    assert.doesNotThrow(() => reportClientErrorInputSchema.parse(report));
  });

  it("handles non-Error thrown values cleanly", () => {
    const report = buildClientErrorReport({
      surface: "threadline",
      error: "boom",
      platform: "ios",
      osVersion: "19.0",
      compact: true,
      timestamp: "2026-12-20T18:35:00.000Z",
    });

    assert.equal(report.name, "Error");
    assert.equal(report.message, "boom");
    assert.equal(report.stack, null);
    assert.equal(report.componentStack, null);
  });

  it("logs formatted reports and rate-limits bursts", () => {
    const lines: string[] = [];
    const handle = createClientErrorLogger((msg) => lines.push(msg));
    const sample = buildClientErrorReport({
      surface: "threadline",
      error: new Error("Cannot read properties of null (reading 'key')"),
      componentStack: "at ThreadlineView",
      platform: "android",
      osVersion: 35,
      compact: true,
      timestamp: "2026-12-20T18:35:00.000Z",
    });

    for (let i = 0; i < 12; i += 1) {
      const result = handle(sample);
      assert.equal(result.logged, i < 10);
    }

    assert.equal(lines.length, 10);
    assert.match(lines[0], /\[client-error\] surface=threadline platform=android os=35 compact=true/);
    assert.match(lines[0], /Error: Cannot read properties of null \(reading 'key'\)/);
    assert.match(lines[0], /componentStack:\nat ThreadlineView/);
  });
});
