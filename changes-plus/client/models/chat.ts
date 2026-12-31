import type { usePaseo } from "@getpaseo/plugin/client";
import type { ThreadView } from "../../shared/contracts.js";
import { formatLines } from "../../shared/anchor.js";

export type ChatMessage =
  | { kind: "user" | "assistant"; key: string; text: string }
  | { kind: "tool"; key: string; label: string; status: "running" | "completed" | "failed" | "canceled" };

type AgentHandle = ReturnType<ReturnType<typeof usePaseo>["agents"]["ref"]>;
type Page = Awaited<ReturnType<AgentHandle["timeline"]["refetch"]>>;
export type ChatEntry = Pick<Page["entries"][number], "seqStart" | "item">;

function toolLabel(item: Extract<ChatEntry["item"], { type: "tool_call" }>): string {
  const detail = item.detail;
  switch (detail.type) {
    case "shell":
      return detail.command;
    case "read":
    case "edit":
    case "write":
      return detail.filePath;
    case "search":
      return detail.query;
    case "fetch":
      return detail.url;
    case "worktree_setup":
      return detail.worktreePath;
    case "sub_agent":
      return detail.description ?? item.name;
    case "plain_text":
      return detail.text ?? detail.label ?? item.name;
    case "plan":
      return detail.text;
    case "unknown":
      return item.name;
  }
}

function entryToMessage(entry: ChatEntry): ChatMessage | null {
  const item = entry.item;
  const key = `entry:${entry.seqStart}`;
  switch (item.type) {
    case "user_message":
      return { kind: "user", key, text: item.text };
    case "assistant_message":
      return { kind: "assistant", key, text: item.text };
    case "tool_call":
      return { kind: "tool", key, label: toolLabel(item), status: item.status };
    default:
      return null;
  }
}

export function toMessages(entries: ChatEntry[]): ChatMessage[] {
  return entries
    .map(entryToMessage)
    .filter((message): message is ChatMessage => message !== null);
}

function truncate(text: string): string {
  if (text.length <= 1500) return text;
  return `${text.slice(0, 1499)}…`;
}

function anchorHeader(thread: ThreadView): string {
  return `From an inline diff review thread on ${thread.anchor.path} (${formatLines(thread.anchor.startLine, thread.anchor.endLine)}):`;
}

function findTextMessage(messages: ChatMessage[], wanted: "user" | "assistant", last: boolean): string | undefined {
  let found: string | undefined;
  for (const message of messages) {
    if (message.kind === wanted) {
      if (!last) return message.text;
      found = message.text;
    }
  }
  return found;
}

export function buildHandoff(thread: ThreadView, messages: ChatMessage[], kind: "summary" | "note"): string {
  const header = anchorHeader(thread);
  if (kind === "note") {
    const lastUser = findTextMessage(messages, "user", true);
    return truncate(lastUser !== undefined ? `${header}\n${lastUser}` : `${header}\n${thread.title}`);
  }
  const parts: string[] = [header];
  const quote = thread.anchor.lines.slice(0, 6).map((line) => `> ${line}`);
  if (quote.length > 0) parts.push(...quote, "");
  const firstUser = findTextMessage(messages, "user", false);
  if (firstUser !== undefined) parts.push(`Question: ${firstUser}`);
  const lastAssistant = findTextMessage(messages, "assistant", true);
  if (lastAssistant !== undefined) parts.push(`Answer: ${lastAssistant}`);
  if (thread.lastEdit !== null && !thread.lastEdit.undone && thread.lastEdit.files.length > 0) {
    parts.push(`Edited files: ${thread.lastEdit.files.map((file) => file.path).join(", ")}`);
  }
  return truncate(parts.join("\n"));
}
