import { test } from "node:test";
import assert from "node:assert/strict";
import type { ThreadView } from "../../shared/contracts.js";
import { threadsAttention, threadStatus } from "./thread-status.js";

function thread(agentStatus: ThreadView["agentStatus"], status: ThreadView["status"] = "open"): ThreadView {
  return { agentStatus, status } as ThreadView;
}

test("threadStatus shows the agent state first, then whether the thread is resolved", () => {
  assert.equal(threadStatus(thread("running", "resolved")).label, "Running");
  assert.equal(threadStatus(thread("idle", "resolved")).label, "Resolved");
  assert.equal(threadStatus(thread("idle")).label, "Open");
});

test("threadsAttention picks the most urgent open thread", () => {
  assert.equal(
    threadsAttention([thread("running"), thread("error"), thread("needs_approval")])?.label,
    "Needs approval",
  );
  assert.equal(threadsAttention([thread("running"), thread("error")])?.label, "Failed");
  assert.equal(threadsAttention([thread("idle"), thread("needs_approval", "resolved")]), null);
});
