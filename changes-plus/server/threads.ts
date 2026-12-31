import { randomUUID } from "node:crypto";
import type { PaseoAgent, PaseoAgentListOptions, PaseoApi } from "@getpaseo/client";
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
import { decidePermission, pickLaunch } from "./agent-config.js";
import { countTurnsBehind, createSearchTool, readContext, readUpdates, type TextAttachment } from "./context.js";
import { captureBaseline, finishEdit, undoBlocked, undoEdit, type Baseline, type EditRecord } from "./edits.js";
import { findRepo } from "./git.js";
import type { Store, StoredThread } from "./store.js";
import type { Watcher } from "./watch.js";

const THREAD_LABEL_KEY = "changes-plus";
const THREAD_LABEL_VALUE = "thread";
const TITLE_LIMIT = 60;
const SYSTEM_PROMPT = [
  "You answer questions about the selected diff lines attached to this thread.",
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
  return {
    type: "text",
    mimeType: "text/plain",
    title: `Mode: ${mode === "ask" ? "Ask" : "Edit"}`,
    text:
      mode === "ask"
        ? "Mode: Ask (read-only). Do not modify files or run mutating commands."
        : "Mode: Edit. Keep changes small and focused, and never commit.",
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
        return {
          id: stored.id,
          workspaceId: stored.workspaceId,
          agentId: stored.agentId,
          provider: stored.provider,
          model: stored.model,
          title: stored.title,
          status: stored.status,
          mode: stored.mode,
          anchor: stored.anchor,
          mainAgentId: stored.mainAgentId,
          createdAt: stored.createdAt,
          agentStatus: mapAgentStatus(agentById.get(stored.agentId)),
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

    const mode: ThreadMode = input.mode ?? "ask";
    const launch = pickLaunch(providerEntry ?? { provider });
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
    try {
      await context.paseo.workspaces.ref(input.workspaceId).agents.create({
        agentId,
        background: true,
        title,
        prompt: input.prompt,
        labels: { [THREAD_LABEL_KEY]: THREAD_LABEL_VALUE },
        attachments,
        config: {
          provider: `${provider}/${model}`,
          systemPrompt: SYSTEM_PROMPT,
          ...launch.config,
        },
      });
    } catch (error) {
      activeEdits.delete(agentId);
      await store.remove(threadId);
      throw error;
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
    if (fetched.agent.archivedAt) {
      await agentRef.unarchive();
    }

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
      if (!thread) return undefined;
      if (
        thread.mainAgentId &&
        request.purpose !== "history" &&
        request.capabilities.tools &&
        !request.capabilities.disabledTools?.includes("search_main_chat") &&
        !request.tools.some((tool) => tool.name === searchTool.name)
      ) {
        return {
          ...request,
          tools: [...request.tools, searchTool],
        };
      }
      return undefined;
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

    server.addHook("agent.message.before", async ({ request }, context) => {
      const thread = store.byAgent(request.agent.id);
      if (!thread) return undefined;
      if (thread.mode !== "edit") return undefined;
      if (activeEdits.has(thread.agentId)) return undefined;
      // Paseo fails open on thrown hook errors, so fail closed for Edit-mode diff threads.
      try {
        const repo = await findRepo(request.agent.cwd);
        if (!repo) {
          return { type: "deny", message: "This workspace is not a Git repository." };
        }
        const blocked = await getEditBlockReason(context.paseo, repo.root, thread.id);
        if (blocked) {
          return { type: "deny", message: blocked.slice(0, 350) };
        }
        const baseline = await captureBaseline(repo);
        activeEdits.set(thread.agentId, {
          threadId: thread.id,
          root: repo.root,
          baseline,
          mixed: false,
        });
        return { type: "allow" };
      } catch {
        return { type: "deny", message: "Edit check failed for diff thread." };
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
