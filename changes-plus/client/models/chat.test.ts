import { test } from "node:test";
import assert from "node:assert/strict";
import type { ThreadView } from "../../shared/contracts.js";
import { buildHandoff, toMessages } from "./chat.js";
import type { ChatEntry, ChatMessage } from "./chat.js";

function makeThreadView(overrides: Partial<ThreadView> = {}): ThreadView {
  return {
    id: "t1",
    workspaceId: "ws1",
    agentId: "agent1",
    provider: "test",
    model: "model",
    title: "Review the change",
    status: "open",
    mode: "ask",
    anchor: {
      scope: { kind: "uncommitted" },
      path: "src/a.ts",
      side: "new",
      startLine: 10,
      endLine: 12,
      lines: ["one", "two", "three", "four", "five", "six", "seven"],
      contextBefore: [],
      contextAfter: [],
      originalHunk: { oldStart: 10, oldCount: 3, newStart: 10, newCount: 3, lines: [] },
    },
    mainAgentId: null,
    createdAt: "2026-01-01T00:00:00Z",
    agentStatus: "idle",
    askEnforced: false,
    syncedTurns: 0,
    turnsBehind: 0,
    refreshQueued: false,
    lastEdit: null,
    ...overrides,
  };
}

function user(seqStart: number, text: string): ChatEntry {
  return { seqStart, item: { type: "user_message", text } };
}
function assistant(seqStart: number, text: string): ChatEntry {
  return { seqStart, item: { type: "assistant_message", text } };
}

test("toMessages maps user, assistant and tool entries", () => {
  const entries: ChatEntry[] = [
    user(1, "hello"),
    assistant(2, "hi there"),
    {
      seqStart: 3,
      item: {
        type: "tool_call",
        callId: "c1",
        name: "shell",
        detail: { type: "shell", command: "npm test" },
        status: "completed",
        error: null,
      },
    },
    {
      seqStart: 4,
      item: {
        type: "tool_call",
        callId: "c2",
        name: "read_file",
        detail: { type: "read", filePath: "src/a.ts" },
        status: "running",
        error: null,
      },
    },
  ];
  assert.deepEqual(toMessages(entries), [
    { kind: "user", key: "entry:1", text: "hello" },
    { kind: "assistant", key: "entry:2", text: "hi there" },
    { kind: "tool", key: "entry:3", label: "npm test", status: "completed" },
    { kind: "tool", key: "entry:4", label: "src/a.ts", status: "running" },
  ]);
});

test("toMessages skips reasoning and other non-chat items", () => {
  const entries: ChatEntry[] = [
    { seqStart: 1, item: { type: "reasoning", text: "thinking" } },
    user(2, "question"),
    { seqStart: 3, item: { type: "todo", items: [{ text: "do it", completed: false }] } },
  ];
  assert.deepEqual(toMessages(entries), [{ kind: "user", key: "entry:2", text: "question" }]);
});

test("note handoff uses anchor header and last user message", () => {
  const messages: ChatMessage[] = toMessages([user(1, "first"), assistant(2, "answer"), user(3, "last one")]);
  const result = buildHandoff(makeThreadView(), messages, "note");
  assert.equal(result, "From an inline diff review thread on src/a.ts (L10–L12):\nlast one");
});

test("note handoff falls back to title when there is no user message", () => {
  const result = buildHandoff(makeThreadView(), toMessages([assistant(1, "answer")]), "note");
  assert.equal(result, "From an inline diff review thread on src/a.ts (L10–L12):\nReview the change");
});

test("summary handoff includes header, quoted lines, first question, last answer and edits", () => {
  const thread = makeThreadView({
    lastEdit: {
      files: [{ path: "src/a.ts", additions: 2, deletions: 1 }],
      undone: false,
      undoBlocked: null,
    },
  });
  const messages: ChatMessage[] = toMessages([
    user(1, "first question"),
    assistant(2, "first answer"),
    assistant(3, "last answer"),
  ]);
  const result = buildHandoff(thread, messages, "summary");
  assert.equal(result.startsWith("From an inline diff review thread on src/a.ts (L10–L12):"), true);
  assert.equal(result.includes("> one"), true);
  assert.equal(result.includes("> six"), true);
  assert.equal(result.includes("> seven"), false);
  assert.equal(result.includes("Question: first question"), true);
  assert.equal(result.includes("Answer: last answer"), true);
  assert.equal(result.includes("Edited files: src/a.ts"), true);
});

test("summary omits undone edits and handles missing messages", () => {
  const thread = makeThreadView({
    lastEdit: {
      files: [{ path: "src/a.ts", additions: 1, deletions: 0 }],
      undone: true,
      undoBlocked: null,
    },
  });
  const result = buildHandoff(thread, [], "summary");
  assert.equal(result.includes("Edited files"), false);
  assert.equal(result.includes("Question:"), false);
});

test("handoff is truncated to at most 1500 characters", () => {
  const longText = "x".repeat(2000);
  const messages: ChatMessage[] = toMessages([user(1, longText)]);
  const result = buildHandoff(makeThreadView(), messages, "note");
  assert.equal(result.length, 1500);
  assert.equal(result.endsWith("…"), true);
});
