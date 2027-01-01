import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, test } from "node:test";
import { promisify } from "node:util";
import type { PaseoAgent, PaseoApi, PaseoWorkspace } from "@getpaseo/client";
import type {
  PluginHookContext,
  PluginHookPayload,
  PluginHookResult,
  PluginHooks,
  PluginServerContext,
} from "@getpaseo/plugin/server";
import {
  createThreadRpc,
  deleteThreadRpc,
  listThreadsRpc,
  replyThreadRpc,
  undoEditRpc,
  updateThreadRpc,
  type Anchor,
} from "../shared/contracts.js";
import { openStore } from "./store.js";
import { registerThreads } from "./threads.js";
import { createWatcher } from "./watch.js";

const run = promisify(execFile);
const tempDirs: string[] = [];

after(async () => {
  for (const dir of tempDirs) {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

async function git(cwd: string, ...args: string[]): Promise<void> {
  await run(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd },
  );
}

async function makeRepo(fileContent = "hello\n"): Promise<string> {
  const dir = await makeTempDir("dt-threads-repo-");
  await git(dir, "init", "-q", "-b", "main");
  await fs.writeFile(path.join(dir, "a.txt"), fileContent, "utf8");
  await git(dir, "add", "-A");
  await git(dir, "commit", "-q", "-m", "init");
  return dir;
}

const sampleAnchor: Anchor = {
  scope: { kind: "uncommitted" },
  path: "a.txt",
  side: "new",
  startLine: 1,
  endLine: 1,
  lines: ["hello"],
  contextBefore: [],
  contextAfter: [],
  originalHunk: {
    oldStart: 1,
    oldCount: 1,
    newStart: 1,
    newCount: 1,
    lines: [{ type: "context", oldLine: 1, newLine: 1, text: "hello" }],
  },
};

function makeAgent(overrides: Partial<PaseoAgent> & { id: string; cwd: string }): PaseoAgent {
  return {
    provider: "claude",
    workspaceId: "ws-1",
    model: "claude-sonnet-4-5",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    lastUserMessageAt: null,
    status: "idle",
    capabilities: {
      supportsStreaming: true,
      supportsSessionPersistence: false,
      supportsDynamicModes: false,
      supportsMcpServers: false,
      supportsReasoningStream: false,
      supportsToolInvocations: false,
    },
    currentModeId: null,
    thinkingOptionId: null,
    availableModes: [],
    pendingPermissions: [],
    persistence: null,
    title: "Agent",
    labels: {},
    background: false,
    ...overrides,
  } as PaseoAgent;
}

interface HarnessOptions {
  workspaceDir: string;
  workspaceId?: string;
  agents?: PaseoAgent[];
  onCreateAgent?: (options: Record<string, unknown>) => Promise<void> | void;
  onApplyConfig?: (agentId: string, patch: Record<string, unknown>) => Promise<void> | void;
  onListAgents?: (options: Record<string, unknown>) => Promise<{
    entries: { agent: PaseoAgent }[];
    pageInfo: { nextCursor: string | null; prevCursor: string | null; hasMore: boolean };
  }>;
  sendCalls?: { agentId: string; text: string; options: unknown }[];
}

function makeHarness(options: HarnessOptions) {
  const workspaceId = options.workspaceId ?? "ws-1";
  const agents = new Map<string, PaseoAgent>((options.agents ?? []).map((a) => [a.id, a]));
  const createCalls: Record<string, unknown>[] = [];
  const applyConfigCalls: { agentId: string; patch: Record<string, unknown> }[] = [];
  const archivedAgents: string[] = [];
  const canceledAgents: string[] = [];
  const sendCalls = options.sendCalls ?? [];
  const rpcHandlers = new Map<string, (input: unknown, context: { paseo: PaseoApi }) => unknown>();
  const hooks = new Map<string, (payload: unknown, context: PluginHookContext) => Promise<unknown>>();
  const disposedHooks: string[] = [];
  const emitted: { workspaceId: string; changed: "diff" | "threads" }[] = [];

  const workspace = {
    id: workspaceId,
    workspaceDirectory: options.workspaceDir,
    projectRootPath: options.workspaceDir,
    baseBranch: "main",
  } as PaseoWorkspace;

  const paseo = {
    workspaces: {
      ref(id: string) {
        return {
          async refresh() {
            return id === workspaceId ? workspace : null;
          },
          agents: {
            async create(createOpts: Record<string, unknown>) {
              createCalls.push(createOpts);
              await options.onCreateAgent?.(createOpts);
              const cfg =
                (createOpts.config as {
                  provider?: string;
                  modeId?: string | null;
                  thinkingOptionId?: string | null;
                  options?: Record<string, unknown>;
                } | undefined) ?? {};
              const slash = cfg.provider?.indexOf("/") ?? -1;
              const created = makeAgent({
                id: createOpts.agentId as string,
                cwd: options.workspaceDir,
                workspaceId,
                ...(slash > 0
                  ? { provider: cfg.provider!.slice(0, slash), model: cfg.provider!.slice(slash + 1) }
                  : {}),
                background: Boolean(createOpts.background),
                labels: (createOpts.labels as Record<string, string>) ?? {},
                title: (createOpts.title as string) ?? null,
                currentModeId: cfg.modeId ?? null,
                thinkingOptionId: cfg.thinkingOptionId ?? null,
                options: cfg.options ?? {},
              });
              agents.set(created.id, created);
              return { id: created.id };
            },
          },
        };
      },
    },
    agents: {
      async list(listOpts: Record<string, unknown> = {}) {
        if (options.onListAgents) {
          return options.onListAgents(listOpts);
        }
        const filter = (listOpts.filter as Record<string, unknown>) ?? {};
        const includeBackground = Boolean(listOpts.includeBackground ?? filter.includeBackground);
        const includeArchived = Boolean(filter.includeArchived);
        const statuses = filter.statuses as string[] | undefined;
        const labels = filter.labels as Record<string, string> | undefined;
        const wsFilter = filter.workspaceId as string | undefined;

        const filtered = [...agents.values()].filter((agent) => {
          if (!includeBackground && agent.background) return false;
          if (!includeArchived && agent.archivedAt) return false;
          if (wsFilter && agent.workspaceId !== wsFilter) return false;
          if (statuses && !statuses.includes(agent.status)) return false;
          if (labels) {
            for (const [k, v] of Object.entries(labels)) {
              if (agent.labels[k] !== v) return false;
            }
          }
          return true;
        });

        return {
          entries: filtered.map((agent) => ({ agent })),
          pageInfo: { nextCursor: null, prevCursor: null, hasMore: false },
        };
      },
      ref(agentId: string) {
        return {
          async refresh() {
            const agent = agents.get(agentId);
            return agent ? { agent, project: null } : null;
          },
          async send(text: string, sendOpts: unknown) {
            sendCalls.push({ agentId, text, options: sendOpts });
          },
          async cancel() {
            canceledAgents.push(agentId);
          },
          async archive() {
            archivedAgents.push(agentId);
            const agent = agents.get(agentId);
            if (agent) {
              agents.set(agentId, { ...agent, archivedAt: "2026-01-01T00:00:01.000Z" });
            }
            return { archivedAt: "2026-01-01T00:00:01.000Z" };
          },
          async unarchive() {
            const agent = agents.get(agentId);
            if (agent) {
              agents.set(agentId, { ...agent, archivedAt: null });
            }
          },
          async applyConfig(patch: Record<string, unknown>) {
            applyConfigCalls.push({ agentId, patch });
            await options.onApplyConfig?.(agentId, patch);
            const agent = agents.get(agentId);
            if (agent) {
              const nextOptions = { ...(agent.options ?? {}) } as Record<string, unknown>;
              if (patch.options && typeof patch.options === "object") {
                for (const [k, v] of Object.entries(patch.options as Record<string, unknown>)) {
                  if (v === null) delete nextOptions[k];
                  else nextOptions[k] = v;
                }
              }
              agents.set(agentId, {
                ...agent,
                ...(typeof patch.modeId === "string" ? { currentModeId: patch.modeId } : {}),
                options: nextOptions,
              });
            }
            return { agent: agents.get(agentId) };
          },
          timeline: {
            async refetch() {
              return { entries: [], endCursor: null, reset: false, staleCursor: false, hasNewer: false, epoch: "e1" };
            },
            async listPrompts() {
              return { epoch: "e1", prompts: [] };
            },
          },
          async buildForkContext() {
            return { attachment: null, itemCount: 0, boundaryMessageId: null, boundaryCursor: null };
          },
        };
      },
    },
    providers: {
      async snapshot() {
        return {
          entries: [
            {
              provider: "claude",
              status: "ready",
              enabled: true,
              models: [{ provider: "claude", id: "claude-sonnet-4-5", label: "Sonnet", isDefault: true }],
              modes: [],
            },
          ],
        };
      },
    },
  } as unknown as PaseoApi;

  const server = {
    handle(contract: { name: string }, handler: (input: unknown, context: { paseo: PaseoApi }) => unknown) {
      rpcHandlers.set(contract.name, handler);
    },
    addHook(name: string, handler: (payload: unknown, context: PluginHookContext) => Promise<unknown>) {
      hooks.set(name, handler);
      return () => {
        disposedHooks.push(name);
      };
    },
  } as unknown as PluginServerContext;

  const watcher = {
    subscribe: () => () => undefined,
    emit(wsId: string, changed: "diff" | "threads") {
      emitted.push({ workspaceId: wsId, changed });
    },
    stop() {},
  };

  const hookContext = {
    paseo,
    signal: new AbortController().signal,
    account: { id: "acct-1", service: false, label: "Test", permissions: [], metadata: {} },
    origin: {},
  } as PluginHookContext;

  return {
    paseo,
    server,
    watcher,
    agents,
    createCalls,
    applyConfigCalls,
    archivedAgents,
    canceledAgents,
    sendCalls,
    emitted,
    disposedHooks,
    async call<T>(contract: { name: string }, input: unknown): Promise<T> {
      const handler = rpcHandlers.get(contract.name);
      assert.ok(handler, `missing handler ${contract.name}`);
      return (await handler(input, { paseo })) as T;
    },
    async fire<Name extends keyof PluginHooks>(
      name: Name,
      payload: PluginHookPayload<Name>,
      ctx: PluginHookContext = hookContext,
    ): Promise<PluginHookResult<Name>> {
      const handler = hooks.get(name);
      assert.ok(handler, `missing hook ${name}`);
      return (await handler(payload, ctx)) as PluginHookResult<Name>;
    },
  };
}

describe("threads and watch", () => {
  test("stores thread before agents.create and removes it if creation throws", async () => {
    const repoDir = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);

    let seenBeforeCreate = false;
    const harness = makeHarness({
      workspaceDir: repoDir,
      onCreateAgent(opts) {
        seenBeforeCreate = store.byAgent(opts.agentId as string) !== undefined;
        throw new Error("create boom");
      },
    });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    await assert.rejects(
      () =>
        harness.call(createThreadRpc, {
          workspaceId: "ws-1",
          anchor: sampleAnchor,
          prompt: "Explain this line",
          mainAgentId: null,
        }),
      /create boom/,
    );

    assert.equal(seenBeforeCreate, true);
    assert.equal(store.list("ws-1").length, 0);
    dispose();
    assert.equal(harness.disposedHooks.length, 4);
  });

  test("agents.create sets background, label, no parent, genui opt-out, and plain-Markdown guidance", async () => {
    const repoDir = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Check this",
      mainAgentId: null,
    });

    assert.equal(harness.createCalls.length, 1);
    const call = harness.createCalls[0];
    assert.equal(call.background, true);
    assert.deepEqual(call.labels, { "changes-plus": "thread" });
    assert.equal("parent" in call, false);
    assert.equal("metadata" in call, false);
    const config = call.config as { systemPrompt?: string };
    assert.ok(config.systemPrompt?.includes("[paseo-plugin-genui:off]"));
    assert.ok(config.systemPrompt?.includes("Use short, plain Markdown."));
    assert.ok(store.get(threadId));
    dispose();
  });

  test("agents.create inherits thinkingOptionId from main agent and lists it on ThreadView", async () => {
    const repoDir = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const mainAgent = makeAgent({
      id: "main-1",
      cwd: repoDir,
      model: "claude-opus-4-6",
      thinkingOptionId: "high",
    });
    const harness = makeHarness({ workspaceDir: repoDir, agents: [mainAgent] });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Why is this needed?",
      mainAgentId: "main-1",
    });

    const config = harness.createCalls[0].config as { provider?: string; thinkingOptionId?: string };
    assert.equal(config.provider, "claude/claude-opus-4-6");
    assert.equal(config.thinkingOptionId, "high");
    assert.equal(harness.createCalls[0].parent, "main-1");
    assert.equal(harness.createCalls[0].background, true);

    const listed = await harness.call<{
      threads: { id: string; model: string; thinking: string | null; agentStatus: string }[];
    }>(listThreadsRpc, { workspaceId: "ws-1" });
    assert.equal(listed.threads.length, 1);
    assert.equal(listed.threads[0].id, threadId);
    assert.equal(listed.threads[0].model, "claude-opus-4-6");
    assert.equal(listed.threads[0].thinking, "high");

    // Simulate parent archive cascade archiving the thread agent: it should stay idle (resumable), not missing.
    const stored = store.get(threadId)!;
    await harness.paseo.agents.ref(stored.agentId).archive();
    const afterArchive = await harness.call<{ threads: { id: string; agentStatus: string }[] }>(
      listThreadsRpc,
      { workspaceId: "ws-1" },
    );
    assert.equal(afterArchive.threads[0].agentStatus, "idle");
    dispose();
  });

  test("switching Ask <-> Edit applies Auto mode (with acceptEdits fallback) and clears Ask restrictions", async () => {
    const repoDir = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({
      workspaceDir: repoDir,
      onApplyConfig(_agentId, patch) {
        if (patch.modeId === "auto") {
          throw new Error("Auto mode unavailable for this plan");
        }
      },
    });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Explain this",
      mainAgentId: null,
      mode: "ask",
    });

    const createConfig = harness.createCalls[0].config as { modeId?: string; options?: Record<string, unknown> };
    assert.equal(createConfig.modeId, "default");
    assert.ok(createConfig.options?.settings);

    await harness.call(updateThreadRpc, { threadId, mode: "edit" });

    assert.equal(harness.applyConfigCalls.length, 2);
    assert.deepEqual(harness.applyConfigCalls[0].patch, { modeId: "auto", options: { settings: null } });
    assert.deepEqual(harness.applyConfigCalls[1].patch, { modeId: "acceptEdits", options: { settings: null } });

    await harness.call(updateThreadRpc, { threadId, mode: "ask" });

    assert.equal(harness.applyConfigCalls.length, 3);
    assert.equal(harness.applyConfigCalls[2].patch.modeId, "default");
    assert.ok((harness.applyConfigCalls[2].patch.options as Record<string, unknown>)?.settings);
    dispose();
  });

  test("threads.create with mode edit persists mode, captures baseline for turn 1 undo, and respects edit lock", async () => {
    const repoDir = await makeRepo("before\n");
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Change hello to world",
      mainAgentId: null,
      mode: "edit",
    });

    const thread = store.get(threadId)!;
    assert.equal(thread.mode, "edit");
    const attachments = harness.createCalls[0].attachments as { title: string }[];
    assert.ok(attachments.some((attachment) => attachment.title === "Mode: Edit"));

    await fs.writeFile(path.join(repoDir, "a.txt"), "after\n", "utf8");
    await harness.fire("agent.turn.after", {
      agent: {
        id: thread.agentId,
        workspaceId: "ws-1",
        parentAgentId: null,
        provider: "claude",
        cwd: repoDir,
        title: thread.title,
        background: true,
        metadata: {},
      },
      turnId: "turn-1",
      outcome: { kind: "completed" },
    });

    const undoResult = await harness.call<{ restored: string[] }>(undoEditRpc, { threadId });
    assert.deepEqual(undoResult.restored, ["a.txt"]);
    assert.equal(await fs.readFile(path.join(repoDir, "a.txt"), "utf8"), "before\n");

    const runningMain = makeAgent({ id: "main-running", cwd: repoDir, status: "running" });
    harness.agents.set(runningMain.id, runningMain);
    await assert.rejects(
      () =>
        harness.call(createThreadRpc, {
          workspaceId: "ws-1",
          anchor: sampleAnchor,
          prompt: "Blocked edit",
          mainAgentId: null,
          mode: "edit",
        }),
      /Main agent is running/,
    );
    assert.equal(harness.createCalls.length, 1);
    assert.equal(store.list("ws-1").length, 1);
    dispose();
  });

  test("threads.create with mode edit clears active edit if agents.create throws", async () => {
    const repoDir = await makeRepo("before\n");
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({
      workspaceDir: repoDir,
      onCreateAgent() {
        throw new Error("create failed");
      },
    });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    await assert.rejects(
      () =>
        harness.call(createThreadRpc, {
          workspaceId: "ws-1",
          anchor: sampleAnchor,
          prompt: "Fail edit",
          mainAgentId: null,
          mode: "edit",
        }),
      /create failed/,
    );
    assert.equal(store.list("ws-1").length, 0);
    const list = await harness.call<{ editBlocked: string | null }>(listThreadsRpc, {
      workspaceId: "ws-1",
    });
    assert.equal(list.editBlocked, null);
    dispose();
  });

  test("threads.reply refuses while the thread agent is running", async () => {
    const repoDir = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Check this",
      mainAgentId: null,
    });
    const thread = store.get(threadId)!;
    harness.agents.set(thread.agentId, { ...harness.agents.get(thread.agentId)!, status: "running" });

    await assert.rejects(
      () => harness.call(replyThreadRpc, { threadId, text: "Follow up" }),
      /already running/,
    );
    assert.equal(harness.sendCalls.length, 0);
    dispose();
  });

  test("edit lock blocks same repo root (across pages) and ignores different repo", async () => {
    const repoA = await makeRepo();
    const repoB = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);

    const otherRepoRunning = makeAgent({ id: "other-running", cwd: repoB, status: "running" });
    const sameRepoRunning = makeAgent({ id: "same-running", cwd: repoA, status: "running" });
    let pageCalls = 0;

    const harness = makeHarness({
      workspaceDir: repoA,
      async onListAgents(opts) {
        const filter = (opts.filter as Record<string, unknown>) ?? {};
        if (Array.isArray(filter.statuses)) {
          pageCalls += 1;
          const cursor = (opts.page as { cursor?: string } | undefined)?.cursor;
          if (!cursor) {
            return {
              entries: [{ agent: otherRepoRunning }],
              pageInfo: { nextCursor: "page-2", prevCursor: null, hasMore: true },
            };
          }
          return {
            entries: [{ agent: sameRepoRunning }],
            pageInfo: { nextCursor: null, prevCursor: "page-1", hasMore: false },
          };
        }
        return { entries: [], pageInfo: { nextCursor: null, prevCursor: null, hasMore: false } };
      },
    });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const blockedList = await harness.call<{ editBlocked: string | null }>(listThreadsRpc, {
      workspaceId: "ws-1",
    });
    assert.match(blockedList.editBlocked ?? "", /Main agent is running/);
    assert.equal(pageCalls, 2);

    const harnessOtherRepo = makeHarness({
      workspaceDir: repoA,
      agents: [otherRepoRunning],
    });
    const dispose2 = registerThreads(harnessOtherRepo.server, store, harnessOtherRepo.watcher);
    const unblockedList = await harnessOtherRepo.call<{ editBlocked: string | null }>(listThreadsRpc, {
      workspaceId: "ws-1",
    });
    assert.equal(unblockedList.editBlocked, null);

    dispose();
    dispose2();
  });

  test("agent.permission.before fails closed for thread agents and passes through non-threads", async () => {
    const repoDir = await makeRepo();
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Check this",
      mainAgentId: null,
    });
    await harness.call(updateThreadRpc, { threadId, mode: "edit" });
    const thread = store.get(threadId)!;

    const permissionRequest = {
      id: "perm-1",
      kind: "tool",
      name: "Edit",
      input: {},
      detail: { type: "edit", filePath: "a.txt" },
    } as PluginHookPayload<"agent.permission.before">["request"];

    const nonThreadResult = await harness.fire("agent.permission.before", {
      agent: {
        id: "not-a-thread",
        workspaceId: "ws-1",
        parentAgentId: null,
        provider: "claude",
        cwd: repoDir,
        title: "Main",
        background: false,
        metadata: {},
      },
      request: permissionRequest,
    });
    assert.equal(nonThreadResult, undefined);

    const brokenPaseo = {
      agents: {
        async list() {
          throw new Error("list exploded");
        },
      },
    } as unknown as PaseoApi;
    const threadResult = await harness.fire(
      "agent.permission.before",
      {
        agent: {
          id: thread.agentId,
          workspaceId: "ws-1",
          parentAgentId: null,
          provider: "claude",
          cwd: repoDir,
          title: thread.title,
          background: true,
          metadata: {},
        },
        request: permissionRequest,
      },
      {
        paseo: brokenPaseo,
        signal: new AbortController().signal,
        account: { id: "acct-1", service: false, label: "Test", permissions: [], metadata: {} },
        origin: {},
      },
    );
    assert.deepEqual(threadResult, {
      type: "deny",
      message: "Permission check failed for diff thread.",
    });
    dispose();
  });

  test("agent.open.before appends plain-Markdown instruction and search tool without duplicating", async () => {
    const repoDir = await makeRepo("before\n");
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Explain this",
      mainAgentId: null,
    });
    const thread = store.get(threadId)!;

    const baseRequest = {
      agentId: thread.agentId,
      workspaceId: "ws-1",
      provider: "claude",
      cwd: repoDir,
      reason: "resume" as const,
      purpose: "interactive" as const,
      title: thread.title,
      background: true,
      labels: {},
      metadata: {},
      capabilities: {
        tools: true,
        disabledTools: [],
        appendSystemPrompt: true,
        mcpServers: false,
      },
      appendSystemPrompt: ["Existing instruction"],
      tools: [],
      env: {},
      mcpServers: {},
    };

    const updated = await harness.fire("agent.open.before", { request: baseRequest });
    assert.ok(updated);
    assert.equal(updated.tools.length, 0);
    assert.equal(updated.appendSystemPrompt?.length, 2);
    assert.ok(updated.appendSystemPrompt?.[1].includes("Use short, plain Markdown."));

    const secondPass = await harness.fire("agent.open.before", {
      request: { ...baseRequest, appendSystemPrompt: updated.appendSystemPrompt },
    });
    assert.equal(secondPass, undefined);

    const historyPass = await harness.fire("agent.open.before", {
      request: { ...baseRequest, purpose: "history" },
    });
    assert.equal(historyPass, undefined);

    dispose();
  });

  test("edit, turn.after, list summary (no before.content), and undo restore file", async () => {
    const repoDir = await makeRepo("before\n");
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Edit a.txt",
      mainAgentId: null,
    });
    await harness.call(updateThreadRpc, { threadId, mode: "edit" });
    const thread = store.get(threadId)!;

    await harness.call(replyThreadRpc, { threadId, text: "Change it" });
    await fs.writeFile(path.join(repoDir, "a.txt"), "after\n", "utf8");
    await harness.fire("agent.turn.after", {
      agent: {
        id: thread.agentId,
        workspaceId: "ws-1",
        parentAgentId: null,
        provider: "claude",
        cwd: repoDir,
        title: thread.title,
        background: true,
        metadata: {},
      },
      turnId: "turn-1",
      outcome: { kind: "completed" },
    });

    const list = await harness.call<{
      threads: { id: string; lastEdit: Record<string, unknown> | null }[];
      editBlocked: string | null;
    }>(listThreadsRpc, { workspaceId: "ws-1" });
    assert.equal(list.threads.length, 1);
    const lastEdit = list.threads[0].lastEdit!;
    assert.ok(lastEdit);
    assert.equal(lastEdit.undone, false);
    assert.equal(lastEdit.undoBlocked, null);
    assert.equal(JSON.stringify(lastEdit).includes("before"), false);
    assert.deepEqual(lastEdit.files, [{ path: "a.txt", additions: 1, deletions: 1 }]);

    const undoResult = await harness.call<{ restored: string[] }>(undoEditRpc, { threadId });
    assert.deepEqual(undoResult.restored, ["a.txt"]);
    assert.equal(await fs.readFile(path.join(repoDir, "a.txt"), "utf8"), "before\n");

    dispose();
  });

  test("mixed edit blocks undo when a non-background agent starts during the edit", async () => {
    const repoDir = await makeRepo("before\n");
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Edit a.txt",
      mainAgentId: null,
    });
    await harness.call(updateThreadRpc, { threadId, mode: "edit" });
    const thread = store.get(threadId)!;

    await harness.call(replyThreadRpc, { threadId, text: "Change it" });
    await harness.fire("agent.turn.before", {
      agent: {
        id: "main-agent",
        workspaceId: "ws-1",
        parentAgentId: null,
        provider: "claude",
        cwd: repoDir,
        title: "Main",
        background: false,
        metadata: {},
      },
      turnId: "main-turn",
    });
    await fs.writeFile(path.join(repoDir, "a.txt"), "after\n", "utf8");
    await harness.fire("agent.turn.after", {
      agent: {
        id: thread.agentId,
        workspaceId: "ws-1",
        parentAgentId: null,
        provider: "claude",
        cwd: repoDir,
        title: thread.title,
        background: true,
        metadata: {},
      },
      turnId: "turn-1",
      outcome: { kind: "completed" },
    });

    await assert.rejects(() => harness.call(undoEditRpc, { threadId }), /Another agent was working/);
    assert.equal(await fs.readFile(path.join(repoDir, "a.txt"), "utf8"), "after\n");
    dispose();
  });

  test("threads.delete archives the agent and removes store and undo files", async () => {
    const repoDir = await makeRepo("before\n");
    const dataDir = await makeTempDir("dt-threads-data-");
    const store = await openStore(dataDir);
    const harness = makeHarness({ workspaceDir: repoDir });
    const dispose = registerThreads(harness.server, store, harness.watcher);

    const { threadId } = await harness.call<{ threadId: string }>(createThreadRpc, {
      workspaceId: "ws-1",
      anchor: sampleAnchor,
      prompt: "Delete me",
      mainAgentId: null,
    });
    const thread = store.get(threadId)!;
    await store.writeUndo(threadId, { root: repoDir, head: null, mixed: false, undone: false, files: [] });

    await harness.call(deleteThreadRpc, { threadId });

    assert.deepEqual(harness.canceledAgents, [thread.agentId]);
    assert.deepEqual(harness.archivedAgents, [thread.agentId]);
    assert.equal(store.get(threadId), undefined);
    assert.equal(await store.readUndo(threadId), null);
    await assert.rejects(() => fs.access(path.join(dataDir, "undo", `${threadId}.json`)));
    dispose();
  });

  test("createWatcher polls, emits on fingerprint change, and stops when unsubscribed", async () => {
    let value = "v1";
    let polls = 0;
    const events: { changed: "diff" | "threads" }[] = [];
    const watcher = createWatcher(async () => {
      polls += 1;
      return value;
    }, 15);

    const unsub = watcher.subscribe("ws-1", "/repo", (event) => {
      events.push(event);
    });

    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(events.length, 0);
    assert.ok(polls >= 1);

    value = "v2";
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.deepEqual(events, [{ changed: "diff" }]);

    unsub();
    const pollsAfterUnsub = polls;
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(polls, pollsAfterUnsub);
    watcher.stop();
  });
});
