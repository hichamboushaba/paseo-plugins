import assert from "node:assert/strict";
import { test } from "node:test";
import { buildTranscript, TRANSCRIPT_OMISSION_MARKER, wrapHandoffPrompt } from "./transcript.js";

test("buildTranscript keeps only non-empty user and assistant messages", () => {
  const result = buildTranscript([
    { item: { type: "user_message", text: "Hello" } },
    { item: { type: "reasoning", text: "internal thought" } },
    { item: { type: "tool_call", text: "shell ls" } },
    { item: { type: "assistant_message", text: "Hi there" } },
    { item: { type: "user_message", text: "   " } },
    { item: { type: "error", text: "boom" } },
    { item: { type: "notification", text: "note" } },
  ]);
  assert.equal(result, "User:\nHello\n\nAssistant:\nHi there");
});

test("buildTranscript carries a message from another chat as a user message", () => {
  const fromOtherChat = {
    type: "tool_call",
    name: "agent_message",
    agentMessage: { event: "message", sender: "agent-1", text: "Please review the diff" },
  };
  const result = buildTranscript([
    { item: fromOtherChat },
    { item: { type: "assistant_message", text: "Reviewed" } },
  ]);
  assert.equal(result, "User:\nPlease review the diff\n\nAssistant:\nReviewed");
});

test("buildTranscript returns null when there are no user or assistant messages", () => {
  assert.equal(buildTranscript([{ item: { type: "tool_call", text: "ignored" } }]), null);
  assert.equal(buildTranscript([]), null);
});

test("buildTranscript caps length keeping newest messages and marks omission", () => {
  const result = buildTranscript(
    [
      { item: { type: "user_message", text: "first message " + "a".repeat(30) } },
      { item: { type: "assistant_message", text: "second message " + "b".repeat(30) } },
      { item: { type: "user_message", text: "newest question" } },
    ],
    { maxChars: 70 },
  );
  assert.ok(result !== null);
  assert.ok(result.startsWith(TRANSCRIPT_OMISSION_MARKER));
  assert.ok(result.endsWith("User:\nnewest question"));
  assert.ok(!result.includes("first message"));
  assert.ok(result.length <= 70);
});

test("buildTranscript truncates a single oversized message from its oldest end", () => {
  const result = buildTranscript(
    [{ item: { type: "assistant_message", text: "START-" + "x".repeat(80) + "-END" } }],
    { maxChars: 60 },
  );
  assert.ok(result !== null);
  assert.ok(result.startsWith(TRANSCRIPT_OMISSION_MARKER));
  assert.ok(result.endsWith("-END"));
  assert.ok(!result.includes("START-"));
  assert.ok(result.length <= 60);
});

test("wrapHandoffPrompt wraps transcript with the source profile name", () => {
  const prompt = wrapHandoffPrompt("Personal", "User:\nHi\n\nAssistant:\nHello");
  assert.equal(
    prompt,
    [
      'Continue the work from a previous chat that ran under the "Personal" account profile.',
      "Here is its conversation so far:",
      "<previous-session>",
      "User:\nHi\n\nAssistant:\nHello",
      "</previous-session>",
      "Read it, then wait for my next message.",
    ].join("\n"),
  );
});

test("buildTranscript marks the transcript as cut when the chat has older messages that were not read", () => {
  assert.equal(
    buildTranscript([{ item: { type: "user_message", text: "latest" } }], { hasOlder: true }),
    `${TRANSCRIPT_OMISSION_MARKER}\n\nUser:\nlatest`,
  );
});
