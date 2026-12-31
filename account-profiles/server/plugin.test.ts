import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import type { PluginHookContext, PluginServerContext, PluginSessionOpenRequest } from "@getpaseo/plugin/server";
import { hashAccountKey } from "@getpaseo/plugin/server/usage";
import { createServerPlugin, type AccountProfilesDeps } from "./plugin.js";
import { claudeKeychainService, type RunCommand } from "./auth-probes.js";
import type { GitRemoteLookup } from "./git-remote.js";
import { PARENT_AGENT_LABEL } from "../shared/providers.js";
import { seedState } from "./store.js";

type PaseoApi = PluginHookContext["paseo"];
type AnyHandler = (input: unknown, context: unknown) => unknown;

interface FakeAgentRecord {
  id: string;
  provider: string;
  cwd: string;
  workspaceId?: string;
  labels: Record<string, string>;
  metadata: Record<string, unknown>;
  model: string | null;
  currentModeId: string | null;
  thinkingOptionId: string | null;
  options?: Record<string, unknown>;
  status?: "idle" | "running" | "error" | "initializing" | "closed";
  activeTurn?: { turnId: string; startedAt: string | null } | null;
  persistence?: { provider: string; sessionId: string } | null;
  runtimeInfo?: { provider: string; sessionId: string | null };
  backgroundWorkIds?: string[];
  archivedAt?: string | null;
  /** Leaves the chat out of the list, as Paseo does when its provider is off. */
  unlisted?: boolean;
  /** Timeline pages, newest first. */
  timelinePages?: Array<Array<{ item: { type: string; text?: string } }>>;
  /** Answers every request for an older page with the newest one, as Paseo does after a rewind. */
  timelineResets?: boolean;
  timelineThrows?: Error;
}

interface FakeWorkspaceRecord {
  projectId: string;
  projectRootPath: string;
  workspaceDirectory?: string;
}

interface Scenario {
  workspaces?: Record<string, FakeWorkspaceRecord>;
  projects?: Array<{ projectId: string; projectRootPath: string }>;
  agents?: Record<string, FakeAgentRecord>;
  gitRemote?: { kind: "ok"; url: string } | { kind: "none" } | { kind: "error"; message: string };
  gitRemoteFn?: GitRemoteLookup;
  runCommand?: RunCommand;
  fetch?: typeof fetch;
  now?: () => number;
  preWrite?: (stateFile: string) => void;
  prepareIntervalMs?: number;
  onReload?: (agentId: string) => Promise<void>;
  /** Installs the Claude and Codex CLIs and signs both seeded profiles in to every provider. */
  signedIn?: boolean;
  /** Extra daemon environment. */
  env?: (home: string) => Record<string, string>;
  platform?: NodeJS.Platform;
}

const DEFAULT_WORKSPACES: Record<string, FakeWorkspaceRecord> = {
  "ws-1": { projectId: "proj-app", projectRootPath: "/repos/app", workspaceDirectory: "/repos/app" },
};

const DEFAULT_PROJECTS = [
  { projectId: "proj-app", projectRootPath: "/repos/app" },
  { projectId: "proj-api", projectRootPath: "/repos/api" },
];

const AGENT_USAGE_JSON = JSON.stringify({
  status: "SUCCESS",
  command: {
    name: "usage",
    data: {
      groups: [{ name: "Gemini models", buckets: [{ name: "Requests remaining", window: "5h", remaining_fraction: 0.5, reset_time: null }] }],
    },
  },
});

interface RegisteredUsageSource {
  id: string;
  label: string;
  icon?: string;
  provider?: string;
  providers?: readonly string[];
  refresh?: string;
  cacheTtlMs?: number;
  discover: (scope: unknown) => Promise<unknown[]>;
  fetch: (input: unknown) => Promise<unknown>;
}

function createFakeServer() {
  const hooks = new Map<string, AnyHandler>();
  const rpcs = new Map<string, AnyHandler>();
  const usageSources = new Map<string, RegisteredUsageSource>();
  const server = {
    addHook(name: string, handler: AnyHandler) {
      hooks.set(name, handler);
      return () => {
        hooks.delete(name);
      };
    },
    on: () => () => undefined,
    before: () => () => undefined,
    handle(contract: { name: string }, handler: AnyHandler) {
      rpcs.set(contract.name, handler);
    },
    registerSettings: () => {
      throw new Error("registerSettings is not used by Account Profiles");
    },
    registerProvider: () => undefined,
    registerUsageSource(source: RegisteredUsageSource) {
      usageSources.set(source.id, source);
    },
    registerWorktreeManager: () => () => undefined,
    registerTunnelProvider: () => () => undefined,
    notifications: {},
  };
  return {
    server: server as unknown as PluginServerContext,
    hooks,
    rpcs,
    usageSources,
    usage: (id = "account-profiles-antigravity") => usageSources.get(id) ?? null,
  };
}

function createFakePaseo(scenario: Scenario) {
  const workspaces = scenario.workspaces ?? DEFAULT_WORKSPACES;
  const projects = scenario.projects ?? DEFAULT_PROJECTS;
  const agents = scenario.agents ?? {};
  const agentCreates: Array<Record<string, unknown>> = [];
  const terminalCreates: Array<Record<string, unknown>> = [];
  const reloadCalls: string[] = [];
  const timelineCalls: Array<{ agentId: string; options: unknown }> = [];
  const metadataWrites: Array<{ agentId: string; patch: Record<string, unknown> }> = [];
  const api = {
    workspaces: {
      ref(id: string) {
        return {
          refresh: async () => (workspaces[id] === undefined ? null : { id, name: id, ...workspaces[id] }),
          agents: {
            create: async (options: Record<string, unknown>) => {
              agentCreates.push({ workspaceId: id, ...options });
              return { id: "agent-new" };
            },
          },
          terminals: {
            create: async (options: Record<string, unknown>) => {
              terminalCreates.push({ workspaceId: id, ...options });
              return { id: "terminal-1" };
            },
          },
        };
      },
    },
    projects: {
      list: async () => ({
        requestId: "list",
        projects: projects.map((project) => ({ ...project, projectDisplayName: project.projectId, projectKind: "git" })),
      }),
    },
    agents: {
      list: async () => ({
        entries: Object.values(agents)
          .filter((agent) => agent.unlisted !== true && (agent.archivedAt ?? null) === null)
          .map((agent) => ({ agent })),
        pageInfo: { nextCursor: null },
      }),
      ref(id: string) {
        return {
          refresh: async () => {
            const agent = agents[id];
            if (agent === undefined) return null;
            const work = agent.backgroundWorkIds;
            return { agent: work === undefined ? agent : { ...agent, backgroundWork: { count: work.length } }, project: null };
          },
          reload: async () => {
            reloadCalls.push(id);
            if (scenario.onReload !== undefined) await scenario.onReload(id);
            return agents[id] === undefined ? null : { agent: agents[id], project: null };
          },
          setMetadata: async (patch: Record<string, unknown>) => {
            metadataWrites.push({ agentId: id, patch });
            const agent = agents[id] as { metadata?: Record<string, unknown> } | undefined;
            if (agent) agent.metadata = { ...(agent.metadata ?? {}), ...patch };
          },
          backgroundWork: {
            list: async () => {
              const work = agents[id]?.backgroundWorkIds;
              if (work === undefined) throw new Error("Background work inventory is unavailable");
              return work.map((workId) => ({ id: workId }));
            },
          },
          timeline: {
            refetch: async (options?: unknown) => {
              timelineCalls.push({ agentId: id, options });
              const agent = agents[id];
              if (agent?.timelineThrows !== undefined) throw agent.timelineThrows;
              const pages = agent?.timelinePages ?? [];
              const index = (options as { cursor?: { seq: number } }).cursor?.seq ?? 0;
              if (index > 0 && agent?.timelineResets === true) {
                return { entries: pages[0] ?? [], hasOlder: false, startCursor: null, reset: true };
              }
              return {
                entries: pages[index] ?? [],
                hasOlder: index + 1 < pages.length,
                startCursor: { epoch: "e", seq: index + 1 },
                reset: false,
              };
            },
          },
        };
      },
    },
  };
  return { paseo: api as unknown as PaseoApi, agentCreates, terminalCreates, reloadCalls, timelineCalls, metadataWrites };
}

function installCli(binDir: string, name: string): void {
  writeFileSync(path.join(binDir, name), "#!/bin/sh\nexit 0\n");
  chmodSync(path.join(binDir, name), 0o755);
}

async function harness(t: TestContext, scenario: Scenario = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ap-plugin-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const dataDir = path.join(root, "data");
  const binDir = path.join(root, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  // The usage source only needs `agy` to exist on PATH; its runs are answered by the fake runCommand.
  writeFileSync(path.join(binDir, "agy"), "#!/bin/sh\nexit 0\n");
  chmodSync(path.join(binDir, "agy"), 0o755);
  if (scenario.signedIn === true) {
    for (const name of ["claude", "codex"]) installCli(binDir, name);
    for (const codexDir of [path.join(home, ".codex"), path.join(dataDir, "profiles", "work", "codex")]) {
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(path.join(codexDir, "auth.json"), JSON.stringify({ OPENAI_API_KEY: "test-key" }));
    }
  }
  const stateFile = path.join(dataDir, "state.json");
  if (scenario.preWrite !== undefined) {
    mkdirSync(dataDir, { recursive: true });
    scenario.preWrite(stateFile);
  }

  const fake = createFakeServer();
  const paseo = createFakePaseo(scenario);
  const logs: string[] = [];
  const git = scenario.gitRemote ?? { kind: "none" as const };
  const defaultRunCommand: RunCommand = async (_file, args) => {
    if (args[0] === "usage") return { exitCode: 0, stdout: AGENT_USAGE_JSON, stderr: "" };
    if (scenario.signedIn === true && args[0] === "auth") return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true }), stderr: "" };
    if (scenario.signedIn === true && args[0] === "login") return { exitCode: 0, stdout: "Signed in as alex@example.com", stderr: "" };
    throw new Error(`unexpected command ${args.join(" ")}`);
  };
  const deps: Partial<AccountProfilesDeps> = {
    env: { PATH: binDir, ...scenario.env?.(home) },
    homeDir: home,
    paseoHome: path.join(root, "paseo"),
    dataDir,
    platform: scenario.platform ?? "linux",
    runCommand: scenario.runCommand ?? defaultRunCommand,
    gitRemote: scenario.gitRemoteFn ?? (async () => git),
    fetch: scenario.fetch,
    now: scenario.now ?? (() => 1_000),
    prepareIntervalMs: scenario.prepareIntervalMs ?? 0,
    log: (message) => logs.push(message),
  };
  const dispose = createServerPlugin(fake.server, deps);
  t.after(() => dispose());

  const shimBinDir = path.join(dataDir, "bin");
  const ctx = { paseo: paseo.paseo };

  return {
    ...fake,
    ...paseo,
    home,
    binDir,
    dataDir,
    stateFile,
    shimBinDir,
    logs,
    readState: () => JSON.parse(readFileSync(stateFile, "utf8")) as Record<string, any>,
    open: (overrides: Record<string, unknown> = {}): Promise<OpenOutcome> => {
      const request = { ...baseRequest(), ...overrides } as unknown as PluginSessionOpenRequest;
      const hook = fake.hooks.get("agent.open.before");
      if (hook === undefined) throw new Error("agent.open.before is not registered");
      return Promise.resolve(hook({ request }, { ...ctx, signal: new AbortController().signal }) as OpenOutcome);
    },
    rpc: (name: string, input: unknown, context: object = ctx) => {
      const handler = fake.rpcs.get(name);
      if (handler === undefined) throw new Error(`RPC ${name} is not registered`);
      return Promise.resolve(handler(input, context));
    },
  };
}

type Harness = Awaited<ReturnType<typeof harness>>;

/** What the open hook returns: the env and wrap Paseo should launch with, or undefined when the hook changed nothing. */
type OpenOutcome = { env: Record<string, string>; wrap?: string[] } | undefined;

function baseRequest(): Record<string, unknown> {
  return {
    agentId: "agent-1",
    workspaceId: "ws-1",
    provider: "codex",
    cwd: "/repos/app",
    title: null,
    background: false,
    labels: {},
    metadata: {},
    capabilities: { tools: true, disabledTools: [], appendSystemPrompt: true, mcpServers: true },
    tools: [],
    mcpServers: {},
    reason: "create",
    purpose: "interactive",
    env: {},
  };
}

function profileDir(h: Harness, profileId: string, provider: "claude" | "codex" | "agy"): string {
  const folder = provider === "claude" ? "claude" : provider === "codex" ? "codex" : "antigravity-home";
  return path.join(h.dataDir, "profiles", profileId, folder);
}

async function assignWork(h: Harness, projectId = "proj-app", profileId: string | null = "work") {
  await h.rpc("projects.assign", { projectId, profileId });
}

test("a new Codex agent in a project assigned to Work pins Work and runs in Work's folders", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  const result = await h.open({});
  assert.equal(result?.env.CODEX_HOME, profileDir(h, "work", "codex"));
  const pin = h.readState().agentPins["agent-1"];
  assert.deepEqual(
    { profileId: pin.profileId, source: pin.source },
    { profileId: "work", source: "project_assignment" },
  );
});

test("the identity stamper writes the agent ID to agent metadata once", async (t) => {
  const h = await harness(t, {
    agents: {
      "agent-1": {
        id: "agent-1",
        provider: "codex",
        cwd: "/repos/app",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
      },
    },
  });
  await assignWork(h);
  await h.open({});
  const turnBefore = h.hooks.get("agent.turn.before");
  if (turnBefore === undefined) throw new Error("agent.turn.before is not registered");
  await turnBefore({ agent: { id: "agent-1" } }, { paseo: h.paseo });
  for (let attempt = 0; attempt < 50 && h.metadataWrites.length === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.deepEqual(h.metadataWrites, [
    { agentId: "agent-1", patch: { "account-profiles.agentId": "agent-1" } },
  ]);
  await turnBefore({ agent: { id: "agent-1" } }, { paseo: h.paseo });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(h.metadataWrites.length, 1);
});

test("a resumed agent with no pin goes to the host-default profile and gets no isolated folders", async (t) => {
  const h = await harness(t);
  const result = await h.open({ agentId: "old-1", provider: "claude", reason: "resume", workspaceId: "ws-1" });
  assert.equal(result?.env.CLAUDE_CONFIG_DIR, undefined);
  assert.equal(result?.wrap, undefined);
  const pin = h.readState().agentPins["old-1"];
  assert.deepEqual({ profileId: pin.profileId, source: pin.source }, { profileId: "personal", source: "pre_install_default" });
});

test("an imported session gets the import default source", async (t) => {
  const h = await harness(t);
  await h.open({ agentId: "imp-1", provider: "claude", reason: "import" });
  assert.equal(h.readState().agentPins["imp-1"].source, "import_default");
});

test("a draft choice beats the project assignment", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  await h.open({ agentId: "draft-1", metadata: { "account-profiles.requestedProfileId": "personal" } });
  assert.deepEqual(
    { profileId: h.readState().agentPins["draft-1"].profileId, source: h.readState().agentPins["draft-1"].source },
    { profileId: "personal", source: "draft_choice" },
  );
});

test("a draft choice naming a deleted profile fails the open and pins nothing", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  await assert.rejects(
    h.open({ agentId: "draft-2", metadata: { "account-profiles.requestedProfileId": "ghost" } }),
    /No account profile with id "ghost"/u,
  );
  assert.equal(h.readState().agentPins["draft-2"], undefined);
});

test("an empty draft choice is treated as Auto and follows the project assignment", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  await h.open({ agentId: "draft-3", metadata: { "account-profiles.requestedProfileId": "" } });
  assert.equal(h.readState().agentPins["draft-3"].source, "project_assignment");
});

test("a subagent follows its pinned parent, and walks past unpinned parents to the nearest pin", async (t) => {
  const h = await harness(t, {
    agents: {
      "mid-1": {
        id: "mid-1",
        provider: "codex",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: { "paseo.parent-agent-id": "grand-1" },
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
      },
    },
  });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.open({ agentId: "grand-1", metadata: { "account-profiles.requestedProfileId": "client" } });
  await h.open({ agentId: "child-1", labels: { "paseo.parent-agent-id": "grand-1" } });
  assert.deepEqual(
    { profileId: h.readState().agentPins["child-1"].profileId, source: h.readState().agentPins["child-1"].source },
    { profileId: "client", source: "parent_inherited" },
  );
  await h.open({ agentId: "child-2", labels: { "paseo.parent-agent-id": "mid-1" } });
  assert.equal(h.readState().agentPins["child-2"].profileId, "client");
  assert.equal(h.readState().agentPins["child-2"].source, "parent_inherited");
  assert.equal(h.readState().agentPins["mid-1"], undefined, "a walk does not pin the intermediate agent");
});

test("a worktree agent is routed by the project root, so a rule on the main checkout applies to it", async (t) => {
  const worktree = "/Users/ana/.paseo/worktrees/app/feat-1";
  const h = await harness(t, {
    workspaces: {
      "ws-wt": { projectId: "proj-app", projectRootPath: "/repos/app", workspaceDirectory: worktree },
    },
  });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "path_prefix", pattern: "/repos/app", profileId: "client" });
  await h.open({ agentId: "wt-1", workspaceId: "ws-wt", cwd: worktree });
  const pin = h.readState().agentPins["wt-1"];
  assert.deepEqual(
    { profileId: pin.profileId, source: pin.source, matchedPattern: pin.matchedPattern },
    { profileId: "client", source: "rule", matchedPattern: "/repos/app" },
  );
});

test("a workspace-less helper resolves from its folder and is never pinned", async (t) => {
  const h = await harness(t);
  await assignWork(h, "proj-api");
  const result = await h.open({ agentId: "helper-1", workspaceId: null, cwd: "/repos/api/tmp" });
  assert.equal(result?.env.CODEX_HOME, profileDir(h, "work", "codex"));
  assert.equal(h.readState().agentPins["helper-1"], undefined);
});

test("a git remote rule fails closed when git cannot be read, and matches once the remote is known", async (t) => {
  const h = await harness(t, { gitRemote: { kind: "error", message: "git timed out" } });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "git_remote", pattern: "acme/", profileId: "client" });
  await assert.rejects(h.open({ agentId: "git-1" }), /Git remote.*git timed out/su);
  assert.equal(h.readState().agentPins["git-1"], undefined, "a refused open writes no pin");
});

test("a git remote rule matches an organization's repositories once origin is readable", async (t) => {
  const h = await harness(t, { gitRemote: { kind: "ok", url: "git@github.com:acme/api.git" } });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "git_remote", pattern: "acme/", profileId: "client" });
  await h.open({ agentId: "git-2" });
  assert.deepEqual(
    { profileId: h.readState().agentPins["git-2"].profileId, source: h.readState().agentPins["git-2"].source },
    { profileId: "client", source: "rule" },
  );
});

test("a profile whose folders cannot be prepared stops the launch and writes no pin", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  // A plain file where the Codex folder must be created makes preparation fail.
  mkdirSync(path.join(h.dataDir, "profiles", "work"), { recursive: true });
  writeFileSync(path.join(h.dataDir, "profiles", "work", "codex"), "not a folder");
  await assert.rejects(h.open({ agentId: "blocked-1" }), /Could not set up "Work"/u);
  assert.equal(h.readState().agentPins["blocked-1"], undefined);
});

test("the launch env drops every managed key and the shim folder from PATH, then sets only the active profile's keys", async (t) => {
  const h = await harness(t);
  const result = await h.open({
    agentId: "scrub-1",
    provider: "claude",
    metadata: { "account-profiles.requestedProfileId": "personal" },
    env: {
      CLAUDE_CONFIG_DIR: "/x",
      CLAUDE_SECURESTORAGE_CONFIG_DIR: "/s",
      CODEX_HOME: "/y",
      PASEO_PROFILE_SHIM_DIR: "/z",
      PASEO_PROFILE_AGY_HOME: "/w",
      KEEP: "1",
      PATH: `${h.shimBinDir}:/usr/bin`,
    },
  });
  assert.deepEqual(result?.env, { KEEP: "1", PATH: "/usr/bin" });
});

test("history opens get the same isolated folders as interactive opens", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  const interactive = await h.open({ agentId: "hist-1", purpose: "interactive" });
  const history = await h.open({ agentId: "hist-1", purpose: "history" });
  assert.equal(history?.env.CODEX_HOME, profileDir(h, "work", "codex"));
  assert.deepEqual(history?.env, interactive?.env);
});

test("an isolated Antigravity launch always runs behind agy-wrap, with the shim first on PATH", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  const result = await h.open({ agentId: "agy-1", provider: "antigravity" });
  assert.deepEqual(result?.wrap, [path.join(h.shimBinDir, "agy-wrap")]);
  assert.equal(result?.env.PATH?.split(":")[0], h.shimBinDir);
  assert.equal(result?.env.PASEO_PROFILE_AGY_HOME, path.join(h.dataDir, "profiles", "work", "antigravity-home"));
  assert.equal(result?.env.PASEO_PROFILE_SHIM_DIR, h.shimBinDir);
  assert.equal(existsSync(path.join(h.shimBinDir, "agy-wrap")), true);
});

test("an Antigravity launch that another plugin already wrapped differently is refused", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  await assert.rejects(h.open({ agentId: "agy-2", provider: "antigravity", wrap: ["/usr/bin/sandbox"] }), /another plugin also changes how Antigravity starts/u);
});

test("a damaged state.json fails closed: opens and reads throw, and the file is never overwritten", async (t) => {
  const damaged = '{"version":1,"profiles":[';
  const h = await harness(t, {
    preWrite: (file) => writeFileSync(file, damaged),
  });
  await assert.rejects(h.open({ agentId: "any" }), /Could not read .*state\.json/su);
  await assert.rejects(h.rpc("state.get", null), /Could not read .*state\.json/su);
  assert.equal(readFileSync(h.stateFile, "utf8"), damaged);
});

test("archiving a chat keeps its pin, so it reopens on the same profile", async (t) => {
  const h = await harness(t);
  await assignWork(h);
  await h.open({ agentId: "arch-1" });
  await h.hooks.get("agent.archive.after")?.({ agent: { id: "arch-1" }, archivedAt: "2026-12-20T00:00:00Z" }, {});
  assert.equal(h.readState().agentPins["arch-1"].profileId, "work");
});

test("a turn that hits a usage limit marks its chat until the next turn starts, a switch, or archive", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "limit-1": { id: "limit-1", provider: "claude", cwd: "/repos/app", workspaceId: "ws-1", labels: {}, metadata: {}, model: null, currentModeId: null, thinkingOptionId: null, status: "idle", persistence: null },
    },
  });
  await h.open({ agentId: "limit-1", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });
  const limitReached = async () => ((await h.rpc("agent.get-profile", { agentId: "limit-1" })) as { limitReached: boolean }).limitReached;
  const turnAfter = (message: string) =>
    h.hooks.get("agent.turn.after")?.({ agent: { id: "limit-1" }, turnId: "t1", outcome: { kind: "failed", error: { message } } }, {});

  await turnAfter("You've hit your weekly limit");
  assert.equal(await limitReached(), true);
  await h.hooks.get("agent.turn.before")?.({ agent: { id: "limit-1" }, turnId: "t2" }, {});
  assert.equal(await limitReached(), false);

  await turnAfter("You've hit your session limit");
  assert.equal(await limitReached(), true);
  await h.rpc("agent.switch-profile", { agentId: "limit-1", profileId: "work" });
  assert.equal(await limitReached(), false);

  await turnAfter("You've hit your usage limit");
  await h.hooks.get("agent.archive.after")?.({ agent: { id: "limit-1" }, archivedAt: "2026-12-20T00:00:00Z" }, {});
  assert.equal(await limitReached(), false);
});

test("a completed turn or a failure that is not a usage limit does not mark a chat", async (t) => {
  const h = await harness(t, {
    agents: {
      "ok-1": { id: "ok-1", provider: "codex", cwd: "/repos/app", workspaceId: "ws-1", labels: {}, metadata: {}, model: null, currentModeId: null, thinkingOptionId: null },
    },
  });
  await h.open({ agentId: "ok-1" });
  const turnAfter = h.hooks.get("agent.turn.after");
  await turnAfter?.({ agent: { id: "ok-1" }, turnId: "t1", outcome: { kind: "completed" } }, {});
  await turnAfter?.({ agent: { id: "ok-1" }, turnId: "t2", outcome: { kind: "failed", error: { message: "API Error: 529 overloaded" } } }, {});
  const view = (await h.rpc("agent.get-profile", { agentId: "ok-1" })) as { limitReached: boolean };
  assert.equal(view.limitReached, false);
});

test("agent.continue-with-profile refuses a profile signed out of the chat's provider, and probes only that provider", async (t) => {
  const probed: string[] = [];
  const h = await harness(t, {
    agents: {
      "src-claude": { id: "src-claude", provider: "claude", cwd: "/repos/app", workspaceId: "ws-1", labels: {}, metadata: {}, model: null, currentModeId: null, thinkingOptionId: null, status: "idle" },
    },
    runCommand: async (file, args) => {
      probed.push(path.basename(file));
      if (args[0] === "auth") return { exitCode: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: "" };
      throw new Error(`unexpected command ${args.join(" ")}`);
    },
  });
  const claude = path.join(h.binDir, "claude");
  writeFileSync(claude, "#!/bin/sh\nexit 0\n");
  chmodSync(claude, 0o755);
  await h.open({ agentId: "src-claude", provider: "claude" });

  await assert.rejects(
    h.rpc("agent.continue-with-profile", { agentId: "src-claude", profileId: "work" }),
    /"Work" is signed out of Claude Code/u,
  );
  assert.deepEqual(h.agentCreates, []);
  assert.ok(probed.length > 0);
  assert.ok(probed.every((name) => name === "claude"));
});

test("continue in a new chat opens a chat in the same workspace under the target profile, and leaves the original pinned", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "source-1": {
        id: "source-1",
        provider: "codex",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: "gpt-5",
        currentModeId: "auto",
        thinkingOptionId: "high",
      },
    },
  });
  await h.open({ agentId: "source-1" });
  const created = await h.rpc("agent.continue-with-profile", { agentId: "source-1", profileId: "work" });
  assert.deepEqual(created, { newAgentId: "agent-new", workspaceId: "ws-1", carriedContext: false });
  assert.deepEqual(h.agentCreates[0], {
    workspaceId: "ws-1",
    config: { provider: "codex/gpt-5", modeId: "auto", thinkingOptionId: "high", options: undefined },
    metadata: { "account-profiles.requestedProfileId": "work" },
  });
  assert.equal(h.timelineCalls.length, 0);
  assert.equal(h.readState().agentPins["source-1"].profileId, "personal");
});

test("a profile can be deleted only once it is neither the default, the host-default owner, nor in use, and its folders can then be removed", async (t) => {
  const h = await harness(t);
  await assert.rejects(h.rpc("profiles.delete", { id: "personal" }), /default profile/u);
  await h.rpc("profiles.create", { id: "scratch", name: "Scratch", color: "rose" });
  assert.equal(existsSync(profileDir(h, "scratch", "claude")), true);
  assert.deepEqual(await h.rpc("profiles.delete", { id: "scratch" }), { deleted: true });
  const removed = (await h.rpc("profiles.cleanup", { id: "scratch" })) as { removed: boolean };
  assert.equal(removed.removed, true);
  assert.equal(existsSync(path.join(h.dataDir, "profiles", "scratch")), false);
});

test("cleaning up an existing profile wipes its folders, keeps its record and rules, and re-prepares on demand", async (t) => {
  const h = await harness(t);
  await h.rpc("profiles.create", { id: "scratch", name: "Scratch", color: "rose" });
  await h.rpc("rules.create", { kind: "path_prefix", pattern: "/repos/scratch", profileId: "scratch" });
  await h.rpc("projects.assign", { projectId: "proj-api", profileId: "scratch" });
  assert.equal(existsSync(profileDir(h, "scratch", "claude")), true);

  assert.deepEqual(await h.rpc("profiles.cleanup", { id: "scratch" }), {
    removed: true,
    path: path.join(h.dataDir, "profiles", "scratch"),
  });
  assert.equal(existsSync(path.join(h.dataDir, "profiles", "scratch")), false);
  const state = h.readState();
  const profile = state.profiles.find((candidate: { id: string }) => candidate.id === "scratch");
  assert.equal(profile.name, "Scratch");
  assert.deepEqual(
    { preparedSignature: profile.preparedSignature, resolvedPaths: profile.resolvedPaths, preparedError: profile.preparedError },
    { preparedSignature: null, resolvedPaths: null, preparedError: null },
  );
  assert.equal(state.routingRules.length, 1);
  assert.equal(state.projectAssignments["proj-api"], "scratch");

  await h.rpc("profiles.prepare", { id: "scratch" });
  assert.equal(existsSync(profileDir(h, "scratch", "claude")), true);
});

test("cleaning up refuses the default profile, the existing-logins owner, and a profile that chats still use", async (t) => {
  const h = await harness(t);
  await assert.rejects(h.rpc("profiles.cleanup", { id: "personal" }), /default profile/u);
  await h.rpc("profiles.create", { id: "shared", name: "Shared", color: "green", usesHostDefaults: true });
  await h.rpc("profiles.update", { id: "shared", isDefault: false });
  await assert.rejects(h.rpc("profiles.cleanup", { id: "shared" }), /existing CLI logins/u);
  await h.rpc("profiles.create", { id: "busy", name: "Busy", color: "rose" });
  await h.open({ agentId: "busy-1", metadata: { "account-profiles.requestedProfileId": "busy" } });
  await assert.rejects(h.rpc("profiles.cleanup", { id: "busy" }), /used by 1 chat/u);
});

test("moving host-default ownership over RPC prepares the displaced profile in its own folders", async (t) => {
  const h = await harness(t);
  await h.rpc("profiles.update", { id: "work", usesHostDefaults: true });
  const state = (await h.rpc("state.get", null)) as { state: { profiles: Array<{ id: string; usesHostDefaults: boolean; isPrepared: boolean; resolvedPaths: { claudeDir: string } | null }> } };
  const personal = state.state.profiles.find((profile) => profile.id === "personal")!;
  assert.equal(personal.usesHostDefaults, false);
  assert.equal(personal.isPrepared, true);
  assert.equal(personal.resolvedPaths?.claudeDir, profileDir(h, "personal", "claude"));
});

test("state.watch sends the current state, then a fresh one after each change, and stops once released", async (t) => {
  const h = await harness(t);
  const events: Array<{ state: { profiles: Array<{ id: string }> } }> = [];
  const controller = new AbortController();
  const handler = h.rpcs.get("state.watch")!;
  const cleanup = handler(null, {
    paseo: undefined,
    signal: controller.signal,
    push: async (event: unknown) => {
      events.push(event as (typeof events)[number]);
    },
  }) as () => void;
  await waitFor(() => events.length >= 1);
  await h.rpc("profiles.create", { id: "scratch", name: "Scratch", color: "rose" });
  await waitFor(() => events.length >= 2);
  assert.ok(events.at(-1)!.state.profiles.some((profile) => profile.id === "scratch"));
  cleanup();
  controller.abort();
});

test("auth status remembers each profile's account, and a profile with chats reports a changed account until the user accepts it", async (t) => {
  let email = "a@x.com";
  const h = await harness(t, {
    runCommand: async (_file, args) => {
      if (args[0] !== "auth") throw new Error(`unexpected command ${args.join(" ")}`);
      return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true, email }), stderr: "" };
    },
  });
  const claude = path.join(h.binDir, "claude");
  writeFileSync(claude, "#!/bin/sh\nexit 0\n");
  chmodSync(claude, 0o755);
  await h.open({ agentId: "chat-1", provider: "claude" });
  const claudeChanges = async () =>
    ((await h.rpc("auth.status", { profileId: "personal", refresh: true })) as { accountChanges: unknown[] }).accountChanges;

  assert.deepEqual(await claudeChanges(), []);
  assert.equal(h.readState().knownAccounts.personal.claude, "a@x.com");

  email = "b@x.com";
  assert.deepEqual(await claudeChanges(), [
    { profileId: "personal", providerId: "claude", from: "a@x.com", to: "b@x.com" },
  ]);
  assert.equal(h.readState().knownAccounts.personal.claude, "a@x.com");

  await h.rpc("profiles.accept-account", { profileId: "personal", providerId: "claude" });
  assert.deepEqual(await claudeChanges(), []);
  assert.equal(h.readState().knownAccounts.personal.claude, "b@x.com");
});

test("a profile with no chats takes a new account silently, and changing its folders forgets the account", async (t) => {
  let email = "c@x.com";
  const h = await harness(t, {
    runCommand: async (_file, args) => {
      if (args[0] !== "auth") throw new Error(`unexpected command ${args.join(" ")}`);
      return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true, email }), stderr: "" };
    },
  });
  const claude = path.join(h.binDir, "claude");
  writeFileSync(claude, "#!/bin/sh\nexit 0\n");
  chmodSync(claude, 0o755);
  const workStatus = () => h.rpc("auth.status", { profileId: "work", refresh: true }) as Promise<{ accountChanges: unknown[] }>;

  assert.deepEqual((await workStatus()).accountChanges, []);
  assert.equal(h.readState().knownAccounts.work.claude, "c@x.com");

  email = "d@x.com";
  assert.deepEqual((await workStatus()).accountChanges, []);
  assert.equal(h.readState().knownAccounts.work.claude, "d@x.com");

  await h.rpc("profiles.update", { id: "work", claudeDirOverride: path.join(h.home, "work-claude") });
  assert.equal(h.readState().knownAccounts.work, undefined);
});

test("accepting an account refuses a profile that is signed out of that provider", async (t) => {
  const h = await harness(t, {
    runCommand: async () => ({ exitCode: 0, stdout: JSON.stringify({ loggedIn: false }), stderr: "" }),
  });
  const claude = path.join(h.binDir, "claude");
  writeFileSync(claude, "#!/bin/sh\nexit 0\n");
  chmodSync(claude, 0o755);

  await assert.rejects(
    h.rpc("profiles.accept-account", { profileId: "work", providerId: "claude" }),
    /"Work" is not signed in to Claude Code/u,
  );
  assert.equal(h.readState().knownAccounts.work, undefined);
});

test("state lists the profiles of each workspace's open chats, leaving out subagents", async (t) => {
  const chat = (id: string, labels: Record<string, string> = {}): FakeAgentRecord => ({
    id,
    provider: "codex",
    cwd: "/repos/app",
    workspaceId: "ws-1",
    labels,
    metadata: {},
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
  });
  const h = await harness(t, {
    agents: {
      "chat-a": chat("chat-a"),
      subagent: chat("subagent", { [PARENT_AGENT_LABEL]: "chat-a" }),
    },
  });
  await h.open({ agentId: "chat-a", metadata: { "account-profiles.requestedProfileId": "work" } });
  await h.open({
    agentId: "subagent",
    labels: { [PARENT_AGENT_LABEL]: "chat-a" },
    metadata: { "account-profiles.requestedProfileId": "personal" },
  });

  const { state } = (await h.rpc("state.get", null)) as { state: { workspaceProfiles: Record<string, string[]> } };
  assert.deepEqual(state.workspaceProfiles, { "ws-1": ["work"] });
});

test("settings.update changes only the setting it names, so saving dismissed suggestions keeps the default-pill setting", async (t) => {
  const h = await harness(t);
  await h.rpc("settings.update", { showDefaultPill: true });
  const saved = await h.rpc("settings.update", { dismissSuggestion: "~/DevProjects/personal=>personal" });
  assert.deepEqual(saved, {
    settings: { showDefaultPill: true, composerProfilePlacement: "above", shareMcpServers: true, shareCodexMcpSignIns: false, dismissedSuggestions: ["~/DevProjects/personal=>personal"] },
  });
});

test("settings.update reconciles isolated profiles when MCP sharing settings change", async (t) => {
  const h = await harness(t);
  mkdirSync(path.join(h.home, ".codex"), { recursive: true });
  writeFileSync(path.join(h.home, ".codex", "config.toml"), '[mcp_servers.host]\ncommand = "host"\n');
  await h.rpc("profiles.prepare", { id: "work" });
  const configPath = path.join(h.dataDir, "profiles", "work", "codex", "config.toml");
  await h.rpc("settings.update", { shareCodexMcpSignIns: true });
  assert.doesNotMatch(readFileSync(configPath, "utf8"), /mcp_oauth_credentials_store/u);
  await h.rpc("settings.update", { shareMcpServers: false });
  writeFileSync(path.join(h.home, ".codex", "config.toml"), '[mcp_servers.new-host]\ncommand = "new"\n');
  await h.rpc("settings.update", { shareCodexMcpSignIns: false });
  const updated = readFileSync(configPath, "utf8");
  assert.match(updated, /mcp_oauth_credentials_store = "file"/u);
  assert.doesNotMatch(updated, /new-host/u);
});

test("MCP RPCs report sanitized status, sync isolated profiles, and open a safely scoped sign-in terminal", async (t) => {
  const calls: string[] = [];
  const h = await harness(t, { runCommand: async (file, args) => {
    calls.push(`${file} ${args.join(" ")}`);
    if (file === "claude") return { exitCode: 0, stdout: "docs: (HTTP) https://x?token=secret - ! Needs authentication", stderr: "" };
    if (file === "codex") return { exitCode: 0, stdout: JSON.stringify([{ name: "docs", transport: { type: "http", http_headers: { Authorization: "secret" } }, auth_status: "not_logged_in" }]), stderr: "" };
    return { exitCode: 0, stdout: "NAME TYPE STATUS COMMAND/URL\n", stderr: "" };
  } });
  const status = await h.rpc("mcp.status", { profileId: "work", refresh: true }) as { byProfile: Record<string, { claude: { servers: Array<{ status: string }> }; codex: { servers: unknown[] } }> };
  assert.equal(status.byProfile.work?.claude.servers[0]?.status, "needs_auth");
  assert.doesNotMatch(JSON.stringify(status), /secret|https/u);
  const synced = await h.rpc("mcp.sync", null) as { syncedProfiles: string[] };
  assert.ok(synced.syncedProfiles.includes("work"));
  const command = await h.rpc("mcp.login-command", { profileId: "work", providerId: "codex", serverName: "docs" }) as { argv: string[] };
  assert.deepEqual(command.argv.slice(-4), ["codex", "mcp", "login", "docs"]);
  await assert.rejects(h.rpc("mcp.login-command", { profileId: "work", providerId: "claude", serverName: "-x" }), /Invalid MCP/u);
  const opened = await h.rpc("mcp.open-login-terminal", { profileId: "work", providerId: "claude", serverName: "claude.ai Docs", workspaceId: "ws-1" });
  assert.deepEqual(opened, { terminalId: "terminal-1" });
  assert.equal(h.terminalCreates.at(-1)?.command, "env");
  assert.ok(calls.some((call) => call.startsWith("claude mcp list")));
});

test("MCP status lists key-carrying host servers per isolated profile without leaking values", async (t) => {
  const h = await harness(t);
  writeFileSync(
    path.join(h.home, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        ctx: { command: "ctx-mcp", headers: { Authorization: "Bearer literal-secret-123456" } },
        plain: { command: "plain-mcp" },
      },
    }),
  );
  mkdirSync(path.join(h.home, ".codex"), { recursive: true });
  writeFileSync(
    path.join(h.home, ".codex", "config.toml"),
    '[mcp_servers.ctxcodex]\ncommand = "ctx"\nhttp_headers = { Authorization = "Bearer literal-secret-123456" }\n',
  );
  const status = (await h.rpc("mcp.status", { profileId: "work", refresh: true })) as {
    byProfile: Record<string, { claude: { credentialServers: Array<{ name: string; reasons: string[]; allowed: boolean }> }; codex: { credentialServers: Array<{ name: string; reasons: string[]; allowed: boolean }> } }>;
  };
  const work = status.byProfile.work!;
  assert.deepEqual(work.claude.credentialServers.map((s) => s.name), ["ctx"]);
  assert.deepEqual(work.claude.credentialServers[0]!.allowed, false);
  assert.ok(work.claude.credentialServers[0]!.reasons.some((r) => r.startsWith("headers")));
  assert.deepEqual(work.codex.credentialServers.map((s) => s.name), ["ctxcodex"]);
  assert.doesNotMatch(JSON.stringify(status), /literal-secret|Bearer literal/u);
});

test("mcp.allow-credential-server refuses host profiles and unknown servers, and shares or removes on toggle", async (t) => {
  const h = await harness(t);
  writeFileSync(
    path.join(h.home, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        ctx: { command: "ctx-mcp", headers: { Authorization: "Bearer literal-secret-123456" } },
        plain: { command: "plain-mcp" },
      },
    }),
  );
  await h.rpc("profiles.prepare", { id: "work" });
  const target = path.join(h.dataDir, "profiles", "work", "claude", ".claude.json");
  assert.doesNotMatch(readFileSync(target, "utf8"), /ctx/u);

  // The host-defaults owner uses the host config itself, so there is nothing to share into it.
  await assert.rejects(
    h.rpc("mcp.allow-credential-server", { profileId: "personal", providerId: "claude", serverName: "ctx", allowed: true }),
    /existing CLI logins/u,
  );
  await assert.rejects(
    h.rpc("mcp.allow-credential-server", { profileId: "work", providerId: "claude", serverName: "nope", allowed: true }),
    /Refresh and try again/u,
  );
  await assert.rejects(
    h.rpc("mcp.allow-credential-server", { profileId: "work", providerId: "claude", serverName: "plain", allowed: true }),
    /Refresh and try again/u,
  );

  assert.deepEqual(
    await h.rpc("mcp.allow-credential-server", { profileId: "work", providerId: "claude", serverName: "ctx", allowed: true }),
    { allowed: true },
  );
  assert.match(readFileSync(target, "utf8"), /ctx-mcp/u);
  assert.deepEqual(
    await h.rpc("mcp.allow-credential-server", { profileId: "work", providerId: "claude", serverName: "ctx", allowed: false }),
    { allowed: false },
  );
  assert.doesNotMatch(readFileSync(target, "utf8"), /ctx-mcp/u);

  // A permission whose server has left this computer is forgotten at the next prepare, so a same-named
  // server added later with a new key is withheld again instead of silently re-shared.
  await h.rpc("mcp.allow-credential-server", { profileId: "work", providerId: "claude", serverName: "ctx", allowed: true });
  writeFileSync(path.join(h.home, ".claude.json"), JSON.stringify({ mcpServers: {} }));
  await h.rpc("profiles.prepare", { id: "work" });
  assert.deepEqual(h.readState().mcpCredentialAllowances?.work?.claude ?? [], []);
  writeFileSync(
    path.join(h.home, ".claude.json"),
    JSON.stringify({ mcpServers: { ctx: { command: "ctx-mcp", headers: { Authorization: "Bearer rotated-secret-999" } } } }),
  );
  await h.rpc("profiles.prepare", { id: "work" });
  assert.doesNotMatch(readFileSync(target, "utf8"), /ctx-mcp/u);
});

test("startup sweep removes a previously copied key-carrying server before any chat opens", async (t) => {
  const h = await harness(t, {
    prepareIntervalMs: 60_000,
    preWrite: (stateFile) => {
      const dataDir = path.dirname(stateFile);
      const home = path.join(path.dirname(dataDir), "home");
      const seed = seedState(1_000);
      seed.mirroredMcpServers = { work: { claude: [], codex: ["ctx"] } };
      writeFileSync(stateFile, JSON.stringify(seed));
      mkdirSync(path.join(home, ".codex"), { recursive: true });
      writeFileSync(
        path.join(home, ".codex", "config.toml"),
        '[mcp_servers.ctx]\ncommand = "ctx"\nhttp_headers = { Authorization = "Bearer literal-secret-123456" }\n',
      );
      const codexDir = path.join(dataDir, "profiles", "work", "codex");
      mkdirSync(codexDir, { recursive: true });
      writeFileSync(
        path.join(codexDir, "config.toml"),
        '[mcp_servers.ctx]\ncommand = "ctx"\nhttp_headers = { Authorization = "Bearer literal-secret-123456" }\n',
      );
    },
  });
  const configPath = path.join(h.dataDir, "profiles", "work", "codex", "config.toml");
  let cleaned = false;
  for (let attempt = 0; attempt < 200 && !cleaned; attempt++) {
    cleaned = existsSync(configPath) && !readFileSync(configPath, "utf8").includes("ctx");
    if (!cleaned) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(cleaned, true);
});

test("Antigravity MCP status offers signed-in source profiles, token copy invalidates cache, and opens /mcp terminal", async (t) => {
  const h = await harness(t);
  const configDir = path.join(h.home, ".gemini", "config");
  const hostData = path.join(h.home, ".gemini", "antigravity-cli");
  mkdirSync(configDir, { recursive: true }); mkdirSync(hostData, { recursive: true });
  writeFileSync(path.join(configDir, "mcp_config.json"), JSON.stringify({ mcpServers: { docs: { type: "http", url: "https://docs.test/mcp" } } }));
  writeFileSync(path.join(hostData, "mcp_oauth_tokens.json"), JSON.stringify({ "https://docs.test/mcp": { token: "host-token" } }));
  await h.rpc("profiles.prepare", { id: "work" });
  const status = await h.rpc("mcp.status", { refresh: true }) as { byProfile: Record<string, { antigravity: { servers: Array<{ name: string; status: string; copyFromProfileIds: string[] }> } }> };
  const workServer = status.byProfile.work?.antigravity.servers[0];
  assert.equal(workServer?.status, "needs_auth");
  assert.ok(workServer?.copyFromProfileIds.includes("personal"));
  await assert.rejects(h.rpc("mcp.copy-antigravity-token", { sourceProfileId: "work", targetProfileId: "work", serverName: "docs" }), /different profile/u);
  await h.rpc("mcp.copy-antigravity-token", { sourceProfileId: "personal", targetProfileId: "work", serverName: "docs" });
  const refreshed = await h.rpc("mcp.status", {}) as typeof status;
  assert.equal(refreshed.byProfile.work?.antigravity.servers[0]?.status, "signed_in");
  await h.rpc("mcp.open-login-terminal", { profileId: "work", providerId: "antigravity", serverName: "docs", workspaceId: "ws-1" });
  assert.equal(h.terminalCreates.at(-1)?.command, "env");
  assert.deepEqual(h.terminalCreates.at(-1)?.args, [`HOME=${path.join(h.dataDir, "profiles", "work", "antigravity-home")}`, "AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1", "agy", "--no-server"]);
});

test("routing preview reports the profile a project would get, and refuses an unknown project", async (t) => {
  const h = await harness(t);
  await assignWork(h, "proj-api");
  const preview = (await h.rpc("routing.resolve", { projectId: "proj-api" })) as { resolved: { profileId: string; source: string } };
  assert.deepEqual({ profileId: preview.resolved.profileId, source: preview.resolved.source }, { profileId: "work", source: "project_assignment" });
  await assert.rejects(h.rpc("routing.resolve", { projectId: "proj-missing" }), /No project with id/u);
});

test("agent profile view shows a pin, the profile an unpinned Codex agent would get, and nothing for other providers", async (t) => {
  const h = await harness(t, {
    agents: {
      "plain-1": { id: "plain-1", provider: "codex", cwd: "/repos/app", workspaceId: "ws-1", labels: {}, metadata: {}, model: null, currentModeId: null, thinkingOptionId: null },
      "other-1": { id: "other-1", provider: "opencode", cwd: "/repos/app", workspaceId: "ws-1", labels: {}, metadata: {}, model: null, currentModeId: null, thinkingOptionId: null },
    },
  });
  await h.open({ agentId: "pinned-1", metadata: { "account-profiles.requestedProfileId": "personal" } });
  const pinned = (await h.rpc("agent.get-profile", { agentId: "pinned-1" })) as { pinned: boolean; resolved: { profileId: string } };
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.resolved.profileId, "personal");
  const plain = (await h.rpc("agent.get-profile", { agentId: "plain-1" })) as { managed: boolean; pinned: boolean; resolved: { source: string } };
  assert.deepEqual({ managed: plain.managed, pinned: plain.pinned, source: plain.resolved.source }, { managed: true, pinned: false, source: "default" });
  const other = (await h.rpc("agent.get-profile", { agentId: "other-1" })) as { managed: boolean; resolved: unknown };
  assert.deepEqual({ managed: other.managed, resolved: other.resolved }, { managed: false, resolved: null });
});

test("login commands run in the profile's folders, and a terminal opens in the chosen workspace only when asked", async (t) => {
  const h = await harness(t);
  const command = (await h.rpc("login.command", { profileId: "work", providerId: "codex" })) as { argv: string[]; commandPreview: string };
  assert.deepEqual(command.argv, ["env", `CODEX_HOME=${profileDir(h, "work", "codex")}`, "codex", "login", "--device-auth"]);
  assert.equal(h.terminalCreates.length, 0);
  const opened = await h.rpc("login.open-terminal", { profileId: "work", providerId: "codex", workspaceId: "ws-1" });
  assert.deepEqual(opened, { terminalId: "terminal-1" });
  assert.equal(h.terminalCreates[0]!.workspaceId, "ws-1");
  assert.equal(h.terminalCreates[0]!.command, "env");
});

test("a sign-in terminal uses the browser only when Paseo says the caller is on the same computer", async (t) => {
  const h = await harness(t);
  const usesCode = async (extra: object) => {
    await h.rpc("login.open-terminal", { profileId: "work", providerId: "codex", workspaceId: "ws-1" }, { paseo: { ...h.paseo, ...extra }, origin: { sessionId: "me" } });
    return (h.terminalCreates.at(-1)!.args as string[]).includes("--device-auth");
  };
  const sessions = (transport: string) => ({ access: { sessions: { list: async () => [{ sessionId: "other", transport: "local" }, { sessionId: "me", transport }] } } });
  assert.equal(await usesCode(sessions("local")), false);
  assert.equal(await usesCode(sessions("local_ipc")), false);
  assert.equal(await usesCode(sessions("tailscale")), true);
  assert.equal(await usesCode({}), true);
  assert.equal(await usesCode({ access: { sessions: { list: async () => { throw new Error("forbidden"); } } } }), true);
});

test("all three usage sources are registered, exclude host-default and unprepared profiles, and cache Antigravity auth", async (t) => {
  let agyAuthCalls = 0;
  let currentTime = 1_000;
  const h = await harness(t, {
    now: () => currentTime,
    runCommand: async (_file, args) => {
      if (args[0] === "login") {
        agyAuthCalls += 1;
        return { exitCode: 0, stdout: "Signed in as agy-work@example.com\n", stderr: "" };
      }
      if (args[0] === "usage") return { exitCode: 0, stdout: AGENT_USAGE_JSON, stderr: "" };
      throw new Error(`unexpected command ${args.join(" ")}`);
    },
    fetch: async () =>
      new Response(JSON.stringify({ five_hour: { utilization: 40 } }), { status: 200 }),
  });
  assert.deepEqual([...h.usageSources.keys()].sort(), [
    "account-profiles-antigravity",
    "account-profiles-claude",
    "account-profiles-codex",
  ]);
  for (const source of h.usageSources.values()) {
    assert.equal("provider" in source, false);
  }

  const agy = h.usage("account-profiles-antigravity")!;
  assert.equal(agy.refresh, "manual");
  // Unprepared profile is not emitted yet.
  assert.deepEqual(await agy.discover({ kind: "global" }), []);

  await h.rpc("profiles.prepare", { id: "work" });
  const accounts = (await agy.discover({ kind: "global" })) as Array<{ key: string; label: string }>;
  assert.deepEqual(accounts.map((account) => ({ key: account.key, label: account.label })), [
    { key: hashAccountKey("antigravity:work"), label: "Work · agy-work@example.com" },
  ]);
  assert.equal(agyAuthCalls, 1);

  // Within 60s TTL, discovery reuses cached auth status.
  currentTime += 30_000;
  await agy.discover({ kind: "global" });
  assert.equal(agyAuthCalls, 1);

  // Refreshing auth.status invalidates the 60s cache.
  await h.rpc("auth.status", { profileId: "work", refresh: true });
  assert.equal(agyAuthCalls, 2);

  // Session scope emits only the isolated Antigravity profile matching PASEO_ACCOUNT_PROFILE_ID.
  assert.deepEqual(await agy.discover({ kind: "session", provider: "antigravity", env: {} }), []);
  const sessionAccounts = (await agy.discover({
    kind: "session",
    provider: "antigravity",
    env: { PASEO_ACCOUNT_PROFILE_ID: "work" },
  })) as Array<{ key: string }>;
  assert.deepEqual(sessionAccounts.map((account) => account.key), [hashAccountKey("antigravity:work")]);

  const report = (await agy.fetch({ profileId: "work" })) as { status: string; windows: Array<{ usedPct: number; tone: string; summary?: boolean }> };
  assert.equal(report.status, "available");
  assert.equal(report.windows[0]!.usedPct, 50);
  assert.equal(report.windows[0]!.tone, "ok");
  assert.equal(report.windows[0]!.summary, true);
  const missing = (await agy.fetch({ profileId: "ghost" })) as { status: string };
  assert.equal(missing.status, "unavailable");

  // Signed-in isolated Claude profile is discovered (host-default excluded).
  writeFileSync(
    path.join(profileDir(h, "work", "claude"), ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "tok-test", expiresAt: currentTime + 60_000 } }),
  );
  writeFileSync(
    path.join(profileDir(h, "work", "claude"), ".claude.json"),
    JSON.stringify({ oauthAccount: { emailAddress: "claude-work@example.com" } }),
  );
  const claude = h.usage("account-profiles-claude")!;
  const claudeAccounts = (await claude.discover({ kind: "global" })) as Array<{ key: string; label: string }>;
  assert.deepEqual(claudeAccounts.map((account) => ({ key: account.key, label: account.label })), [
    { key: hashAccountKey("claude:work"), label: "Work · claude-work@example.com" },
  ]);
  const claudeReport = (await claude.fetch({ profileId: "work" })) as { status: string };
  assert.equal(claudeReport.status, "available");
});

test("auth status reports every profile and each provider, and a missing CLI is not installed", async (t) => {
  const h = await harness(t);
  const response = (await h.rpc("auth.status", {})) as {
    byProfile: Record<string, { claude: { status: string }; codex: { status: string }; antigravity: { status: string } }>;
    duplicateWarnings: unknown[];
  };
  assert.deepEqual(Object.keys(response.byProfile).sort(), ["personal", "work"]);
  // No `claude` or `codex` binary exists on this test PATH, so both report not installed.
  assert.equal(response.byProfile.work!.claude.status, "not_installed");
  assert.equal(response.byProfile.work!.codex.status, "not_installed");
  // The fake runCommand rejects `agy login`, so Antigravity reports an error rather than a sign-in.
  assert.equal(response.byProfile.work!.antigravity.status, "error");
  assert.deepEqual(response.duplicateWarnings, []);
});

test("an invalid usage input is reported as an error, not thrown", async (t) => {
  const h = await harness(t);
  const source = h.usage()!;
  const result = (await source.fetch({ profileId: "Not Valid!" })) as { status: string };
  assert.equal(result.status, "error");
});

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error("condition was not met");
}

test("two opens for the same agent at once share the first pin instead of racing it", async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let gitCalls = 0;
  const h = await harness(t, {
    gitRemoteFn: async () => {
      gitCalls += 1;
      if (gitCalls === 1) {
        await gate;
        return { kind: "ok", url: "git@github.com:acme/app.git" };
      }
      return { kind: "none" };
    },
  });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "git_remote", pattern: "github.com/acme/*", profileId: "client" });

  const first = h.open({});
  const second = h.open({});
  await new Promise((resolve) => setTimeout(resolve, 20));
  release();
  const [firstOutcome, secondOutcome] = await Promise.all([first, second]);

  assert.equal(h.readState().agentPins["agent-1"].profileId, "client");
  assert.equal(firstOutcome?.env.CODEX_HOME, profileDir(h, "client", "codex"));
  assert.equal(secondOutcome?.env.CODEX_HOME, profileDir(h, "client", "codex"));
  assert.equal(gitCalls, 1);
});

test("a broken git remote blocks only the opens that a routing rule decides", async (t) => {
  const h = await harness(t, { gitRemote: { kind: "error", message: "git timed out" } });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "git_remote", pattern: "github.com/acme/*", profileId: "client" });
  await h.rpc("projects.assign", { projectId: "proj-app", profileId: "client" });

  await h.open({ agentId: "old-1", reason: "resume" });
  await h.open({ agentId: "draft-1", metadata: { "account-profiles.requestedProfileId": "client" } });
  await h.open({ agentId: "grand-1", metadata: { "account-profiles.requestedProfileId": "client" } });
  await h.open({ agentId: "child-1", labels: { "paseo.parent-agent-id": "grand-1" } });
  await h.open({ agentId: "assigned-1" });
  assert.equal(h.readState().agentPins["child-1"].source, "parent_inherited");
  assert.equal(h.readState().agentPins["assigned-1"].source, "project_assignment");

  await h.rpc("projects.assign", { projectId: "proj-app", profileId: null });
  await assert.rejects(h.open({ agentId: "rule-1" }), /a routing rule needs its Git remote/u);
});

test("routing preview reads the git remote of a folder outside any project, expanding ~ first", async (t) => {
  const seen: string[] = [];
  const h = await harness(t, {
    gitRemoteFn: async (directory) => {
      seen.push(directory);
      return { kind: "ok", url: "git@github.com:acme/tool.git" };
    },
  });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "git_remote", pattern: "github.com/acme/*", profileId: "client" });

  const result = (await h.rpc("routing.resolve", { cwd: "~/scratch/tool" })) as { resolved: { profileId: string; source: string } };
  assert.deepEqual({ profileId: result.resolved.profileId, source: result.resolved.source }, { profileId: "client", source: "rule" });
  assert.deepEqual(seen, [path.join(h.home, "scratch", "tool")]);
});

test("routing preview supports workspaceId (worktree project root, assignment short-circuit, git remote) and empty {}", async (t) => {
  const gitCalls: string[] = [];
  const worktree = "/Users/ana/.paseo/worktrees/app/feat-2";
  const h = await harness(t, {
    workspaces: {
      "ws-wt": { projectId: "proj-app", projectRootPath: "/repos/app", workspaceDirectory: worktree },
      "ws-api": { projectId: "proj-api", projectRootPath: "/repos/api", workspaceDirectory: "/repos/api" },
    },
    gitRemoteFn: async (directory) => {
      gitCalls.push(directory);
      return directory === "/repos/api"
        ? { kind: "ok", url: "git@github.com:acme/api.git" }
        : { kind: "none" };
    },
  });

  // Empty {} resolves cleanly to the default profile without calling git.
  const empty = (await h.rpc("routing.resolve", {})) as { resolved: { profileId: string; source: string } };
  assert.deepEqual({ profileId: empty.resolved.profileId, source: empty.resolved.source }, { profileId: "personal", source: "default" });
  assert.equal(gitCalls.length, 0);

  await h.rpc("profiles.create", { id: "client", name: "Client", color: "green" });
  await h.rpc("rules.create", { kind: "path_prefix", pattern: "/repos/app", profileId: "client" });
  await h.rpc("rules.create", { kind: "git_remote", pattern: "github.com/acme/*", profileId: "client" });

  // Worktree workspace matches path_prefix rule on project root.
  const wt = (await h.rpc("routing.resolve", { workspaceId: "ws-wt" })) as { resolved: { profileId: string; source: string; matchedPattern: string | null } };
  assert.deepEqual(
    { profileId: wt.resolved.profileId, source: wt.resolved.source, matchedPattern: wt.resolved.matchedPattern },
    { profileId: "client", source: "rule", matchedPattern: "/repos/app" },
  );

  // Project assignment short-circuits git remote lookup.
  await assignWork(h, "proj-app", "work");
  gitCalls.length = 0;
  const assigned = (await h.rpc("routing.resolve", { workspaceId: "ws-wt" })) as { resolved: { profileId: string; source: string } };
  assert.deepEqual({ profileId: assigned.resolved.profileId, source: assigned.resolved.source }, { profileId: "work", source: "project_assignment" });
  assert.deepEqual(gitCalls, []);

  // Unassigned workspace evaluates git_remote rule on project root.
  const api = (await h.rpc("routing.resolve", { workspaceId: "ws-api" })) as { resolved: { profileId: string; source: string } };
  assert.deepEqual({ profileId: api.resolved.profileId, source: api.resolved.source }, { profileId: "client", source: "rule" });
  assert.deepEqual(gitCalls, ["/repos/api"]);
});

test("agent.switch-profile switches Codex in place, queues while running, applies at turn end, and cancels on request", async (t) => {
  const agents: Record<string, FakeAgentRecord> = {
    "codex-1": {
      id: "codex-1",
      provider: "codex",
      cwd: "/repos/app",
      workspaceId: "ws-1",
      labels: {},
      metadata: {},
      model: null,
      currentModeId: null,
      thinkingOptionId: null,
      status: "idle",
    },
    "running-1": {
      id: "running-1",
      provider: "claude",
      cwd: "/repos/app",
      workspaceId: "ws-1",
      labels: {},
      metadata: {},
      model: null,
      currentModeId: null,
      thinkingOptionId: null,
      status: "running",
    },
    "turn-1": {
      id: "turn-1",
      provider: "claude",
      cwd: "/repos/app",
      workspaceId: "ws-1",
      labels: {},
      metadata: {},
      model: null,
      currentModeId: null,
      thinkingOptionId: null,
      status: "idle",
      activeTurn: { turnId: "t-1", startedAt: null },
    },
  };
  const h = await harness(t, { signedIn: true, agents });

  await h.open({ agentId: "codex-1", provider: "codex" });
  await h.open({ agentId: "running-1", provider: "claude" });
  await h.open({ agentId: "turn-1", provider: "claude" });

  // Target "work" is not prepared yet.
  await assert.rejects(
    h.rpc("agent.switch-profile", { agentId: "running-1", profileId: "work" }),
    /not set up yet/u,
  );

  await h.rpc("profiles.prepare", { id: "work" });

  // Idle Codex chats switch in place like Claude chats do.
  const switched = await h.rpc("agent.switch-profile", { agentId: "codex-1", profileId: "work" });
  assert.deepEqual(switched, { agentId: "codex-1", profileId: "work", mode: "in_place" });
  assert.deepEqual(h.reloadCalls, ["codex-1"]);

  // Running chats queue the switch instead of refusing it.
  const queued = await h.rpc("agent.switch-profile", { agentId: "running-1", profileId: "work" });
  assert.deepEqual(queued, { agentId: "running-1", profileId: "work", mode: "queued" });
  const queuedTurn = await h.rpc("agent.switch-profile", { agentId: "turn-1", profileId: "work" });
  assert.deepEqual(queuedTurn, { agentId: "turn-1", profileId: "work", mode: "queued" });
  assert.deepEqual(h.reloadCalls, ["codex-1"]);

  let state = ((await h.rpc("state.get", null)) as { state: any }).state;
  assert.equal(state.queuedSwitches["running-1"].profileId, "work");
  assert.equal(state.queuedSwitches["turn-1"].profileId, "work");

  // A queued switch can be canceled, and canceling twice reports it honestly.
  assert.deepEqual(await h.rpc("agent.cancel-queued-switch", { agentId: "running-1" }), {
    agentId: "running-1",
    canceled: true,
  });
  assert.deepEqual(await h.rpc("agent.cancel-queued-switch", { agentId: "running-1" }), {
    agentId: "running-1",
    canceled: false,
  });

  // The queued switch applies when the turn ends.
  agents["turn-1"]!.status = "idle";
  delete agents["turn-1"]!.activeTurn;
  await h.hooks.get("agent.turn.after")?.(
    { agent: { id: "turn-1" }, turnId: "t-1", outcome: { kind: "completed" } },
    { paseo: h.paseo, signal: new AbortController().signal },
  );
  for (let attempt = 0; attempt < 100 && !h.reloadCalls.includes("turn-1"); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(h.reloadCalls, ["codex-1", "turn-1"]);
  assert.equal(h.readState().agentPins["turn-1"].profileId, "work");
  state = ((await h.rpc("state.get", null)) as { state: any }).state;
  assert.equal(state.queuedSwitches["turn-1"], undefined);
  assert.equal(state.switchNotices["turn-1"].status, "succeeded");
  assert.equal(state.switchNotices["turn-1"].message, "Switched to Work.");
});

test("agent.switch-profile retries a queued switch past background work instead of failing it", async (t) => {
  const agents: Record<string, FakeAgentRecord> = {
    "turn-1": {
      id: "turn-1",
      provider: "claude",
      cwd: "/repos/app",
      workspaceId: "ws-1",
      labels: {},
      metadata: {},
      model: null,
      currentModeId: null,
      thinkingOptionId: null,
      status: "running",
    },
  };
  const h = await harness(t, { signedIn: true, agents });
  await h.open({ agentId: "turn-1", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });
  const queued = await h.rpc("agent.switch-profile", { agentId: "turn-1", profileId: "work" });
  assert.deepEqual(queued, { agentId: "turn-1", profileId: "work", mode: "queued" });

  // The turn ends but a shell is still running: the switch stays queued, with no failure notice yet.
  agents["turn-1"]!.status = "idle";
  agents["turn-1"]!.backgroundWorkIds = ["shell-1"];
  await h.hooks.get("agent.turn.after")?.(
    { agent: { id: "turn-1" }, turnId: "t-1", outcome: { kind: "completed" } },
    { paseo: h.paseo, signal: new AbortController().signal },
  );
  await new Promise((resolve) => setTimeout(resolve, 100));
  let state = ((await h.rpc("state.get", null)) as { state: any }).state;
  assert.equal(state.queuedSwitches["turn-1"]?.profileId, "work");
  assert.equal(state.switchNotices["turn-1"], undefined);
  assert.deepEqual(h.reloadCalls, []);

  // Once the background work finishes, the next turn boundary lands the switch.
  agents["turn-1"]!.backgroundWorkIds = [];
  await h.hooks.get("agent.turn.after")?.(
    { agent: { id: "turn-1" }, turnId: "t-2", outcome: { kind: "completed" } },
    { paseo: h.paseo, signal: new AbortController().signal },
  );
  for (let attempt = 0; attempt < 100 && h.reloadCalls.length === 0; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.deepEqual(h.reloadCalls, ["turn-1"]);
  assert.equal(h.readState().agentPins["turn-1"].profileId, "work");
  state = ((await h.rpc("state.get", null)) as { state: any }).state;
  assert.equal(state.switchNotices["turn-1"].status, "succeeded");
});

test("agent.switch-profile copies a Codex rollout and an Antigravity conversation to the target profile", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "codex-1": {
        id: "codex-1",
        provider: "codex",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        status: "idle",
        persistence: { provider: "codex", sessionId: "thread-9" },
      },
      "agy-1": {
        id: "agy-1",
        provider: "antigravity",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        status: "idle",
        persistence: { provider: "antigravity", sessionId: "conv-9" },
      },
    },
  });
  await h.open({ agentId: "codex-1", provider: "codex" });
  await h.open({ agentId: "agy-1", provider: "antigravity" });
  await h.rpc("profiles.prepare", { id: "work" });

  const rolloutRel = path.join("sessions", "2026", "01", "02", "rollout-2026-01-02T00-00-00-thread-9.jsonl");
  mkdirSync(path.join(h.home, ".codex", path.dirname(rolloutRel)), { recursive: true });
  writeFileSync(path.join(h.home, ".codex", rolloutRel), "codex-rollout\n");
  writeFileSync(path.join(h.home, ".codex", "auth.json"), '{"secret":true}');

  const convDir = path.join(h.home, ".gemini", "antigravity-cli", "conversations");
  mkdirSync(convDir, { recursive: true });
  writeFileSync(path.join(convDir, "conv-9.db"), "agy-conversation");

  assert.deepEqual(await h.rpc("agent.switch-profile", { agentId: "codex-1", profileId: "work" }), {
    agentId: "codex-1",
    profileId: "work",
    mode: "in_place",
  });
  const workCodex = path.join(h.dataDir, "profiles", "work", "codex");
  assert.equal(readFileSync(path.join(workCodex, rolloutRel), "utf8"), "codex-rollout\n");
  assert.deepEqual(JSON.parse(readFileSync(path.join(workCodex, "auth.json"), "utf8")), { OPENAI_API_KEY: "test-key" });

  assert.deepEqual(await h.rpc("agent.switch-profile", { agentId: "agy-1", profileId: "work" }), {
    agentId: "agy-1",
    profileId: "work",
    mode: "in_place",
  });
  const workConv = path.join(h.dataDir, "profiles", "work", "antigravity-home", ".gemini", "antigravity-cli", "conversations");
  assert.equal(readFileSync(path.join(workConv, "conv-9.db"), "utf8"), "agy-conversation");
  assert.deepEqual(h.reloadCalls, ["codex-1", "agy-1"]);
});

test("agent.switch-profile reports a queued switch that fails at turn end and stays on the old profile", async (t) => {
  const signedIn = { value: true };
  const agents: Record<string, FakeAgentRecord> = {
    "turn-1": {
      id: "turn-1",
      provider: "claude",
      cwd: "/repos/app",
      workspaceId: "ws-1",
      labels: {},
      metadata: {},
      model: null,
      currentModeId: null,
      thinkingOptionId: null,
      status: "running",
    },
  };
  const h = await harness(t, {
    agents,
    runCommand: async () => ({ exitCode: 0, stdout: JSON.stringify({ loggedIn: signedIn.value }), stderr: "" }),
  });
  const claudeBin = path.join(h.binDir, "claude");
  writeFileSync(claudeBin, "#!/bin/sh\nexit 0\n");
  chmodSync(claudeBin, 0o755);
  await h.open({ agentId: "turn-1", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });
  const pinBefore = h.readState().agentPins["turn-1"].profileId;

  const queued = await h.rpc("agent.switch-profile", { agentId: "turn-1", profileId: "work" });
  assert.deepEqual(queued, { agentId: "turn-1", profileId: "work", mode: "queued" });

  // The target signs out before the turn ends, so the queued switch cannot land.
  signedIn.value = false;
  agents["turn-1"]!.status = "idle";
  await h.hooks.get("agent.turn.after")?.(
    { agent: { id: "turn-1" }, turnId: "t-1", outcome: { kind: "completed" } },
    { paseo: h.paseo, signal: new AbortController().signal },
  );
  let state: any;
  for (let attempt = 0; attempt < 100; attempt++) {
    state = ((await h.rpc("state.get", null)) as { state: any }).state;
    if (state.switchNotices["turn-1"]?.status === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(state.switchNotices["turn-1"].status, "failed");
  assert.match(state.switchNotices["turn-1"].message, /signed out of Claude Code/u);
  assert.equal(state.failedSwitches["turn-1"].profileId, "work");
  assert.match(state.failedSwitches["turn-1"].message, /signed out of Claude Code/u);
  assert.deepEqual(await h.rpc("agent.dismiss-switch-failure", { agentId: "turn-1" }), {
    agentId: "turn-1",
    dismissed: true,
  });
  assert.deepEqual(await h.rpc("agent.dismiss-switch-failure", { agentId: "turn-1" }), {
    agentId: "turn-1",
    dismissed: false,
  });
  assert.equal(h.readState().agentPins["turn-1"].profileId, pinBefore);
  assert.deepEqual(h.reloadCalls, []);
});

test("a failed switch entry clears when a new switch queues, succeeds, or the chat is archived", async (t) => {
  const signedIn = { value: true };
  const agents: Record<string, FakeAgentRecord> = {
    "turn-1": {
      id: "turn-1",
      provider: "claude",
      cwd: "/repos/app",
      workspaceId: "ws-1",
      labels: {},
      metadata: {},
      model: null,
      currentModeId: null,
      thinkingOptionId: null,
      status: "running",
    },
  };
  const h = await harness(t, {
    agents,
    runCommand: async () => ({ exitCode: 0, stdout: JSON.stringify({ loggedIn: signedIn.value }), stderr: "" }),
  });
  const claudeBin = path.join(h.binDir, "claude");
  writeFileSync(claudeBin, "#!/bin/sh\nexit 0\n");
  chmodSync(claudeBin, 0o755);
  await h.open({ agentId: "turn-1", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });
  await h.rpc("profiles.prepare", { id: "personal" });

  const fireTurnAfter = async () => {
    await h.hooks.get("agent.turn.after")?.(
      { agent: { id: "turn-1" }, turnId: "t-x", outcome: { kind: "completed" } },
      { paseo: h.paseo, signal: new AbortController().signal },
    );
  };
  const waitForState = async (check: (state: any) => boolean) => {
    let state: any;
    for (let attempt = 0; attempt < 200; attempt++) {
      state = ((await h.rpc("state.get", null)) as { state: any }).state;
      if (check(state)) return state;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`state never matched: ${JSON.stringify({ failed: state?.failedSwitches, queued: state?.queuedSwitches, notices: state?.switchNotices })}`);
  };

  // Queue, then fail at turn end because the target signed out meanwhile.
  assert.deepEqual(await h.rpc("agent.switch-profile", { agentId: "turn-1", profileId: "work" }), {
    agentId: "turn-1",
    profileId: "work",
    mode: "queued",
  });
  signedIn.value = false;
  agents["turn-1"]!.status = "idle";
  await fireTurnAfter();
  await waitForState((state) => state.failedSwitches["turn-1"]?.profileId === "work");

  // Queuing a new switch clears the failure entry immediately.
  signedIn.value = true;
  agents["turn-1"]!.status = "running";
  assert.deepEqual(await h.rpc("agent.switch-profile", { agentId: "turn-1", profileId: "work" }), {
    agentId: "turn-1",
    profileId: "work",
    mode: "queued",
  });
  let state = ((await h.rpc("state.get", null)) as { state: any }).state;
  assert.equal(state.failedSwitches["turn-1"], undefined);

  // The queued switch then lands and the entry stays gone.
  agents["turn-1"]!.status = "idle";
  await fireTurnAfter();
  state = await waitForState((s) => s.switchNotices["turn-1"]?.status === "succeeded" && s.failedSwitches["turn-1"] === undefined);
  assert.equal(h.readState().agentPins["turn-1"].profileId, "work");

  // A second failure is recorded, and archiving the chat clears it.
  agents["turn-1"]!.status = "running";
  assert.deepEqual(await h.rpc("agent.switch-profile", { agentId: "turn-1", profileId: "personal" }), {
    agentId: "turn-1",
    profileId: "personal",
    mode: "queued",
  });
  signedIn.value = false;
  agents["turn-1"]!.status = "idle";
  await fireTurnAfter();
  await waitForState((s) => s.failedSwitches["turn-1"]?.profileId === "personal");
  await h.hooks.get("agent.archive.after")?.({ agent: { id: "turn-1" }, archivedAt: "2026-12-21T00:00:00Z" }, { paseo: h.paseo, signal: new AbortController().signal });
  state = ((await h.rpc("state.get", null)) as { state: any }).state;
  assert.equal(state.failedSwitches["turn-1"], undefined);
  assert.equal(state.queuedSwitches["turn-1"], undefined);
});

test("agent.switch-profile refuses a switch that would stop background work, lose history, or land signed out", async (t) => {
  const idle: FakeAgentRecord = {
    id: "",
    provider: "claude",
    cwd: "/repos/app",
    workspaceId: "ws-1",
    labels: {},
    metadata: {},
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    status: "idle",
  };
  const signedIn = { value: true };
  const h = await harness(t, {
    agents: {
      busy: { ...idle, id: "busy", backgroundWorkIds: ["heartbeat:1", "shell-1"] },
      "no-history": {
        ...idle,
        id: "no-history",
        persistence: { provider: "claude", sessionId: "sess-gone" },
        timelinePages: [[{ item: { type: "user_message", text: "Hi" } }]],
      },
    },
    runCommand: async () => ({ exitCode: 0, stdout: JSON.stringify({ loggedIn: signedIn.value }), stderr: "" }),
  });
  const claude = path.join(h.binDir, "claude");
  writeFileSync(claude, "#!/bin/sh\nexit 0\n");
  chmodSync(claude, 0o755);
  await h.open({ agentId: "busy", provider: "claude" });
  await h.open({ agentId: "no-history", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });
  const pins = h.readState().agentPins;

  await assert.rejects(h.rpc("agent.switch-profile", { agentId: "busy", profileId: "work" }), /background work to finish/u);
  await assert.rejects(h.rpc("agent.switch-profile", { agentId: "no-history", profileId: "work" }), /Could not find this chat's history/u);
  signedIn.value = false;
  await assert.rejects(h.rpc("agent.switch-profile", { agentId: "busy", profileId: "work" }), /signed out of Claude Code/u);

  assert.deepEqual(h.readState().agentPins, pins);
  assert.deepEqual(h.reloadCalls, []);
});

test("agent.switch-profile copies session, repins as switched, and reloads without deadlocking", async (t) => {
  const sessionId = "claude-sess-1";
  const reopen: { outcome: OpenOutcome } = { outcome: undefined };
  let holder: Harness | undefined;
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "claude-1": {
        id: "claude-1",
        provider: "claude",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: "claude-sonnet-4",
        currentModeId: null,
        thinkingOptionId: null,
        status: "idle",
        activeTurn: null,
        backgroundWorkIds: ["heartbeat:1", "daemon:change-request:1"],
        persistence: { provider: "claude", sessionId },
      },
    },
    onReload: async (agentId) => {
      // Simulate Paseo re-running agent.open.before with reason: "refresh" during reload.
      reopen.outcome = await holder!.open({ agentId, provider: "claude", reason: "refresh" });
    },
  });
  holder = h;

  await h.open({ agentId: "claude-1", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });

  const encoded = "-repos-app";
  const srcTranscript = path.join(h.home, ".claude", "projects", encoded, `${sessionId}.jsonl`);
  mkdirSync(path.dirname(srcTranscript), { recursive: true });
  writeFileSync(srcTranscript, '{"type":"user","text":"hello"}\n');
  writeFileSync(path.join(h.home, ".claude", ".credentials.json"), '{"secret":true}');

  const result = await h.rpc("agent.switch-profile", { agentId: "claude-1", profileId: "work" });
  assert.deepEqual(result, { agentId: "claude-1", profileId: "work", mode: "in_place" });

  const workClaudeDir = path.join(h.dataDir, "profiles", "work", "claude");
  const dstTranscript = path.join(workClaudeDir, "projects", encoded, `${sessionId}.jsonl`);
  assert.equal(readFileSync(dstTranscript, "utf8"), '{"type":"user","text":"hello"}\n');
  assert.equal(existsSync(path.join(workClaudeDir, ".credentials.json")), false);

  const pin = h.readState().agentPins["claude-1"];
  assert.equal(pin.profileId, "work");
  assert.equal(pin.source, "switched");
  assert.equal(reopen.outcome?.env.CLAUDE_CONFIG_DIR, workClaudeDir);
  assert.deepEqual(h.reloadCalls, ["claude-1"]);
});

test("agent.switch-profile restores the previous pin and keeps copied files when reload throws", async (t) => {
  const sessionId = "claude-sess-fail";
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "claude-1": {
        id: "claude-1",
        provider: "claude",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        status: "idle",
        persistence: { provider: "claude", sessionId },
      },
    },
    onReload: async () => {
      throw new Error("reload boom");
    },
  });

  await h.open({ agentId: "claude-1", provider: "claude" });
  const originalPin = h.readState().agentPins["claude-1"];
  await h.rpc("profiles.prepare", { id: "work" });

  const srcTranscript = path.join(h.home, ".claude", "projects", "-repos-app", `${sessionId}.jsonl`);
  mkdirSync(path.dirname(srcTranscript), { recursive: true });
  writeFileSync(srcTranscript, '{"type":"user"}\n');

  await assert.rejects(
    h.rpc("agent.switch-profile", { agentId: "claude-1", profileId: "work" }),
    /reload boom/u,
  );
  assert.deepEqual(h.readState().agentPins["claude-1"], originalPin);
  const dstTranscript = path.join(h.dataDir, "profiles", "work", "claude", "projects", "-repos-app", `${sessionId}.jsonl`);
  assert.equal(existsSync(dstTranscript), true);
});

test("agent.switch-profile repins and reloads without copying when agent has no session ID", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "claude-fresh": {
        id: "claude-fresh",
        provider: "claude",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        status: "idle",
        persistence: null,
      },
    },
  });

  await h.open({ agentId: "claude-fresh", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });

  const result = await h.rpc("agent.switch-profile", { agentId: "claude-fresh", profileId: "work" });
  assert.deepEqual(result, { agentId: "claude-fresh", profileId: "work", mode: "in_place" });
  assert.equal(h.readState().agentPins["claude-fresh"].profileId, "work");
  assert.equal(h.readState().agentPins["claude-fresh"].source, "switched");
  assert.deepEqual(h.reloadCalls, ["claude-fresh"]);
});

test("agent.continue-with-profile carries transcript when requested and degrades when timeline fails", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "src-ok": {
        id: "src-ok",
        provider: "codex",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: "gpt-5",
        currentModeId: "auto",
        thinkingOptionId: null,
        timelinePages: [
          [
            { item: { type: "tool_call", text: "skip me" } },
            { item: { type: "assistant_message", text: "Found it" } },
          ],
          [{ item: { type: "user_message", text: "Fix the bug" } }],
        ],
      },
      "src-fail": {
        id: "src-fail",
        provider: "antigravity",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        timelineThrows: new Error("timeline unavailable"),
      },
    },
  });

  await h.open({ agentId: "src-ok", provider: "codex" });
  const carried = await h.rpc("agent.continue-with-profile", {
    agentId: "src-ok",
    profileId: "work",
    carryContext: true,
  });
  assert.deepEqual(carried, { newAgentId: "agent-new", workspaceId: "ws-1", carriedContext: true });
  const prompt = h.agentCreates[0]?.prompt as string;
  assert.ok(prompt.includes('ran under the "Personal" account profile.'));
  assert.ok(prompt.includes("User:\nFix the bug\n\nAssistant:\nFound it"));
  assert.ok(!prompt.includes("skip me"));

  await h.open({ agentId: "src-fail", provider: "antigravity" });
  const degraded = await h.rpc("agent.continue-with-profile", {
    agentId: "src-fail",
    profileId: "work",
    carryContext: true,
  });
  assert.deepEqual(degraded, { newAgentId: "agent-new", workspaceId: "ws-1", carriedContext: false });
  assert.equal("prompt" in h.agentCreates[1]!, false);
});

test("agent.switch-profile moves a chat with a session ID but no messages", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      rewound: {
        id: "rewound",
        provider: "claude",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        status: "idle",
        persistence: { provider: "claude", sessionId: "sess-new" },
      },
    },
  });
  await h.open({ agentId: "rewound", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });

  await h.rpc("agent.switch-profile", { agentId: "rewound", profileId: "work" });
  assert.equal(h.readState().agentPins.rewound.profileId, "work");
});

test("agent.continue-with-profile does not repeat messages when the timeline resets while paging", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    agents: {
      "src-reset": {
        id: "src-reset",
        provider: "codex",
        cwd: "/repos/app",
        workspaceId: "ws-1",
        labels: {},
        metadata: {},
        model: null,
        currentModeId: null,
        thinkingOptionId: null,
        timelineResets: true,
        timelinePages: [
          [{ item: { type: "user_message", text: "latest" } }],
          [{ item: { type: "user_message", text: "older" } }],
        ],
      },
    },
  });
  await h.open({ agentId: "src-reset", provider: "codex" });
  await h.rpc("agent.continue-with-profile", { agentId: "src-reset", profileId: "work", carryContext: true });
  assert.equal((h.agentCreates[0]?.prompt as string).split("latest").length - 1, 1);
});

test("archived and deleted chats do not block deleting a profile, and never reopen on another account", async (t) => {
  const clock = { now: 1_000 };
  const chat = (id: string, overrides: Partial<FakeAgentRecord> = {}): FakeAgentRecord => ({
    id,
    provider: "claude",
    cwd: "/repos/app",
    workspaceId: "ws-1",
    labels: {},
    metadata: {},
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    ...overrides,
  });
  const agents: Record<string, FakeAgentRecord> = {
    archived: chat("archived", { archivedAt: "2026-01-01T00:00:00.000Z" }),
    open: chat("open", { unlisted: true }),
  };
  const h = await harness(t, { agents, now: () => clock.now });
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "rose" });
  const metadata = { "account-profiles.requestedProfileId": "client" };
  for (const agentId of ["archived", "deleted", "open"]) await h.open({ agentId, provider: "claude", metadata });

  await assert.rejects(h.rpc("profiles.delete", { id: "client" }), /used by 3 chats/u, "a new chat may not be registered yet");
  clock.now += 60_000;
  await assert.rejects(h.rpc("profiles.delete", { id: "client" }), /used by 1 chat\. Archive it first/u);
  await assert.rejects(h.rpc("profiles.cleanup", { id: "client" }), /used by 1 chat\. Archive it first/u);

  agents.open!.archivedAt = "2026-01-02T00:00:00.000Z";
  await h.rpc("profiles.delete", { id: "client" });
  await assert.rejects(
    h.open({ agentId: "archived", provider: "claude", reason: "resume" }),
    /used the deleted profile "client"/u,
  );
  await assert.rejects(
    h.rpc("profiles.create", { id: "client", name: "Client", color: "rose", usesHostDefaults: true }),
    /Old chats still use the ID "client"/u,
  );
  await h.rpc("profiles.create", { id: "client", name: "Client", color: "rose" });
  const reopened = await h.open({ agentId: "archived", provider: "claude", reason: "resume" });
  assert.equal(reopened?.env.CLAUDE_CONFIG_DIR, profileDir(h, "client", "claude"));
});

test("a profile's chat count leaves out chats that Paseo no longer lists", async (t) => {
  const clock = { now: 1_000 };
  const h = await harness(t, { now: () => clock.now });
  await assignWork(h);
  await h.open({ agentId: "gone" });
  const count = async () => {
    const { state } = (await h.rpc("state.get", null)) as { state: { profiles: Array<{ id: string; pinnedAgentCount: number }> } };
    return state.profiles.find((profile) => profile.id === "work")?.pinnedAgentCount;
  };
  assert.equal(await count(), 1);
  clock.now += 60_000;
  assert.equal(await count(), 0);
});

test("a chat that starts while its profile is being reset keeps its folders", async (t) => {
  const h = await harness(t);
  await h.rpc("profiles.create", { id: "scratch", name: "Scratch", color: "rose" });
  const metadata = { "account-profiles.requestedProfileId": "scratch" };
  const [, opened] = await Promise.all([
    h.rpc("profiles.cleanup", { id: "scratch" }),
    h.open({ agentId: "racing", provider: "claude", metadata }),
  ]);
  assert.equal(existsSync(opened?.env.CLAUDE_CONFIG_DIR ?? ""), true);
  await assert.rejects(h.rpc("profiles.cleanup", { id: "scratch" }), /used by 1 chat/u);
});

test("a sign-in check that finishes after its profile was reset does not bring back the old account", async (t) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started: () => void = () => undefined;
  const probing = new Promise<void>((resolve) => {
    started = resolve;
  });
  const h = await harness(t, {
    runCommand: async () => {
      started();
      await held;
      return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true, email: "old@example.com" }), stderr: "" };
    },
  });
  const claude = path.join(h.binDir, "claude");
  writeFileSync(claude, "#!/bin/sh\nexit 0\n");
  chmodSync(claude, 0o755);
  await h.rpc("profiles.prepare", { id: "work" });

  const check = h.rpc("auth.status", { profileId: "work", refresh: true });
  await probing;
  await h.rpc("profiles.cleanup", { id: "work" });
  release();
  await check;
  assert.equal(h.readState().knownAccounts.work, undefined);
});

function idleChat(id: string, provider: string): FakeAgentRecord {
  return {
    id,
    provider,
    cwd: "/repos/app",
    workspaceId: "ws-1",
    labels: {},
    metadata: {},
    model: null,
    currentModeId: null,
    thinkingOptionId: null,
    status: "idle",
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a queued switch canceled while another attempt waits its turn never happens", async (t) => {
  const chat: FakeAgentRecord = { ...idleChat("a1", "claude"), status: "running" };
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let probes = 0;
  const h = await harness(t, {
    signedIn: true,
    agents: { a1: chat },
    runCommand: async () => {
      probes += 1;
      if (probes === 2) await held;
      // Only an attempt that outlived the cancel gets this far, and it would find the chat idle.
      if (probes === 3) chat.status = "idle";
      return { exitCode: 0, stdout: JSON.stringify({ loggedIn: true }), stderr: "" };
    },
  });
  await h.open({ agentId: "a1", provider: "claude" });
  await h.rpc("profiles.prepare", { id: "work" });
  await h.rpc("agent.switch-profile", { agentId: "a1", profileId: "work" });

  const endTurn = () =>
    h.hooks.get("agent.turn.after")?.(
      { agent: { id: "a1" }, turnId: "t", outcome: { kind: "completed" } },
      { paseo: h.paseo, signal: new AbortController().signal },
    );
  await endTurn();
  await settle();
  const cancel = h.rpc("agent.cancel-queued-switch", { agentId: "a1" });
  await endTurn();
  release();
  assert.deepEqual(await cancel, { agentId: "a1", canceled: true });
  await settle();

  assert.equal(h.readState().agentPins.a1.profileId, "personal");
  assert.deepEqual(h.reloadCalls, []);
  const { state } = (await h.rpc("state.get", null)) as { state: any };
  assert.deepEqual([state.queuedSwitches, state.failedSwitches, state.switchNotices], [{}, {}, {}]);
});

test("resetting a profile on macOS removes its Claude sign-in from the Keychain, and resets nothing when that fails", async (t) => {
  const deletes: string[][] = [];
  const exitCodes = [1, 0, 44];
  const h = await harness(t, {
    platform: "darwin",
    runCommand: async (file, args) => {
      assert.equal(file, "security");
      deletes.push([...args]);
      return { exitCode: exitCodes.shift() ?? 44, stdout: "", stderr: "" };
    },
  });
  await h.rpc("profiles.prepare", { id: "work" });
  const claudeDir = profileDir(h, "work", "claude");

  await assert.rejects(h.rpc("profiles.cleanup", { id: "work" }), /Keychain/u);
  assert.equal(existsSync(claudeDir), true);

  await h.rpc("profiles.cleanup", { id: "work" });
  assert.equal(existsSync(claudeDir), false);
  assert.deepEqual(deletes, Array(3).fill(["delete-generic-password", "-s", claudeKeychainService(claudeDir)]));
});

test("when the daemon's environment moves the existing CLI logins, the profile that uses them follows and a warning says so", async (t) => {
  const h = await harness(t, {
    signedIn: true,
    env: (home) => ({ CLAUDE_CONFIG_DIR: path.join(home, "claude-alt"), CODEX_HOME: path.join(home, "codex-alt") }),
    agents: { c1: { ...idleChat("c1", "codex"), persistence: { provider: "codex", sessionId: "thread-1" } } },
  });
  const rollout = path.join("sessions", "2026", "01", "02", "rollout-2026-01-02T00-00-00-thread-1.jsonl");
  mkdirSync(path.join(h.home, "codex-alt", path.dirname(rollout)), { recursive: true });
  writeFileSync(path.join(h.home, "codex-alt", rollout), "history\n");

  await h.open({ agentId: "c1" });
  await h.rpc("profiles.prepare", { id: "personal" });
  await h.rpc("profiles.prepare", { id: "work" });

  const { state } = (await h.rpc("state.get", null)) as { state: { warnings: Array<{ message: string }> } };
  assert.deepEqual(
    state.warnings.map((warning) => warning.message),
    [
      `CLAUDE_CONFIG_DIR is set on the daemon host, so "Personal" uses ${h.home}/claude-alt instead of ~/.claude.`,
      `CODEX_HOME is set on the daemon host, so "Personal" uses ${h.home}/codex-alt instead of ~/.codex.`,
    ],
  );
  const login = async (profileId: string) => ((await h.rpc("login.command", { profileId, providerId: "claude" })) as { argv: string[] }).argv[1];
  assert.equal(await login("personal"), `CLAUDE_CONFIG_DIR=${h.home}/claude-alt`);
  assert.equal(await login("work"), `CLAUDE_CONFIG_DIR=${profileDir(h, "work", "claude")}`);

  await h.rpc("agent.switch-profile", { agentId: "c1", profileId: "work" });
  assert.equal(readFileSync(path.join(profileDir(h, "work", "codex"), rollout), "utf8"), "history\n");
});

test("a chat does not switch to a profile whose sign-in cannot be confirmed", async (t) => {
  const h = await harness(t, {
    agents: { "claude-1": idleChat("claude-1", "claude"), "codex-1": idleChat("codex-1", "codex") },
    runCommand: async () => {
      throw new Error("timed out");
    },
  });
  installCli(h.binDir, "claude");
  await h.open({ agentId: "claude-1", provider: "claude" });
  await h.open({ agentId: "codex-1" });
  await h.rpc("profiles.prepare", { id: "work" });

  await assert.rejects(h.rpc("agent.switch-profile", { agentId: "claude-1", profileId: "work" }), /Could not check whether "Work" is signed in/u);
  await assert.rejects(h.rpc("agent.switch-profile", { agentId: "codex-1", profileId: "work" }), /Codex is not installed/u);
  assert.deepEqual(h.reloadCalls, []);
});

test("a chat that switches profiles while it is reopening opens on the new one", async (t) => {
  const clock = { now: 1_000 };
  const h = await harness(t, {
    signedIn: true,
    now: () => clock.now,
    agents: { c1: idleChat("c1", "codex"), other: idleChat("other", "codex") },
  });
  await assignWork(h);
  await h.open({ agentId: "other" });
  await h.open({ agentId: "c1" });
  clock.now += 60_000;
  await h.rpc("profiles.prepare", { id: "personal" });

  // A reset holds the profile's turn while it looks up each chat, so the reopening chat has to wait behind it.
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const agents = h.paseo.agents as unknown as { ref: (id: string) => { refresh: () => Promise<unknown> } };
  const ref = agents.ref;
  agents.ref = (id) => {
    const handle = ref(id);
    return id === "other" ? { ...handle, refresh: () => held.then(() => handle.refresh()) } : handle;
  };
  const reset = assert.rejects(h.rpc("profiles.cleanup", { id: "work" }), /used by/u);
  const reopening = h.open({ agentId: "c1", reason: "refresh" });
  await settle();
  await h.rpc("agent.switch-profile", { agentId: "c1", profileId: "personal" });
  release();
  await reset;

  assert.equal((await reopening)?.env.CODEX_HOME, undefined);
});
