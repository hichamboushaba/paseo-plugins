import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { formatLines, scopeLabel } from "../shared/anchor.js";
import {
  createThreadRpc,
  deleteThreadRpc,
  listThreadsRpc,
  replyThreadRpc,
  undoEditRpc,
  updateThreadRpc,
  type Anchor,
  type EditSummary,
  type ThreadMode,
  type ThreadView,
} from "../shared/contracts.js";
import { decidePermission, modeOptionsPatch, needsModeSync, pickLaunch } from "./agent-config.js";
import { countTurnsBehind, createSearchTool, readContext, readUpdates, type TextAttachment } from "./context.js";
import { captureBaseline, finishEdit, undoBlocked, undoEdit, type Baseline, type EditRecord } from "./edits.js";
import { findRepo } from "./git.js";
import type { PaseoAgent, PaseoAgentListOptions, PaseoApi } from "./paseo.js";
import type { Store, StoredThread } from "./store.js";
import type { Watcher } from "./watch.js";

const THREAD_LABEL_KEY = "changes-plus";
const THREAD_LABEL_VALUE = "thread";
const TITLE_LIMIT = 60;
const GENUI_OPT_OUT = "[paseo-plugin-genui:off]";
const PLAIN_MARKDOWN_INSTRUCTION =
  "Your replies appear in a small comment inside a diff. Use short, plain Markdown. Custom UI blocks and UI-rendering tools don't display here, even if other instructions recommend them.";
const SYSTEM_PROMPT = [
  GENUI_OPT_OUT,
  "You answer questions about the selected diff lines attached to this thread.",
  PLAIN_MARKDOWN_INSTRUCTION,
  "Each message includes a mode note: Ask or Edit.",
  "In Ask mode, never modify files or run mutating commands.",
  "In Edit mode, keep changes small and focused, and never commit.",
].join(" ");

interface ActiveEdit {
  threadId: string;
  root: string;
  baseline: Baseline;
  mixed: boolean;
}

function deriveTitle(prompt: string): string {
  const collapsed = prompt.replace(/\s+/g, " ").trim();
  if (collapsed.length <= TITLE_LIMIT) return collapsed;
  return `${collapsed.slice(0, TITLE_LIMIT - 3)}...`;
}

function modeAttachment(mode: ThreadMode): TextAttachment {
  const modeNote =
    mode === "ask"
      ? "Mode: Ask (read-only). Do not modify files or run mutating commands."
      : "Mode: Edit. Keep changes small and focused, and never commit.";
  return {
    type: "text",
    mimeType: "text/plain",
    title: `Mode: ${mode === "ask" ? "Ask" : "Edit"}`,
    text: `${modeNote} ${PLAIN_MARKDOWN_INSTRUCTION}`,
  };
}

function buildAnchorAttachment(anchor: Anchor): TextAttachment {
  const hunk = anchor.originalHunk;
  const hunkHeader = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`;
  const hunkLines = hunk.lines.map((line) => {
    const prefix = line.type === "add" ? "+" : line.type === "remove" ? "-" : " ";
    return `${prefix}${line.text}`;
  });
  return {
    type: "text",
    mimeType: "text/plain",
    title: "Anchored diff",
    text: [
      `File: ${anchor.path}`,
      `Scope: ${scopeLabel(anchor.scope)}`,
      `Side: ${anchor.side}`,
      `Lines: ${formatLines(anchor.startLine, anchor.endLine)}`,
      "",
      "Selected lines:",
      ...anchor.lines,
      "",
      "Surrounding hunk:",
      hunkHeader,
      ...hunkLines,
    ].join("\n"),
  };
}

function mapAgentStatus(agent: PaseoAgent | undefined): ThreadView["agentStatus"] {
  if (!agent) return "missing";
  if (agent.archivedAt) return "idle";
  if (agent.pendingPermissions.length > 0) return "needs_approval";
  if (agent.status === "running" || agent.status === "initializing") return "running";
  if (agent.status === "error") return "error";
  return "idle";
}

async function listAllAgents(
  paseo: PaseoApi,
  options: Omit<PaseoAgentListOptions, "page">,
): Promise<PaseoAgent[]> {
  const agents: PaseoAgent[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await paseo.agents.list({
      ...options,
      page: { limit: 100, ...(cursor ? { cursor } : {}) },
    });
    for (const entry of page.entries) {
      agents.push(entry.agent);
    }
    if (!page.pageInfo.hasMore || !page.pageInfo.nextCursor) {
      break;
    }
    cursor = page.pageInfo.nextCursor;
  }
  return agents;
}

async function requireWorkspace(paseo: PaseoApi, workspaceId: string): Promise<{ directory: string }> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (!workspace) {
    throw new Error(`Workspace not found: ${workspaceId}`);
  }
  const directory = workspace.workspaceDirectory ?? workspace.projectRootPath;
  if (!directory) {
    throw new Error(`Workspace has no directory: ${workspaceId}`);
  }
  return { directory };
}

function requireThread(store: Store, threadId: string): StoredThread {
  const thread = store.get(threadId);
  if (!thread) {
    throw new Error(`Thread not found: ${threadId}`);
  }
  return thread;
}

async function toEditSummary(record: EditRecord, editBlocked: string | null): Promise<EditSummary> {
  return {
    files: record.files.map(({ path, additions, deletions }) => ({ path, additions, deletions })),
    undone: record.undone,
    undoBlocked: record.undone ? "Already undone." : (editBlocked ?? (await undoBlocked(record))),
  };
}

function isModeRejectionError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(mode|auto|unsupported|unavailable|not allowed|invalid mode)\b/i.test(message);
}

async function syncAgentMode(
  paseo: PaseoApi,
  thread: StoredThread,
  mode: ThreadMode,
  options: { agent?: PaseoAgent; force?: boolean } = {},
): Promise<void> {
  const agentRef = paseo.agents.ref(thread.agentId);
  const agent = options.agent ?? (await agentRef.refresh())?.agent;
  if (!agent || agent.status === "closed" || agent.archivedAt) return;

  const snapshot = await paseo.providers.snapshot();
  const providerEntry = snapshot.entries.find((entry) => entry.provider === thread.provider);
  const launchEntry = {
    provider: thread.provider,
    extends: providerEntry?.extends,
    modes: agent.availableModes.length > 0 ? agent.availableModes : (providerEntry?.modes ?? []),
    defaultModeId: providerEntry?.defaultModeId,
  };
  if (!options.force && !needsModeSync(agent, launchEntry, mode)) return;

  const launch = pickLaunch(launchEntry, mode);
  const patch: { modeId?: string; options?: Record<string, unknown> } = {};
  if (launch.config.modeId !== undefined && agent.currentModeId !== launch.config.modeId) {
    patch.modeId = launch.config.modeId;
  }
  const optionsPatch = modeOptionsPatch(launchEntry, mode);
  if (optionsPatch !== undefined) {
    patch.options = optionsPatch;
  }
  if (patch.modeId === undefined && patch.options === undefined) return;

  try {
    await agentRef.applyConfig(patch);
  } catch (error) {
    if (launch.fallbackModeId !== undefined && patch.modeId !== launch.fallbackModeId) {
      await agentRef.applyConfig({ ...patch, modeId: launch.fallbackModeId });
      return;
    }
    throw error;
  }
}

export function registerThreads(server: PluginServerContext, store: Store, watcher: Watcher): () => void {
  const activeEdits = new Map<string, ActiveEdit>();
  const searchTool = createSearchTool((agentId) => store.byAgent(agentId)?.mainAgentId ?? null);

  async function getEditBlockReason(
    paseo: PaseoApi,
    repoRoot: string,
    excludeThreadId?: string,
  ): Promise<string | null> {
    const activeAgents = await listAllAgents(paseo, {
      filter: { statuses: ["initializing", "running"] },
    });
    for (const agent of activeAgents) {
      if (agent.background) continue;
      const agentRepo = await findRepo(agent.cwd);
      if (agentRepo?.root === repoRoot) {
        return "Main agent is running — Edit paused.";
      }
    }
    for (const entry of activeEdits.values()) {
      if (entry.threadId !== excludeThreadId && entry.root === repoRoot) {
        return "Another diff thread is editing this repository.";
      }
    }
    return null;
  }

  server.handle(listThreadsRpc, async (input, context) => {
    const { directory } = await requireWorkspace(context.paseo, input.workspaceId);
    const repo = await findRepo(directory);
    const [threadAgents, editBlocked] = await Promise.all([
      listAllAgents(context.paseo, {
        includeBackground: true,
        filter: {
          workspaceId: input.workspaceId,
          labels: { [THREAD_LABEL_KEY]: THREAD_LABEL_VALUE },
          includeArchived: true,
        },
      }),
      repo ? getEditBlockReason(context.paseo, repo.root) : Promise.resolve(null),
    ]);
    const agentById = new Map(threadAgents.map((agent) => [agent.id, agent]));

    const threads: ThreadView[] = await Promise.all(
      store.list(input.workspaceId).map(async (stored) => {
        const [turnsBehind, record] = await Promise.all([
          stored.mainAgentId && stored.sync
            ? countTurnsBehind(context.paseo, stored.mainAgentId, stored.sync)
            : Promise.resolve(0),
          store.readUndo<EditRecord>(stored.id),
        ]);
        const agent = agentById.get(stored.agentId);
        return {
          id: stored.id,
          workspaceId: stored.workspaceId,
          agentId: stored.agentId,
          provider: stored.provider,
          model: agent?.model ?? stored.model,
          thinking: agent?.thinkingOptionId ?? stored.thinking ?? null,
          title: stored.title,
          status: stored.status,
          mode: stored.mode,
          anchor: stored.anchor,
          mainAgentId: stored.mainAgentId,
          createdAt: stored.createdAt,
          agentStatus: mapAgentStatus(agent),
          askEnforced: stored.askEnforced,
          syncedTurns: stored.sync?.turns ?? 0,
          turnsBehind,
          refreshQueued: stored.refreshQueued,
          lastEdit: record ? await toEditSummary(record, editBlocked) : null,
        };
      }),
    );

    return { threads, editBlocked };
  });

  server.handle(createThreadRpc, async (input, context) => {
    const { directory } = await requireWorkspace(context.paseo, input.workspaceId);
    const snapshot = await context.paseo.providers.snapshot();

    let provider: string;
    let model: string | null = null;
    let thinking: string | null = null;
    if (input.mainAgentId) {
      const fetched = await context.paseo.agents.ref(input.mainAgentId).refresh();
      if (!fetched) {
        throw new Error(`Main agent not found: ${input.mainAgentId}`);
      }
      if (fetched.agent.workspaceId !== input.workspaceId) {
        throw new Error("Main agent does not belong to this workspace.");
      }
      provider = fetched.agent.provider;
      model = fetched.agent.model;
      thinking = fetched.agent.thinkingOptionId ?? null;
    } else {
      const agents = (
        await listAllAgents(context.paseo, {
          filter: { workspaceId: input.workspaceId },
        })
      )
        .filter((agent) => !agent.background)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      if (agents.length > 0) {
        provider = agents[0].provider;
        model = agents[0].model;
        thinking = agents[0].thinkingOptionId ?? null;
      } else {
        const ready = snapshot.entries.find(
          (entry) =>
            entry.status === "ready" &&
            entry.enabled !== false &&
            (entry.models?.length ?? 0) > 0,
        );
        if (!ready) {
          throw new Error("No ready provider with a model is available.");
        }
        provider = ready.provider;
        const selectedModel = ready.models?.find((m) => m.isDefault) ?? ready.models?.[0];
        model = selectedModel?.id ?? null;
        thinking = selectedModel?.defaultThinkingOptionId ?? null;
      }
    }

    const providerEntry = snapshot.entries.find((entry) => entry.provider === provider);
    if (!model) {
      const fallbackModel =
        providerEntry?.models?.find((m) => m.isDefault) ?? providerEntry?.models?.[0];
      model = fallbackModel?.id ?? null;
    }
    if (!model) {
      throw new Error(`No model available for provider: ${provider}`);
    }
    if (thinking === null) {
      const modelEntry = providerEntry?.models?.find(
        (m) => m.id === model || m.aliases?.includes(model),
      );
      thinking = modelEntry?.defaultThinkingOptionId ?? null;
    }

    const mode: ThreadMode = input.mode ?? "ask";
    const launch = pickLaunch(providerEntry ?? { provider }, mode);
    const ctx = input.mainAgentId
      ? await readContext(context.paseo, input.mainAgentId)
      : { attachment: null, sync: null };
    const attachments: TextAttachment[] = [
      ...(ctx.attachment ? [ctx.attachment] : []),
      buildAnchorAttachment(input.anchor),
      modeAttachment(mode),
    ];

    const threadId = randomUUID();
    const agentId = randomUUID();
    const title = deriveTitle(input.prompt);

    if (mode === "edit") {
      const repo = await findRepo(directory);
      if (!repo) {
        throw new Error("This workspace is not a Git repository.");
      }
      const blocked = await getEditBlockReason(context.paseo, repo.root, threadId);
      if (blocked) {
        throw new Error(blocked);
      }
      const baseline = await captureBaseline(repo);
      activeEdits.set(agentId, {
        threadId,
        root: repo.root,
        baseline,
        mixed: false,
      });
    }

    const stored: StoredThread = {
      id: threadId,
      workspaceId: input.workspaceId,
      agentId,
      provider,
      model,
      thinking,
      title,
      status: "open",
      mode,
      anchor: input.anchor,
      mainAgentId: input.mainAgentId,
      createdAt: new Date().toISOString(),
      askEnforced: launch.askEnforced,
      sync: ctx.sync,
      refreshQueued: false,
    };

    // Persist before agents.create so hooks firing during session open can look up the thread.
    try {
      await store.put(stored);
    } catch (error) {
      activeEdits.delete(agentId);
      throw error;
    }
    const createAgent = (modeId: string | undefined) =>
      context.paseo.workspaces.ref(input.workspaceId).agents.create({
        agentId,
        background: true,
        ...(input.mainAgentId !== null ? { parent: input.mainAgentId } : {}),
        title,
        prompt: input.prompt,
        labels: { [THREAD_LABEL_KEY]: THREAD_LABEL_VALUE },
        attachments,
        config: {
          provider: `${provider}/${model}`,
          ...(thinking ? { thinkingOptionId: thinking } : {}),
          systemPrompt: SYSTEM_PROMPT,
          ...launch.config,
          ...(modeId !== undefined ? { modeId } : {}),
        },
      });
    try {
      await createAgent(launch.config.modeId);
    } catch (error) {
      if (
        mode === "edit" &&
        launch.fallbackModeId !== undefined &&
        launch.config.modeId !== launch.fallbackModeId &&
        isModeRejectionError(error)
      ) {
        try {
          await createAgent(launch.fallbackModeId);
        } catch (fallbackError) {
          activeEdits.delete(agentId);
          await store.remove(threadId);
          throw fallbackError;
        }
      } else {
        activeEdits.delete(agentId);
        await store.remove(threadId);
        throw error;
      }
    }

    watcher.emit(input.workspaceId, "threads");
    return { threadId };
  });

  server.handle(replyThreadRpc, async (input, context) => {
    const thread = requireThread(store, input.threadId);
    const { directory } = await requireWorkspace(context.paseo, thread.workspaceId);
    const agentRef = context.paseo.agents.ref(thread.agentId);
    const fetched = await agentRef.refresh();
    if (!fetched) {
      throw new Error("Thread agent not found.");
    }
    if (fetched.agent.status === "running" || fetched.agent.status === "initializing") {
      throw new Error("Thread is already running.");
    }
    let activeAgent = fetched.agent;
    if (activeAgent.archivedAt) {
      await agentRef.unarchive();
      activeAgent = { ...activeAgent, archivedAt: null };
    }
    await syncAgentMode(context.paseo, thread, thread.mode, { agent: activeAgent });

    const attachments: TextAttachment[] = [];
    if (thread.refreshQueued && thread.mainAgentId && thread.sync) {
      const updates = await readUpdates(context.paseo, thread.mainAgentId, thread.sync);
      if (updates.attachment) {
        attachments.push(updates.attachment);
      }
      await store.put({ ...thread, sync: updates.sync, refreshQueued: false });
    }
    attachments.push(modeAttachment(thread.mode));

    if (thread.mode === "edit") {
      const repo = await findRepo(directory);
      if (!repo) {
        throw new Error("This workspace is not a Git repository.");
      }
      const blocked = await getEditBlockReason(context.paseo, repo.root, thread.id);
      if (blocked) {
        throw new Error(blocked);
      }
      const baseline = await captureBaseline(repo);
      activeEdits.set(thread.agentId, {
        threadId: thread.id,
        root: repo.root,
        baseline,
        mixed: false,
      });
    }

    try {
      await agentRef.send(input.text, { attachments });
    } catch (error) {
      activeEdits.delete(thread.agentId);
      throw error;
    }

    watcher.emit(thread.workspaceId, "threads");
    return {};
  });

  server.handle(updateThreadRpc, async (input, context) => {
    const thread = requireThread(store, input.threadId);
    await requireWorkspace(context.paseo, thread.workspaceId);
    if (input.mode !== undefined && input.mode !== thread.mode) {
      await syncAgentMode(context.paseo, thread, input.mode, { force: true });
    }
    await store.put({
      ...thread,
      ...(input.mode !== undefined ? { mode: input.mode } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.refreshQueued !== undefined ? { refreshQueued: input.refreshQueued } : {}),
    });
    watcher.emit(thread.workspaceId, "threads");
    return {};
  });

  server.handle(deleteThreadRpc, async (input, context) => {
    const thread = requireThread(store, input.threadId);
    await requireWorkspace(context.paseo, thread.workspaceId);
    const agentRef = context.paseo.agents.ref(thread.agentId);
    await agentRef.cancel().catch(() => undefined);
    await agentRef.archive().catch(() => undefined);
    activeEdits.delete(thread.agentId);
    await store.remove(thread.id);
    watcher.emit(thread.workspaceId, "threads");
    return {};
  });

  server.handle(undoEditRpc, async (input, context) => {
    const thread = requireThread(store, input.threadId);
    await requireWorkspace(context.paseo, thread.workspaceId);
    const record = await store.readUndo<EditRecord>(thread.id);
    if (!record) {
      throw new Error("No edit to undo.");
    }
    const blocked = await getEditBlockReason(context.paseo, record.root, thread.id);
    if (blocked) {
      throw new Error(blocked);
    }
    const restored = await undoEdit(record);
    await store.writeUndo(thread.id, record);
    watcher.emit(thread.workspaceId, "diff");
    watcher.emit(thread.workspaceId, "threads");
    return { restored };
  });

  const disposers = [
    server.addHook("agent.open.before", async ({ request }) => {
      const thread = store.byAgent(request.agentId);
      if (!thread || request.purpose === "history") return undefined;

      const needsSearchTool =
        Boolean(thread.mainAgentId) &&
        request.capabilities.tools &&
        !request.capabilities.disabledTools?.includes("search_main_chat") &&
        !request.tools.some((tool) => tool.name === searchTool.name);
      const needsMarkdownNote =
        request.capabilities.appendSystemPrompt &&
        !(request.appendSystemPrompt ?? []).includes(PLAIN_MARKDOWN_INSTRUCTION);

      if (!needsSearchTool && !needsMarkdownNote) return undefined;
      return {
        ...request,
        ...(needsSearchTool ? { tools: [...request.tools, searchTool] } : {}),
        ...(needsMarkdownNote
          ? { appendSystemPrompt: [...(request.appendSystemPrompt ?? []), PLAIN_MARKDOWN_INSTRUCTION] }
          : {}),
      };
    }),

    server.addHook("agent.permission.before", async ({ agent, request }, context) => {
      const thread = store.byAgent(agent.id);
      if (!thread) return undefined;
      // Paseo fails open on thrown hook errors, so fail closed for Changes+ threads.
      try {
        const root = (await findRepo(agent.cwd))?.root ?? agent.cwd;
        const blocked =
          thread.mode === "edit"
            ? await getEditBlockReason(context.paseo, root, thread.id)
            : null;
        return decidePermission(request, { mode: thread.mode, blocked, root, cwd: agent.cwd });
      } catch {
        return { type: "deny", message: "Permission check failed for diff thread." };
      }
    }),

    server.addHook("agent.turn.before", async ({ agent }) => {
      if (!agent.background && activeEdits.size > 0) {
        const repo = await findRepo(agent.cwd);
        if (repo) {
          for (const entry of activeEdits.values()) {
            if (entry.root === repo.root) {
              entry.mixed = true;
            }
          }
        }
      }
      const thread = store.byAgent(agent.id);
      if (thread) {
        watcher.emit(thread.workspaceId, "threads");
      }
    }),

    server.addHook("agent.turn.after", async ({ agent }) => {
      const thread = store.byAgent(agent.id);
      if (!thread) return;
      const entry = activeEdits.get(agent.id);
      if (entry) {
        activeEdits.delete(agent.id);
        const record = await finishEdit(entry.baseline, entry.mixed);
        if (record) {
          await store.writeUndo(thread.id, record);
          watcher.emit(thread.workspaceId, "diff");
        }
      }
      watcher.emit(thread.workspaceId, "threads");
    }),
  ];

  return () => {
    activeEdits.clear();
    for (const dispose of disposers) {
      dispose();
    }
  };
}
