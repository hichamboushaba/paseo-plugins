import assert from "node:assert/strict";
import { test } from "node:test";
import type { ThreadView } from "../../shared/contracts.js";
import {
  buildHandoff,
  type ChatEntry,
  type ChatMessage,
  groupTimeline,
  reasoningPreview,
  toolGroupBreakdown,
  toMessages,
} from "./chat.js";

function makeThreadView(overrides: Partial<ThreadView> = {}): ThreadView {
  return {
    id: "t1",
    workspaceId: "ws1",
    agentId: "agent1",
    provider: "test",
    model: "model",
    thinking: null,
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

test("toMessages maps user, assistant, reasoning, tool, error, and notice entries", () => {
  const entries: ChatEntry[] = [
    user(1, "hello"),
    { seqStart: 2, item: { type: "reasoning", text: "Let me check the file first." } },
    { seqStart: 3, item: { type: "reasoning", text: "   " } },
    {
      seqStart: 4,
      item: {
        type: "tool_call",
        callId: "c1",
        name: "shell",
        detail: { type: "shell", command: "npm test", output: "ok", exitCode: 1 },
        status: "failed",
        error: { message: "Exited with code 1" },
      },
    },
    {
      seqStart: 5,
      item: {
        type: "tool_call",
        callId: "c2",
        name: "read_file",
        detail: { type: "read", filePath: "src/a.ts", offset: 10, limit: 20, content: "const x = 1;" },
        status: "running",
        error: null,
      },
    },
    { seqStart: 6, item: { type: "error", message: "Rate limited" } },
    { seqStart: 7, item: { type: "notification", level: "warning", message: "Context trimmed" } },
    { seqStart: 8, item: { type: "todo", items: [{ text: "do it", completed: false }] } },
    assistant(9, "hi there"),
  ];

  const messages = toMessages(entries);
  assert.deepEqual(messages, [
    { kind: "user", key: "entry:1", text: "hello" },
    { kind: "reasoning", key: "entry:2", text: "Let me check the file first." },
    {
      kind: "tool",
      key: "entry:4",
      toolKind: "shell",
      verb: "Shell",
      target: "npm test",
      meta: "exit 1",
      status: "failed",
      sections: [
        { label: "Command", text: "npm test", mono: true },
        { label: "Output (exit 1)", text: "ok", mono: true },
      ],
      errorText: "Exited with code 1",
    },
    {
      kind: "tool",
      key: "entry:5",
      toolKind: "read",
      verb: "Read",
      target: "src/a.ts",
      meta: "L10–29",
      status: "running",
      sections: [
        { label: "File", text: "src/a.ts", mono: true },
        { label: "Content", text: "const x = 1;", mono: true },
      ],
      errorText: null,
    },
    { kind: "error", key: "entry:6", text: "Rate limited" },
    { kind: "notice", key: "entry:7", level: "warning", text: "Context trimmed" },
    { kind: "assistant", key: "entry:9", text: "hi there" },
  ]);
});

test("groupTimeline merges consecutive tool calls and keeps separate runs apart", () => {
  const messages = toMessages([
    user(1, "check"),
    {
      seqStart: 2,
      item: {
        type: "tool_call",
        callId: "c1",
        name: "read",
        detail: { type: "read", filePath: "a.ts" },
        status: "completed",
        error: null,
      },
    },
    {
      seqStart: 3,
      item: {
        type: "tool_call",
        callId: "c2",
        name: "search",
        detail: { type: "search", query: "foo", toolName: "grep", numMatches: 3 },
        status: "completed",
        error: null,
      },
    },
    { seqStart: 4, item: { type: "reasoning", text: "Found it" } },
    {
      seqStart: 5,
      item: {
        type: "tool_call",
        callId: "c3",
        name: "search_main_chat",
        detail: { type: "unknown", input: { query: "sidebar" }, output: { hits: 2 } },
        status: "completed",
        error: null,
      },
    },
    assistant(6, "Done"),
  ]);

  const blocks = groupTimeline(messages);
  assert.equal(blocks.length, 5);
  assert.equal(blocks[0].kind, "user");
  assert.equal(blocks[1].kind, "tool-group");
  if (blocks[1].kind === "tool-group") {
    assert.equal(blocks[1].tools.length, 2);
    assert.equal(toolGroupBreakdown(blocks[1].tools), "1 read, 1 search");
  }
  assert.equal(blocks[2].kind, "reasoning");
  assert.equal(blocks[3].kind, "tool-group");
  if (blocks[3].kind === "tool-group") {
    assert.equal(blocks[3].tools[0].verb, "search_main_chat");
    assert.equal(blocks[3].tools[0].target, "sidebar");
  }
  assert.equal(blocks[4].kind, "assistant");
});

test("reasoningPreview returns the last non-empty stripped line", () => {
  assert.equal(reasoningPreview("**Checking types**\n\n> Looking at panel.tsx\n"), "Looking at panel.tsx");
  assert.equal(reasoningPreview("   \n  "), "");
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
