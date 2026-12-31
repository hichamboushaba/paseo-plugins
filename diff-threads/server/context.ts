import type { PaseoApi } from "@getpaseo/client";
import { defineAgentTool, type AgentToolDefinition } from "@getpaseo/plugin/server";
import { z } from "zod";
import type { StoredThread } from "./store.js";

export interface TextAttachment {
  type: "text";
  mimeType: "text/plain";
  contextKind?: string;
  title?: string | null;
  text: string;
}

export type Sync = StoredThread["sync"];

type TimelineHandle = ReturnType<PaseoApi["agents"]["ref"]>["timeline"];
type TimelinePage = Awaited<ReturnType<TimelineHandle["refetch"]>>;
type TimelineItem = TimelinePage["entries"][number]["item"];
type PromptEntry = Awaited<ReturnType<TimelineHandle["listPrompts"]>>["prompts"][number];

const FORK_LIMIT = 40_000;
const BRIEF_LIMIT = 16_000;
const UPDATES_LIMIT = 12_000;
const TOOL_LINE_LIMIT = 160;
const SEARCH_HIT_LIMIT = 5;
const SEARCH_ENTRY_LIMIT = 1_200;
const SEARCH_FOOTER = "Use search_main_chat to look up earlier messages.";

function singleLine(text: string, maxLength = TOOL_LINE_LIMIT): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLength - 3)}...`;
}

function formatItem(item: TimelineItem): string | null {
  switch (item.type) {
    case "user_message":
      return `User: ${item.text}`;
    case "assistant_message":
      return `Assistant: ${item.text}`;
    case "tool_call": {
      const detail = item.detail;
      switch (detail.type) {
        case "shell":
          return `[tool shell] ${singleLine(detail.command)}`;
        case "read":
          return `[tool read] ${detail.filePath}`;
        case "edit":
          return `[tool edit] ${detail.filePath}`;
        case "write":
          return `[tool write] ${detail.filePath}`;
        case "search":
          return `[tool search] ${singleLine(detail.query)}`;
        case "fetch":
          return `[tool fetch] ${detail.url}`;
        case "plan":
          return `[tool plan] ${singleLine(detail.text)}`;
        case "sub_agent":
          return `[tool ${item.name}] ${singleLine(detail.description ?? detail.subAgentType ?? "")}`;
        default:
          return `[tool ${item.name}]`;
      }
    }
    case "error":
      return `Error: ${singleLine(item.message, 400)}`;
    case "notification":
      return `Notification (${item.level}): ${singleLine(item.message, 400)}`;
    case "compaction":
      return `[compaction ${item.status}]`;
    default:
      return null;
  }
}

function formatEntries(entries: TimelinePage["entries"]): string[] {
  const blocks: string[] = [];
  for (const entry of entries) {
    const formatted = formatItem(entry.item);
    if (formatted) {
      blocks.push(formatted);
    }
  }
  return blocks;
}

function keepNewest(blocks: string[], budget: number): string {
  if (budget <= 0 || blocks.length === 0) {
    return "";
  }
  const kept: string[] = [];
  let used = 0;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    const sep = kept.length > 0 ? 2 : 0;
    if (used + sep + block.length <= budget) {
      kept.push(block);
      used += sep + block.length;
    } else {
      if (kept.length === 0) {
        kept.push(block.slice(block.length - budget));
      }
      break;
    }
  }
  kept.reverse();
  return kept.join("\n\n");
}

function selectPromptOutline(prompts: readonly PromptEntry[]): string[] {
  if (prompts.length <= 20) {
    return prompts.map((p) => `- [seq ${p.seq}] ${singleLine(p.preview, 200)}`);
  }
  const head = prompts.slice(0, 5).map((p) => `- [seq ${p.seq}] ${singleLine(p.preview, 200)}`);
  const tail = prompts.slice(-15).map((p) => `- [seq ${p.seq}] ${singleLine(p.preview, 200)}`);
  return [...head, `- ... (${prompts.length - 20} earlier prompts omitted)`, ...tail];
}

export async function readContext(
  paseo: PaseoApi,
  mainAgentId: string,
): Promise<{ attachment: TextAttachment | null; sync: Sync }> {
  const agent = paseo.agents.ref(mainAgentId);
  const tail = await agent.timeline.refetch({ direction: "tail", limit: 1 });
  if (!tail.endCursor) {
    return { attachment: null, sync: null };
  }

  const promptIndex = await agent.timeline.listPrompts();
  const sync: NonNullable<Sync> = {
    epoch: tail.endCursor.epoch,
    seq: tail.endCursor.seq,
    turns: promptIndex.prompts.length,
  };

  const fork = await agent.buildForkContext();
  if (fork.attachment && fork.attachment.text.length <= FORK_LIMIT) {
    return {
      attachment: {
        type: "text",
        mimeType: "text/plain",
        contextKind: fork.attachment.contextKind ?? "chat_history",
        title: fork.attachment.title ?? "Main chat history",
        text: fork.attachment.text,
      },
      sync,
    };
  }

  const outline = selectPromptOutline(promptIndex.prompts);
  let header = `Main chat brief (${promptIndex.prompts.length} prompts total).\n\nPrompts:\n${outline.join("\n")}`;
  const footerBlock = `\n\n${SEARCH_FOOTER}`;
  const recentLabel = "\n\nRecent:\n";
  const maxHeaderLength = BRIEF_LIMIT - footerBlock.length;
  if (header.length > maxHeaderLength) {
    header = header.slice(0, Math.max(0, maxHeaderLength));
  }

  const recent = await agent.timeline.refetch({
    direction: "tail",
    limit: 200,
    wholeTurns: true,
  });
  const recentBudget = BRIEF_LIMIT - header.length - recentLabel.length - footerBlock.length;
  const recentText = keepNewest(formatEntries(recent.entries), recentBudget);
  const text = recentText
    ? `${header}${recentLabel}${recentText}${footerBlock}`
    : `${header}${footerBlock}`;

  return {
    attachment: {
      type: "text",
      mimeType: "text/plain",
      contextKind: "chat_history",
      title: "Main chat brief",
      text,
    },
    sync,
  };
}

export async function readUpdates(
  paseo: PaseoApi,
  mainAgentId: string,
  sync: NonNullable<Sync>,
): Promise<{ attachment: TextAttachment | null; sync: Sync }> {
  const agent = paseo.agents.ref(mainAgentId);
  let page = await agent.timeline.refetch({
    direction: "after",
    cursor: { epoch: sync.epoch, seq: sync.seq },
    limit: 200,
  });

  const needsFallback =
    page.reset ||
    page.staleCursor ||
    page.hasNewer ||
    page.epoch !== sync.epoch ||
    (page.endCursor !== null && page.endCursor.epoch !== sync.epoch);

  if (needsFallback) {
    page = await agent.timeline.refetch({
      direction: "tail",
      limit: 40,
      wholeTurns: true,
    });
  }

  const promptIndex = await agent.timeline.listPrompts();
  if (needsFallback && !page.endCursor) {
    return { attachment: null, sync: null };
  }

  const nextSync: NonNullable<Sync> = page.endCursor
    ? {
        epoch: page.endCursor.epoch,
        seq: page.endCursor.seq,
        turns: promptIndex.prompts.length,
      }
    : {
        epoch: sync.epoch,
        seq: sync.seq,
        turns: promptIndex.prompts.length,
      };

  const blocks = formatEntries(page.entries);
  if (blocks.length === 0) {
    return { attachment: null, sync: nextSync };
  }

  const prefix = needsFallback
    ? "Main chat history changed or jumped ahead; showing the latest entries:\n\n"
    : "";
  const body = keepNewest(blocks, UPDATES_LIMIT - prefix.length);
  const text = `${prefix}${body}`;

  return {
    attachment: {
      type: "text",
      mimeType: "text/plain",
      contextKind: "chat_history",
      title: "Main chat updates",
      text,
    },
    sync: nextSync,
  };
}

export async function countTurnsBehind(
  paseo: PaseoApi,
  mainAgentId: string,
  sync: NonNullable<Sync>,
): Promise<number> {
  const agent = paseo.agents.ref(mainAgentId);
  try {
    const promptIndex = await agent.timeline.listPrompts();
    if (promptIndex.epoch !== sync.epoch) {
      return promptIndex.prompts.length;
    }
    return promptIndex.prompts.filter((prompt) => prompt.seq > sync.seq).length;
  } catch {
    return 0;
  }
}

export function createSearchTool(
  mainAgentOf: (agentId: string) => string | null,
): AgentToolDefinition {
  return defineAgentTool({
    name: "search_main_chat",
    title: "Search main chat",
    description: "Search earlier messages in the linked main chat timeline.",
    input: z.object({
      query: z.string().min(1),
      cursor: z.number().int().nonnegative().optional(),
    }),
    async execute(input, ctx) {
      const mainAgentId = mainAgentOf(ctx.agent.id);
      if (!mainAgentId) {
        return { text: "No main chat is linked to this thread." };
      }

      const agent = ctx.paseo.agents.ref(mainAgentId);
      const searchResult = await agent.timeline.search(
        input.query,
        input.cursor !== undefined ? { cursor: input.cursor } : undefined,
      );

      if (searchResult.locations.length === 0) {
        return { text: `No matches found for "${input.query}".` };
      }

      const hits = searchResult.locations.slice(0, SEARCH_HIT_LIMIT);
      const sections: string[] = [];

      for (const hit of hits) {
        const windowPage = await agent.timeline.refetch({
          direction: "after",
          cursor: { epoch: searchResult.epoch, seq: Math.max(0, hit.seq - 1) },
          limit: 3,
        });
        const formatted = windowPage.entries
          .map((entry) => {
            const text = formatItem(entry.item);
            if (!text) {
              return null;
            }
            const trimmed =
              text.length > SEARCH_ENTRY_LIMIT
                ? `${text.slice(0, SEARCH_ENTRY_LIMIT - 3)}...`
                : text;
            return `[seq ${entry.seqStart}] ${trimmed}`;
          })
          .filter((line): line is string => line !== null);

        sections.push(
          formatted.length > 0
            ? `Match at seq ${hit.seq} (${hit.role}):\n${formatted.join("\n")}`
            : `Match at seq ${hit.seq} (${hit.role})`,
        );
      }

      if (searchResult.nextCursor !== null) {
        sections.push(
          `More matches available. Call search_main_chat with cursor: ${searchResult.nextCursor}.`,
        );
      }

      return { text: sections.join("\n\n---\n\n") };
    },
  });
}
