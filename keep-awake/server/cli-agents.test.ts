import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseAgentSnapshot,
  parseRunningAgentIds,
  resolveCliCommand,
  snapshotFromEntries,
} from "./cli-agents.js";

test("resolveCliCommand prefers PASEO_CLI and passes PASEO_HOME through", () => {
  const { command, args } = resolveCliCommand({ PASEO_CLI: "/opt/paseo", PASEO_HOME: "/h" });
  assert.equal(command, "/opt/paseo");
  assert.deepEqual(args, ["agent", "ls", "-g", "--json", "--home", "/h"]);
});

test("resolveCliCommand falls back to the PATH binary when PASEO_CLI is unset", () => {
  const { command, args } = resolveCliCommand({});
  assert.equal(command, "paseo");
  assert.deepEqual(args, ["agent", "ls", "-g", "--json"]);
});

test("resolveCliCommand treats an empty PASEO_CLI or PASEO_HOME as unset", () => {
  const { command, args } = resolveCliCommand({ PASEO_CLI: "", PASEO_HOME: "" });
  assert.equal(command, "paseo");
  assert.deepEqual(args, ["agent", "ls", "-g", "--json"]);
});

test("parseRunningAgentIds returns only running agent ids", () => {
  const stdout = JSON.stringify([
    { id: "a", status: "running" },
    { id: "b", status: "idle" },
    { id: "c", status: "running" },
  ]);
  assert.deepEqual(parseRunningAgentIds(stdout), ["a", "c"]);
});

test("parseRunningAgentIds skips entries with a missing or non-string id", () => {
  const stdout = JSON.stringify([{ status: "running" }, { id: 7, status: "running" }]);
  assert.deepEqual(parseRunningAgentIds(stdout), []);
});

test("parseRunningAgentIds skips a running entry with an empty id", () => {
  assert.deepEqual(parseRunningAgentIds(JSON.stringify([{ id: "", status: "running" }])), []);
});

test("parseRunningAgentIds skips array entries that are not objects", () => {
  const stdout = JSON.stringify([null, "running", 3, { id: "a", status: "running" }]);
  assert.deepEqual(parseRunningAgentIds(stdout), ["a"]);
});

test("parseRunningAgentIds returns null for invalid JSON", () => {
  assert.equal(parseRunningAgentIds("not json"), null);
});

test("parseRunningAgentIds returns null when the payload is not an array", () => {
  assert.equal(parseRunningAgentIds(JSON.stringify({ agents: [] })), null);
});

test("parseAgentSnapshot counts non-heartbeat background work and skips archived agents", () => {
  const stdout = JSON.stringify([
    { id: "a", status: "idle", backgroundWork: { count: 3, runningCount: 2, heartbeatCount: 1 } },
    { id: "b", status: "running", backgroundWork: { count: 1, heartbeatCount: 1 } },
    { id: "c", status: "idle", archivedAt: "2026-01-01T00:00:00.000Z", backgroundWork: { count: 2 } },
    { id: "d", status: "idle" },
  ]);
  const snapshot = parseAgentSnapshot(stdout);
  assert.deepEqual(snapshot?.runningIds, ["b"]);
  assert.equal(snapshot?.backgroundWork.get("a"), 2);
  assert.equal(snapshot?.backgroundWork.get("b"), 0);
  assert.equal(snapshot?.backgroundWork.has("c"), false);
  assert.equal(snapshot?.backgroundWork.get("d"), 0);
});

test("snapshotFromEntries excludes closed agents from background work", () => {
  const snapshot = snapshotFromEntries([
    { id: "a", status: "closed", backgroundWork: { count: 2 } },
    { id: "b", status: "idle", backgroundWork: { count: 1 } },
  ]);
  assert.deepEqual(snapshot.runningIds, []);
  assert.equal(snapshot.backgroundWork.has("a"), false);
  assert.equal(snapshot.backgroundWork.get("b"), 1);
});
