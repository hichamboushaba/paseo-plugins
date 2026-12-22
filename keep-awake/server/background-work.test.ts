import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BackgroundWorkTracker,
  countNonHeartbeatItems,
  nonHeartbeatCountFromSummary,
} from "./background-work.js";

test("countNonHeartbeatItems excludes heartbeat items", () => {
  assert.equal(
    countNonHeartbeatItems([
      { id: "1", kind: "shell" },
      { id: "2", kind: "heartbeat" },
      { id: "3", kind: "monitor" },
      { id: "4", kind: "Heartbeat" },
    ]),
    2,
  );
  assert.equal(countNonHeartbeatItems([{ id: "2", kind: "heartbeat" }]), 0);
  assert.equal(countNonHeartbeatItems([]), 0);
});

test("nonHeartbeatCountFromSummary prefers runningCount and falls back to count minus heartbeats", () => {
  assert.equal(nonHeartbeatCountFromSummary(undefined), 0);
  assert.equal(nonHeartbeatCountFromSummary(null), 0);
  assert.equal(nonHeartbeatCountFromSummary({ count: 3 }), 3);
  assert.equal(nonHeartbeatCountFromSummary({ count: 3, runningCount: 2, heartbeatCount: 1 }), 2);
  assert.equal(nonHeartbeatCountFromSummary({ count: 3, heartbeatCount: 1 }), 2);
  assert.equal(nonHeartbeatCountFromSummary({ count: 1, heartbeatCount: 1 }), 0);
  assert.equal(nonHeartbeatCountFromSummary({ count: 0, runningCount: 0 }), 0);
});

test("applyUpdate tracks non-heartbeat items per agent and reports changes", () => {
  const tracker = new BackgroundWorkTracker();
  assert.equal(
    tracker.applyUpdate({
      agentId: "a",
      items: [
        { id: "1", kind: "shell" },
        { id: "2", kind: "heartbeat" },
      ],
    }),
    true,
  );
  assert.equal(tracker.holding, true);
  assert.equal(tracker.totalCount, 1);
  assert.equal(tracker.countFor("a"), 1);

  // Same effective count again: no change.
  assert.equal(
    tracker.applyUpdate({ agentId: "a", items: [{ id: "1", kind: "shell" }] }),
    false,
  );

  // Only a heartbeat left: the hold releases.
  assert.equal(
    tracker.applyUpdate({ agentId: "a", items: [{ id: "2", kind: "heartbeat" }] }),
    true,
  );
  assert.equal(tracker.holding, false);
  assert.equal(tracker.totalCount, 0);
});

test("applyUpdate keeps agents independent", () => {
  const tracker = new BackgroundWorkTracker();
  tracker.applyUpdate({ agentId: "a", items: [{ id: "1", kind: "shell" }] });
  tracker.applyUpdate({
    agentId: "b",
    items: [
      { id: "2", kind: "shell" },
      { id: "3", kind: "monitor" },
    ],
  });
  assert.equal(tracker.totalCount, 3);
  assert.deepEqual(tracker.agentIds().sort(), ["a", "b"]);

  tracker.applyUpdate({ agentId: "a", items: [] });
  assert.equal(tracker.totalCount, 2);
  assert.deepEqual(tracker.agentIds(), ["b"]);
});

test("reconcile replaces counts and drops absent agents", () => {
  const tracker = new BackgroundWorkTracker();
  tracker.applyUpdate({ agentId: "a", items: [{ id: "1", kind: "shell" }] });
  tracker.applyUpdate({ agentId: "stale", items: [{ id: "2", kind: "shell" }] });

  const changed = tracker.reconcile(new Map([["a", 2]]));
  assert.equal(changed, true);
  assert.equal(tracker.countFor("a"), 2);
  assert.equal(tracker.countFor("stale"), 0);
  assert.equal(tracker.totalCount, 2);
});

test("reconcile with skipDrops keeps absent agents and never lowers a count", () => {
  const tracker = new BackgroundWorkTracker();
  tracker.applyUpdate({
    agentId: "a",
    items: [
      { id: "1", kind: "shell" },
      { id: "2", kind: "shell" },
    ],
  });
  tracker.applyUpdate({ agentId: "fresh", items: [{ id: "3", kind: "shell" }] });

  // A stale snapshot taken before "fresh" appeared, reporting "a" with nothing running.
  tracker.reconcile(new Map([["a", 0]]), true);
  assert.equal(tracker.countFor("a"), 2);
  assert.equal(tracker.countFor("fresh"), 1);
});

test("remove and clear drop holds", () => {
  const tracker = new BackgroundWorkTracker();
  tracker.applyUpdate({ agentId: "a", items: [{ id: "1", kind: "shell" }] });
  assert.equal(tracker.remove("a"), true);
  assert.equal(tracker.remove("a"), false);
  assert.equal(tracker.holding, false);

  tracker.applyUpdate({ agentId: "a", items: [{ id: "1", kind: "shell" }] });
  tracker.clear();
  assert.equal(tracker.holding, false);
});
