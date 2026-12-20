const TRANSCRIPT_CHAR_LIMIT = 40_000;
export const TRANSCRIPT_OMISSION_MARKER = "[earlier messages omitted]";
const HANDOFF_PAGE_SIZE = 200;
const HANDOFF_MAX_PAGES = 10;

interface TranscriptItemLike {
  readonly type: string;
  readonly text?: string;
  /** A message another chat sent this one. Paseo stores it as a tool call. */
  readonly agentMessage?: { readonly text?: string };
}

interface TranscriptEntryLike {
  readonly item: TranscriptItemLike;
}

function formatMessage(item: TranscriptItemLike): string | null {
  const agentText = typeof item.agentMessage?.text === "string" ? item.agentMessage.text.trim() : "";
  if (agentText !== "") return `User:\n${agentText}`;
  if (item.type !== "user_message" && item.type !== "assistant_message") return null;
  const text = typeof item.text === "string" ? item.text.trim() : "";
  if (text === "") return null;
  const role = item.type === "user_message" ? "User" : "Assistant";
  return `${role}:\n${text}`;
}

function messagesOf(entries: readonly TranscriptEntryLike[]): string[] {
  return entries.map((entry) => formatMessage(entry.item)).filter((message) => message !== null);
}

/** Whether these entries already hold enough message text to fill a transcript. */
function fillsTranscript(entries: readonly TranscriptEntryLike[]): boolean {
  return messagesOf(entries).join("\n\n").length >= TRANSCRIPT_CHAR_LIMIT;
}

/**
 * Formats user and assistant timeline items as plain text, keeping the newest messages within
 * `maxChars`. `hasOlder` marks the transcript as cut when the chat has messages before these entries.
 * Returns null when there are no user or assistant messages to carry over.
 */
export function buildTranscript(
  entries: readonly TranscriptEntryLike[],
  { maxChars = TRANSCRIPT_CHAR_LIMIT, hasOlder = false }: { maxChars?: number; hasOlder?: boolean } = {},
): string | null {
  const messages = messagesOf(entries);
  if (messages.length === 0) return null;

  const full = messages.join("\n\n");
  if (full.length <= maxChars && !hasOlder) return full;

  const prefix = `${TRANSCRIPT_OMISSION_MARKER}\n\n`;
  if (maxChars <= TRANSCRIPT_OMISSION_MARKER.length) return TRANSCRIPT_OMISSION_MARKER.slice(0, Math.max(0, maxChars));
  if (maxChars <= prefix.length) return TRANSCRIPT_OMISSION_MARKER;

  const budget = maxChars - prefix.length;
  const kept: string[] = [];
  let used = 0;

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!;
    const added = kept.length === 0 ? msg.length : msg.length + 2;
    if (used + added > budget) {
      if (kept.length === 0) {
        kept.push(msg.slice(msg.length - budget));
      }
      break;
    }
    kept.push(msg);
    used += added;
  }

  kept.reverse();
  return `${prefix}${kept.join("\n\n")}`;
}

interface TranscriptTimelineLike<Cursor> {
  refetch(query: {
    direction: "tail" | "before";
    cursor?: Cursor;
    limit: number;
  }): Promise<{
    entries: readonly TranscriptEntryLike[];
    hasOlder: boolean;
    startCursor: Cursor | null;
    reset: boolean;
  }>;
}

/** A chat's recent messages. Reads back page by page, because one turn full of tool calls can take up a whole page. */
export async function readTranscript<Cursor>(timeline: TranscriptTimelineLike<Cursor>): Promise<string | null> {
  let entries: TranscriptEntryLike[] = [];
  let page = await timeline.refetch({ direction: "tail", limit: HANDOFF_PAGE_SIZE });
  for (let pages = 1; ; pages++) {
    // A rewind while paging makes Paseo answer with the newest page again instead of the older one asked for.
    entries = page.reset ? [...page.entries] : [...page.entries, ...entries];
    if (!page.hasOlder || page.startCursor === null) return buildTranscript(entries);
    if (pages === HANDOFF_MAX_PAGES || fillsTranscript(entries)) return buildTranscript(entries, { hasOlder: true });
    page = await timeline.refetch({ direction: "before", cursor: page.startCursor, limit: HANDOFF_PAGE_SIZE });
  }
}

export function wrapHandoffPrompt(sourceProfileName: string, transcript: string): string {
  return [
    `Continue the work from a previous chat that ran under the "${sourceProfileName}" account profile.`,
    "Here is its conversation so far:",
    "<previous-session>",
    transcript,
    "</previous-session>",
    "Read it, then wait for my next message.",
  ].join("\n");
}
