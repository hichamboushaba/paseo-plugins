import type { usePaseo } from "@getpaseo/plugin/client";
import { formatLines } from "../../shared/anchor.js";
import type { ThreadView } from "../../shared/contracts.js";

export type ToolKind = "shell" | "read" | "edit" | "write" | "search" | "fetch" | "sub_agent" | "plan" | "other";
export type ToolStatus = "running" | "completed" | "failed" | "canceled";

export interface ToolDetailSection {
  label: string;
  text: string;
  mono?: boolean;
}

export interface ToolMessage {
  kind: "tool";
  key: string;
  toolKind: ToolKind;
  verb: string;
  target: string;
  meta: string | null;
  status: ToolStatus;
  sections: ToolDetailSection[];
  errorText: string | null;
}

export type ChatMessage =
  | { kind: "user" | "assistant"; key: string; text: string }
  | { kind: "reasoning"; key: string; text: string }
  | ToolMessage
  | { kind: "error"; key: string; text: string }
  | { kind: "notice"; key: string; level: "info" | "warning" | "error"; text: string };

export type TimelineBlock =
  | Exclude<ChatMessage, { kind: "tool" }>
  | { kind: "tool-group"; key: string; tools: ToolMessage[] };

type AgentHandle = ReturnType<ReturnType<typeof usePaseo>["agents"]["ref"]>;
type Page = Awaited<ReturnType<AgentHandle["timeline"]["refetch"]>>;
export type ChatEntry = Pick<Page["entries"][number], "seqStart" | "item">;
type ToolCallItem = Extract<ChatEntry["item"], { type: "tool_call" }>;

const MAX_DETAIL_CHARS = 4000;

function clipDetail(text: string): string {
  const trimmed = text.trimEnd();
  if (trimmed.length <= MAX_DETAIL_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_DETAIL_CHARS)}\n… (truncated)`;
}

function firstLine(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== "") return trimmed;
  }
  return "";
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function formatErrorValue(error: unknown): string | null {
  if (error === null || error === undefined) return null;
  if (typeof error === "string") return error.trim() === "" ? null : clipDetail(error);
  if (typeof error === "object" && "message" in error && typeof (error as { message?: unknown }).message === "string") {
    const message = (error as { message: string }).message.trim();
    if (message !== "") return clipDetail(message);
  }
  try {
    return clipDetail(JSON.stringify(error, null, 2));
  } catch {
    return String(error);
  }
}

function formatJsonValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value.trim() === "" ? null : clipDetail(value);
  try {
    const serialized = JSON.stringify(value, null, 2);
    if (serialized === "{}" || serialized === "[]") return null;
    return clipDetail(serialized);
  } catch {
    return String(value);
  }
}

function summarizeUnknownInput(input: unknown): string {
  if (typeof input === "string") return firstLine(input);
  if (input === null || typeof input !== "object" || Array.isArray(input)) return "";
  const record = input as Record<string, unknown>;
  for (const key of ["query", "path", "filePath", "command", "url", "pattern", "prompt", "name"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return firstLine(value);
  }
  return "";
}

function readRangeMeta(offset: number | undefined, limit: number | undefined): string | null {
  if (offset !== undefined && limit !== undefined) return `L${offset}–${offset + Math.max(0, limit - 1)}`;
  if (offset !== undefined) return `from L${offset}`;
  if (limit !== undefined) return `${limit} lines`;
  return null;
}

function buildToolMessage(key: string, item: ToolCallItem): ToolMessage {
  const { detail } = item;
  const errorText = item.status === "failed" ? formatErrorValue(item.error) : null;
  const sections: ToolDetailSection[] = [];

  switch (detail.type) {
    case "shell": {
      const cmdText = detail.cwd ? `(${detail.cwd})\n${detail.command}` : detail.command;
      sections.push({ label: "Command", text: clipDetail(cmdText), mono: true });
      if (detail.output && detail.output.trim() !== "") {
        sections.push({
          label: detail.exitCode != null ? `Output (exit ${detail.exitCode})` : "Output",
          text: clipDetail(detail.output),
          mono: true,
        });
      }
      return {
        kind: "tool",
        key,
        toolKind: "shell",
        verb: "Shell",
        target: firstLine(detail.command) || item.name,
        meta: detail.exitCode != null && detail.exitCode !== 0 ? `exit ${detail.exitCode}` : null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "read": {
      const range = readRangeMeta(detail.offset, detail.limit);
      sections.push({ label: "File", text: detail.filePath, mono: true });
      if (detail.content && detail.content.trim() !== "") {
        sections.push({ label: "Content", text: clipDetail(detail.content), mono: true });
      }
      return {
        kind: "tool",
        key,
        toolKind: "read",
        verb: "Read",
        target: detail.filePath,
        meta: range,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "edit": {
      if (detail.unifiedDiff && detail.unifiedDiff.trim() !== "") {
        sections.push({ label: "Diff", text: clipDetail(detail.unifiedDiff), mono: true });
      } else {
        sections.push({ label: "File", text: detail.filePath, mono: true });
        if (detail.oldString !== undefined && detail.oldString !== "") {
          sections.push({ label: "Removed", text: clipDetail(detail.oldString), mono: true });
        }
        if (detail.newString !== undefined && detail.newString !== "") {
          sections.push({ label: "Added", text: clipDetail(detail.newString), mono: true });
        }
      }
      return {
        kind: "tool",
        key,
        toolKind: "edit",
        verb: "Edit",
        target: detail.filePath,
        meta: null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "write": {
      sections.push({ label: "File", text: detail.filePath, mono: true });
      if (detail.content && detail.content.trim() !== "") {
        sections.push({ label: "Content", text: clipDetail(detail.content), mono: true });
      }
      return {
        kind: "tool",
        key,
        toolKind: "write",
        verb: "Write",
        target: detail.filePath,
        meta: null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "search": {
      const verb =
        detail.toolName === "glob"
          ? "Glob"
          : detail.toolName === "grep"
            ? "Grep"
            : detail.toolName === "web_search"
              ? "Web search"
              : "Search";
      const meta =
        detail.numMatches !== undefined
          ? plural(detail.numMatches, "match", "matches")
          : detail.numFiles !== undefined
            ? plural(detail.numFiles, "file", "files")
            : detail.filePaths !== undefined
              ? plural(detail.filePaths.length, "file", "files")
              : null;
      sections.push({ label: "Query", text: detail.query, mono: true });
      if (detail.filePaths && detail.filePaths.length > 0) {
        sections.push({ label: "Files", text: clipDetail(detail.filePaths.join("\n")), mono: true });
      }
      if (detail.content && detail.content.trim() !== "") {
        sections.push({ label: "Results", text: clipDetail(detail.content), mono: true });
      }
      if (detail.webResults && detail.webResults.length > 0) {
        sections.push({
          label: "Results",
          text: clipDetail(detail.webResults.map((result) => `${result.title}\n${result.url}`).join("\n\n")),
        });
      }
      return {
        kind: "tool",
        key,
        toolKind: "search",
        verb,
        target: detail.query,
        meta,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "fetch": {
      sections.push({ label: "URL", text: detail.url, mono: true });
      if (detail.prompt && detail.prompt.trim() !== "") {
        sections.push({ label: "Prompt", text: clipDetail(detail.prompt) });
      }
      if (detail.result && detail.result.trim() !== "") {
        sections.push({ label: "Response", text: clipDetail(detail.result), mono: true });
      }
      return {
        kind: "tool",
        key,
        toolKind: "fetch",
        verb: "Fetch",
        target: detail.url,
        meta: detail.code !== undefined ? String(detail.code) : null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "worktree_setup": {
      if (detail.log && detail.log.trim() !== "") {
        sections.push({ label: "Log", text: clipDetail(detail.log), mono: true });
      }
      return {
        kind: "tool",
        key,
        toolKind: "other",
        verb: "Setup",
        target: detail.branchName || detail.worktreePath,
        meta: null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "sub_agent": {
      if (detail.actions && detail.actions.length > 0) {
        sections.push({
          label: "Steps",
          text: clipDetail(
            detail.actions
              .map((action) => (action.summary ? `${action.toolName}: ${action.summary}` : action.toolName))
              .join("\n"),
          ),
          mono: true,
        });
      }
      if (detail.log && detail.log.trim() !== "") {
        sections.push({ label: "Log", text: clipDetail(detail.log), mono: true });
      }
      return {
        kind: "tool",
        key,
        toolKind: "sub_agent",
        verb: detail.subAgentType ? `Subagent (${detail.subAgentType})` : "Subagent",
        target: detail.description ?? item.name,
        meta: detail.actions && detail.actions.length > 0 ? plural(detail.actions.length, "step", "steps") : null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "plain_text": {
      if (detail.text && detail.text.trim() !== "") {
        sections.push({ label: detail.label ?? item.name, text: clipDetail(detail.text) });
      }
      return {
        kind: "tool",
        key,
        toolKind: "other",
        verb: detail.label ?? item.name,
        target: firstLine(detail.text ?? "") || detail.label || item.name,
        meta: null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "plan": {
      if (detail.text.trim() !== "") {
        sections.push({ label: "Plan", text: clipDetail(detail.text) });
      }
      return {
        kind: "tool",
        key,
        toolKind: "plan",
        verb: "Plan",
        target: firstLine(detail.text) || "Plan",
        meta: null,
        status: item.status,
        sections,
        errorText,
      };
    }
    case "unknown": {
      const inputText = formatJsonValue(detail.input);
      const outputText = formatJsonValue(detail.output);
      if (inputText !== null) sections.push({ label: "Input", text: inputText, mono: true });
      if (outputText !== null) sections.push({ label: "Output", text: outputText, mono: true });
      const verb = item.mcp ? `${item.mcp.server}:${item.mcp.tool}` : item.name;
      return {
        kind: "tool",
        key,
        toolKind: "other",
        verb,
        target: summarizeUnknownInput(detail.input),
        meta: null,
        status: item.status,
        sections,
        errorText,
      };
    }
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
    case "reasoning":
      return item.text.trim() === "" ? null : { kind: "reasoning", key, text: item.text };
    case "tool_call":
      return buildToolMessage(key, item);
    case "error":
      return item.message.trim() === "" ? null : { kind: "error", key, text: item.message };
    case "notification":
      return item.message.trim() === "" ? null : { kind: "notice", key, level: item.level, text: item.message };
    default:
      return null;
  }
}

export function toMessages(entries: ChatEntry[]): ChatMessage[] {
  return entries.map(entryToMessage).filter((message): message is ChatMessage => message !== null);
}

/** Merges consecutive tool calls into collapsible groups while keeping reasoning and text in turn order. */
export function groupTimeline(messages: ChatMessage[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  for (const message of messages) {
    if (message.kind !== "tool") {
      blocks.push(message);
      continue;
    }
    const previous = blocks[blocks.length - 1];
    if (previous !== undefined && previous.kind === "tool-group") {
      previous.tools.push(message);
    } else {
      blocks.push({ kind: "tool-group", key: message.key, tools: [message] });
    }
  }
  return blocks;
}

const SUMMARY_KIND: Record<ToolKind, [string, string]> = {
  read: ["read", "reads"],
  search: ["search", "searches"],
  shell: ["shell", "shell"],
  edit: ["edit", "edits"],
  write: ["write", "writes"],
  fetch: ["fetch", "fetches"],
  sub_agent: ["subagent", "subagents"],
  plan: ["plan", "plans"],
  other: ["other", "other"],
};

export function toolGroupBreakdown(tools: readonly ToolMessage[]): string {
  const counts = new Map<ToolKind, number>();
  for (const tool of tools) {
    counts.set(tool.toolKind, (counts.get(tool.toolKind) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([kind, count]) => plural(count, SUMMARY_KIND[kind][0], SUMMARY_KIND[kind][1]))
    .join(", ");
}

export function reasoningPreview(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/^[*#>\-\s]+/, "").trim())
    .filter((line) => line !== "");
  if (lines.length === 0) return "";
  return lines[lines.length - 1];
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
