import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import type { PaseoApi } from "@getpaseo/client";
import type {
  PluginServerContext,
  PluginSettings,
  PluginSettingsState,
  PluginHookContext,
  PluginHookAgent,
  PluginHookEvents,
  PluginHooks,
  PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import { keepAwakeSettings } from "./shared/settings.js";
import {
  placementSubscription,
  statusSubscription,
  type KeepAwakePlacement,
  type KeepAwakeStatus,
} from "./shared/status.js";
import type { SubagentUpdate } from "./server/subagents.js";
import { HoldTracker } from "./server/tracker.js";
import { SleepSuppressor, type SpawnFn } from "./server/suppressor.js";
import contribute, {
  RECONCILE_INTERVAL_MS,
  RELEASE_GRACE_MS,
  STATUS_COUNTDOWN_INTERVAL_MS,
  describeHold,
} from "./index.server.js";

// contribute() fires an unconditional startup reconcile synchronously, before a test ever gets a
// chance to capture a fake `paseo`, and that first call always goes through this CLI fallback.
// Pointing it at a nonexistent binary keeps every test in this file from ever touching a real
// `paseo` install or daemon. Node runs each `--test` file in its own process, so this is scoped
// to this file only.
process.env.PASEO_CLI = "/nonexistent/paseo-keep-awake-test-stub";

type SettingsState = PluginSettingsState<typeof keepAwakeSettings.schema>;
type AnyHookHandler = (event: never, context: PluginHookContext) => Promise<void>;
type FakeAgentEntry = {
  agent: {
    id: string;
    status?: string;
    archivedAt?: string | null;
    backgroundWork?: { count: number; runningCount?: number; heartbeatCount?: number };
  };
};
type FakeListResult = { entries: FakeAgentEntry[]; pageInfo: { hasMore: boolean; nextCursor: string | null } };

class FakeChild extends EventEmitter {
  killed = false;
  signals: string[] = [];
  kill(signal?: string): boolean {
    this.killed = true;
    this.signals.push(signal ?? "SIGTERM");
    return true;
  }
  unref(): void {}
}

function recorder() {
  const calls: { command: string; args: string[] }[] = [];
  const children: FakeChild[] = [];
  const spawnFn: SpawnFn = (command, args) => {
    calls.push({ command, args });
    const child = new FakeChild();
    children.push(child);
    return child as never;
  };
  return { calls, children, spawnFn };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

function fakeAgent(id: string): PluginHookAgent {
  return { id, workspaceId: null, parentAgentId: null, provider: "test", cwd: "/tmp/keep-awake-test", title: null, background: false, metadata: {} };
}

type FakeFeedObserver = { update: (message: unknown) => void; error?: (error: unknown) => void };

// Fake of `observeEvents(...).subscribe(...)`: records each subscription attempt and its abort
// signal, and lets a test push updates or fail the subscription the way the library does.
function fakeSubagentFeed() {
  let observer: FakeFeedObserver | null = null;
  const feed = {
    subscriptions: 0,
    signal: undefined as AbortSignal | undefined,
    observeEvents: ((_events: unknown, options?: { signal?: AbortSignal }) => {
      feed.events = _events;
      feed.subscriptions++;
      feed.signal = options?.signal;
      return { subscribe: (next: FakeFeedObserver) => ((observer = next), () => {}) };
    }) as unknown as PaseoApi["observeEvents"],
    events: undefined as unknown,
    push: (payload: SubagentUpdate) => observer?.update({ type: "agent.provider_subagents.update", payload }),
    pushBackgroundWork: (payload: { agentId: string; items: { id: string; kind: string }[] }) =>
      observer?.update({ type: "agent.background_work.update", payload }),
    error: (error: unknown) => observer?.error?.(error),
  };
  return feed;
}

function fakePaseoWithRunning(ids: string[], feed: ReturnType<typeof fakeSubagentFeed> = fakeSubagentFeed()): PaseoApi {
  const result: FakeListResult = {
    entries: ids.map((id) => ({ agent: { id, status: "running", archivedAt: null, backgroundWork: { count: 0 } } })),
    pageInfo: { hasMore: false, nextCursor: null },
  };
  return {
    agents: { list: () => Promise.resolve(result) },
    observeEvents: feed.observeEvents,
  } as never as PaseoApi;
}

function fakePaseoWithDeferredList(
  feed: ReturnType<typeof fakeSubagentFeed> = fakeSubagentFeed(),
): { paseo: PaseoApi; resolveList: (result: FakeListResult) => void } {
  let resolve: ((result: FakeListResult) => void) | undefined;
  const pending = new Promise<FakeListResult>((res) => {
    resolve = res;
  });
  const paseo = {
    agents: { list: () => pending },
    observeEvents: feed.observeEvents,
  } as never as PaseoApi;
  return { paseo, resolveList: (result) => resolve?.(result) };
}

// Mirrors `recorder()`/`FakeChild`: a minimal fake of the plugin/server contract, providing just
// enough of `registerSettings`/`on` for `contribute()` to run, plus test-only hooks (`emit`,
// `resolveSettings`, `publishSettings`, `rejectSettings`) to drive it deterministically instead of going through a
// real daemon.
function createFakeContext() {
  const handlers = new Map<keyof PluginHooks, AnyHookHandler[]>();

  let resolveSettingsRead: ((state: SettingsState) => void) | undefined;
  let rejectSettingsRead: ((error: unknown) => void) | undefined;
  const settingsRead = new Promise<SettingsState>((resolve, reject) => {
    resolveSettingsRead = resolve;
    rejectSettingsRead = reject;
  });
  const settingsSubscribers: Array<(state: SettingsState) => void | Promise<void>> = [];

  const settings: PluginSettings<typeof keepAwakeSettings.schema> = {
    read: () => settingsRead,
    subscribe: (listener) => {
      settingsSubscribers.push(listener);
      return () => {
        const index = settingsSubscribers.indexOf(listener);
        if (index !== -1) {
          settingsSubscribers.splice(index, 1);
        }
      };
    },
  };

  const addHook: PluginServerContext["addHook"] = (name, handler) => {
    const list = handlers.get(name) ?? [];
    list.push(handler as AnyHookHandler);
    handlers.set(name, list);
    return () => {
      handlers.set(
        name,
        (handlers.get(name) ?? []).filter((existing) => existing !== handler),
      );
    };
  };

  const subscriptionHandlers = new Map<
    string,
    (input: unknown, context: PluginSubscriptionContext<KeepAwakeStatus>) => unknown
  >();
  const handle: PluginServerContext["handle"] = (contract, handler) => {
    subscriptionHandlers.set(contract.name, handler as never);
  };

  const context = {
    registerSettings: () => settings as never,
    handle,
    registerProvider: () => {},
    registerUsageSource: () => {},
    registerWorktreeManager: () => () => {},
    registerTunnelProvider: () => {},
    notifications: {},
    addHook,
  } as unknown as PluginServerContext;

  // Invokes the registered subscription handler directly, the way the daemon would dispatch a
  // subscribe from the client -- lets a test collect pushed status snapshots without a real
  // transport. Aborting the returned signal runs the handler's cleanup, as the daemon does.
  function subscribeStatus(paseo: PaseoApi) {
    const handler = subscriptionHandlers.get(statusSubscription.name);
    if (handler === undefined) {
      throw new Error(`no subscription handler registered for ${statusSubscription.name}`);
    }
    const events: KeepAwakeStatus[] = [];
    const controller = new AbortController();
    let cleanupFn: (() => void | Promise<void>) | undefined;
    const context = {
      paseo,
      signal: controller.signal,
      push: (event: KeepAwakeStatus) => {
        events.push(event);
        return Promise.resolve();
      },
    } as PluginSubscriptionContext<KeepAwakeStatus>;
    const result = handler({}, context) as (() => void | Promise<void>) | undefined;
    cleanupFn = typeof result === "function" ? result : undefined;
    controller.signal.addEventListener("abort", () => {
      void cleanupFn?.();
    });
    return {
      events,
      abort: () => controller.abort(),
      latest: (): KeepAwakeStatus => {
        const last = events[events.length - 1];
        if (last === undefined) {
          throw new Error("no status event pushed yet");
        }
        return last;
      },
    };
  }

  function emit<Name extends keyof PluginHookEvents>(
    name: Name,
    event: PluginHookEvents[Name],
    paseo: PaseoApi,
  ): void {
    const hookContext: PluginHookContext = { paseo, signal: new AbortController().signal };
    for (const handler of handlers.get(name) ?? []) {
      void handler(event as never, hookContext);
    }
  }

  function resolveSettings(state: SettingsState): void {
    resolveSettingsRead?.(state);
  }

  function publishSettings(state: SettingsState): void {
    for (const listener of settingsSubscribers) {
      void listener(state);
    }
  }

  function rejectSettings(error: unknown): void {
    rejectSettingsRead?.(error);
  }

  function subscribePlacement(paseo: PaseoApi) {
    const handler = subscriptionHandlers.get(placementSubscription.name);
    if (handler === undefined) {
      throw new Error(`no subscription handler registered for ${placementSubscription.name}`);
    }
    const events: KeepAwakePlacement[] = [];
    const controller = new AbortController();
    let cleanupFn: (() => void | Promise<void>) | undefined;
    const context = {
      paseo,
      signal: controller.signal,
      push: (event: KeepAwakePlacement) => {
        events.push(event);
        return Promise.resolve();
      },
    } as PluginSubscriptionContext<KeepAwakePlacement>;
    const result = handler({}, context as never) as (() => void | Promise<void>) | undefined;
    cleanupFn = typeof result === "function" ? result : undefined;
    controller.signal.addEventListener("abort", () => {
      void cleanupFn?.();
    });
    return {
      events,
      abort: () => controller.abort(),
      latest: (): KeepAwakePlacement => {
        const last = events[events.length - 1];
        if (last === undefined) {
          throw new Error("no placement event pushed yet");
        }
        return last;
      },
    };
  }

  return { context, emit, resolveSettings, publishSettings, rejectSettings, subscribeStatus, subscribePlacement };
}

test("a stale reconcile snapshot does not drop a hold added mid-flight", async () => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const { paseo, resolveList } = fakePaseoWithDeferredList();

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    // Capturing `paseo` for the first time kicks off a reconcile that awaits the snapshot below.
    emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);

    // While that reconcile is in flight, a turn starts for an agent the snapshot -- taken before
    // this turn began -- has no way to know about.
    emit("agent.turn.before", { agent: fakeAgent("a"), turnId: null }, paseo);
    assert.deepEqual(tracker.ids(), ["a"]);

    // The snapshot reflects the world as it was when the reconcile started: nothing running yet.
    resolveList({ entries: [], pageInfo: { hasMore: false, nextCursor: null } });
    await flushMicrotasks();

    assert.deepEqual(tracker.ids(), ["a"]);
    assert.equal(tracker.holding, true);
  } finally {
    cleanup();
  }
});

test("an unchanged reconcile still re-applies so a suppression child that died on its own is re-armed", async () => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  tracker.add("a");
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);

  // Pre-arm the suppressor as if an earlier apply() already started holding for "a", then let
  // that child die on its own -- e.g. the user ran `pkill caffeinate` in "always" mode.
  suppressor.sync(true, { keepDisplayAwake: false, customCommand: "" });
  assert.equal(children.length, 1);
  children[0]?.emit("exit", 0, null);
  assert.equal(suppressor.active, false);

  const paseo = fakePaseoWithRunning(["a"]);
  const cleanup = contribute(context, { tracker, suppressor });
  try {
    emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
    await flushMicrotasks();

    assert.equal(suppressor.active, true);
    assert.equal(children.length, 2);
  } finally {
    cleanup();
  }
});

test("a reconcile still in flight when the plugin is disposed does not repopulate the tracker or spawn", async () => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { calls, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const { paseo, resolveList } = fakePaseoWithDeferredList();

  const cleanup = contribute(context, { tracker, suppressor });
  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);

  cleanup();
  assert.deepEqual(tracker.ids(), []);

  // The snapshot the disposed reconcile was waiting on finally arrives, reporting an agent the
  // tracker never saw.
  resolveList({ entries: [{ agent: { id: "ghost", status: "running" } }], pageInfo: { hasMore: false, nextCursor: null } });
  await flushMicrotasks();

  assert.deepEqual(tracker.ids(), []);
  assert.equal(calls.length, 0);
});

test("a pending settings read that resolves after cleanup does not spawn", async () => {
  const { context, resolveSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { calls, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);

  const cleanup = contribute(context, { tracker, suppressor });
  cleanup();

  // The startup settings read was still pending when cleanup() ran; simulate it resolving
  // afterwards with a mode that would definitely try to hold if apply() were still reachable.
  resolveSettings({ status: "ready", revision: "1", values: { mode: "always", keepDisplayAwake: false, customCommand: "", showAboveComposer: false, showInSidebarFooter: false, showInSidebarHeader: false, showInWorkspaceHeader: true } });
  await flushMicrotasks();

  assert.equal(calls.length, 0);
  assert.equal(suppressor.active, false);
});

test("a settings update delivered via subscribe before read() resolves is not overwritten by the stale read", async () => {
  const { context, resolveSettings, publishSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { calls, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    // subscribe() delivers a ready "always" state while the startup read() promise is still
    // pending.
    publishSettings({ status: "ready", revision: "2", values: { mode: "always", keepDisplayAwake: false, customCommand: "", showAboveComposer: false, showInSidebarFooter: false, showInSidebarHeader: false, showInWorkspaceHeader: true } });
    assert.equal(suppressor.active, true);
    assert.equal(calls.length, 1);

    // The startup read() finally resolves with a stale "off" snapshot taken before the
    // subscription update above -- it must not clobber the newer value.
    resolveSettings({ status: "ready", revision: "1", values: { mode: "off", keepDisplayAwake: false, customCommand: "", showAboveComposer: false, showInSidebarFooter: false, showInSidebarHeader: false, showInWorkspaceHeader: true } });
    await flushMicrotasks();

    assert.equal(suppressor.active, true);
    assert.equal(calls.length, 1);
  } finally {
    cleanup();
  }
});

test("a settings read that rejects is caught instead of killing the plugin subprocess", async () => {
  const { context, rejectSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);

  // read() is an RPC to the plugin host, so a transport error during load is plausible. Node's
  // default --unhandled-rejections=throw would terminate the subprocess, so cleanup() would never
  // run and a custom command without {pid} would be orphaned holding the host awake.
  const rejections: unknown[] = [];
  const onRejection = (reason: unknown): void => {
    rejections.push(reason);
  };
  process.on("unhandledRejection", onRejection);

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    rejectSettings(new Error("relay disconnected"));
    await flushMicrotasks();
  } finally {
    cleanup();
    process.off("unhandledRejection", onRejection);
  }

  assert.deepEqual(rejections, []);
});

function turnEnded(agentId: string): PluginHookEvents["agent.turn.after"] {
  return { agent: fakeAgent(agentId), turnId: null, outcome: { kind: "completed" } };
}

test("a child turn ending and a parent turn starting 4ms later keeps the same child, released only after the last turn ends and the delay passes", async (t) => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const paseo = fakePaseoWithRunning([]);

  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();

  emit("agent.turn.before", { agent: fakeAgent("child"), turnId: null }, paseo);
  assert.equal(children.length, 1);

  // This is the regression itself: the child's turn ends and the parent's turn starts 4ms
  // later, exactly as happened live -- the same `caffeinate` must survive the hand-off.
  emit("agent.turn.after", turnEnded("child"), paseo);
  assert.equal(children[0]?.killed, false);
  t.mock.timers.tick(4);
  emit("agent.turn.before", { agent: fakeAgent("parent"), turnId: null }, paseo);

  assert.equal(children.length, 1);
  assert.equal(children[0]?.killed, false);

  // Even out past the full delay window, the still-running parent must keep the same child.
  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children.length, 1);
  assert.equal(children[0]?.killed, false);

  // The parent's turn ends too: nothing is left running, so the delay starts for real this time
  // and eventually releases.
  emit("agent.turn.after", turnEnded("parent"), paseo);
  assert.equal(children[0]?.killed, false);
  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children[0]?.killed, true);
});

test("off during the delay releases at once, and switching back to auto does not re-hold", async (t) => {
  const { context, emit, publishSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { calls, children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const paseo = fakePaseoWithRunning([]);

  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();

  emit("agent.turn.before", { agent: fakeAgent("a"), turnId: null }, paseo);
  emit("agent.turn.after", turnEnded("a"), paseo);
  assert.equal(children.length, 1);
  assert.equal(children[0]?.killed, false);

  publishSettings({ status: "ready", revision: "2", values: { mode: "off", keepDisplayAwake: false, customCommand: "", showAboveComposer: false, showInSidebarFooter: false, showInSidebarHeader: false, showInWorkspaceHeader: true } });
  assert.equal(children[0]?.killed, true);

  publishSettings({ status: "ready", revision: "3", values: { mode: "auto", keepDisplayAwake: false, customCommand: "", showAboveComposer: false, showInSidebarFooter: false, showInSidebarHeader: false, showInWorkspaceHeader: true } });
  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(calls.length, 1);
});

test("a running subagent holds after the parent's turn ends; its completion, plus the delay, releases", async (t) => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const feed = fakeSubagentFeed();
  const paseo = fakePaseoWithRunning([], feed);

  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();

  emit("agent.turn.before", { agent: fakeAgent("parent"), turnId: null }, paseo);
  assert.equal(children.length, 1);

  const runningAt = new Date(Date.now()).toISOString();
  feed.push({ kind: "upsert", subagent: { id: "sub1", parentAgentId: "parent", status: "running", updatedAt: runningAt } });

  emit("agent.turn.after", turnEnded("parent"), paseo);
  // The subagent is still running, so the full delay elapsing must not release the hold.
  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children[0]?.killed, false);

  const finishedAt = new Date(Date.now()).toISOString();
  feed.push({ kind: "upsert", subagent: { id: "sub1", parentAgentId: "parent", status: "completed", updatedAt: finishedAt } });
  assert.equal(children[0]?.killed, false);

  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children[0]?.killed, true);
});

test("the feed subscribes once, re-subscribes after an error, and cleanup aborts the signal", async (t) => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const feed = fakeSubagentFeed();
  const paseo = fakePaseoWithRunning([], feed);

  // This test drives the reconcile interval itself, so setInterval must be mocked too -- and
  // therefore enabled before contribute() runs, unlike every other test here, so that the
  // interval contribute() creates is the mocked one tick() can advance.
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();
  assert.equal(feed.subscriptions, 1);

  emit("agent.turn.before", { agent: fakeAgent("a"), turnId: null }, paseo);
  emit("agent.turn.after", turnEnded("a"), paseo);
  assert.equal(feed.subscriptions, 1);

  // The library calls error() itself and releases the handle on a failed request.
  feed.error(new Error("relay disconnected"));

  t.mock.timers.tick(RECONCILE_INTERVAL_MS);
  await flushMicrotasks();
  assert.equal(feed.subscriptions, 2);

  assert.equal(feed.signal?.aborted, false);
  cleanup();
  assert.equal(feed.signal?.aborted, true);
});

test("status subscription pushes an initial snapshot, live updates, and countdown ticks, and stops on abort", async (t) => {
  const { context, emit, subscribeStatus, publishSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const feed = fakeSubagentFeed();
  const paseo = fakePaseoWithRunning([], feed);

  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();

  const subscription = subscribeStatus(paseo);
  // Initial snapshot is pushed immediately on subscribe.
  assert.equal(subscription.events.length, 1);
  assert.equal(subscription.latest().holding, false);
  assert.equal(subscription.latest().holdReason, null);

  emit("agent.turn.before", { agent: fakeAgent("a"), turnId: null }, paseo);
  assert.equal(subscription.events.length, 2);
  assert.equal(subscription.latest().holding, true);
  assert.equal(subscription.latest().holdReason, "1 agent");

  // While work is running there is no release countdown, so no 1s ticks are pushed.
  const countWhileWorking = subscription.events.length;
  t.mock.timers.tick(3_000);
  assert.equal(subscription.events.length, countWhileWorking);

  const runningAt = new Date(Date.now()).toISOString();
  feed.push({ kind: "upsert", subagent: { id: "sub1", parentAgentId: "a", status: "running", updatedAt: runningAt } });
  assert.equal(subscription.latest().holdReason, "1 agent, 1 subagent");

  emit("agent.turn.after", turnEnded("a"), paseo);
  const finishedAt = new Date(Date.now()).toISOString();
  feed.push({ kind: "upsert", subagent: { id: "sub1", parentAgentId: "a", status: "completed", updatedAt: finishedAt } });
  assert.equal(subscription.latest().holdReason, "releasing in 60 s");

  // Countdown ticks arrive every second while the release is pending.
  t.mock.timers.tick(STATUS_COUNTDOWN_INTERVAL_MS);
  assert.equal(subscription.latest().holdReason, "releasing in 59 s");
  t.mock.timers.tick(14_000);
  assert.equal(subscription.latest().holdReason, "releasing in 45 s");

  const countBeforeOff = subscription.events.length;
  publishSettings({ status: "ready", revision: "2", values: { mode: "off", keepDisplayAwake: false, customCommand: "", showAboveComposer: false, showInSidebarFooter: false, showInSidebarHeader: false, showInWorkspaceHeader: true } });
  assert.equal(subscription.events.length, countBeforeOff + 1);
  assert.equal(subscription.latest().holdReason, null);
  assert.equal(subscription.latest().holding, false);

  // With no countdown pending, further ticks push nothing.
  const countAfterRelease = subscription.events.length;
  t.mock.timers.tick(5_000);
  assert.equal(subscription.events.length, countAfterRelease);

  // Aborting runs the subscription cleanup: later changes push nothing more.
  subscription.abort();
  emit("agent.turn.before", { agent: fakeAgent("b"), turnId: null }, paseo);
  assert.equal(subscription.events.length, countAfterRelease);
});

test("a background task holds after the turn ends, a heartbeat alone does not, and completion releases after the delay", async (t) => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const feed = fakeSubagentFeed();
  const paseo = fakePaseoWithRunning([], feed);

  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();
  assert.deepEqual(feed.events, ["agent.provider_subagents.update", "agent.background_work.update"]);

  emit("agent.turn.before", { agent: fakeAgent("parent"), turnId: null }, paseo);
  assert.equal(children.length, 1);

  // The feed first reports only a heartbeat for this agent; that alone must not hold.
  feed.pushBackgroundWork({ agentId: "other", items: [{ id: "hb1", kind: "heartbeat" }] });

  feed.pushBackgroundWork({
    agentId: "parent",
    items: [
      { id: "shell1", kind: "shell" },
      { id: "hb1", kind: "heartbeat" },
    ],
  });

  emit("agent.turn.after", turnEnded("parent"), paseo);
  // The background shell is still running, so the full delay elapsing must not release the hold.
  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children[0]?.killed, false);

  feed.pushBackgroundWork({ agentId: "parent", items: [{ id: "hb1", kind: "heartbeat" }] });
  assert.equal(children[0]?.killed, false);

  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children[0]?.killed, true);
});

test("reconcile picks up background work on an idle agent from the agent list", async (t) => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const feed = fakeSubagentFeed();
  const result: FakeListResult = {
    entries: [
      {
        agent: {
          id: "idle-with-shell",
          status: "idle",
          archivedAt: null,
          backgroundWork: { count: 2, runningCount: 1, heartbeatCount: 1 },
        },
      },
      {
        agent: {
          id: "archived",
          status: "idle",
          archivedAt: "2026-01-01T00:00:00.000Z",
          backgroundWork: { count: 5 },
        },
      },
    ],
    pageInfo: { hasMore: false, nextCursor: null },
  };
  const paseo = {
    agents: { list: () => Promise.resolve(result) },
    observeEvents: feed.observeEvents,
  } as never as PaseoApi;

  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();

  assert.equal(children.length, 1);
  assert.equal(children[0]?.killed, false);

  // Nothing ends the shell via the feed; the grace period cannot release while reconcile
  // keeps reporting it, and the hold only ends once the list stops reporting it.
  t.mock.timers.tick(RELEASE_GRACE_MS);
  assert.equal(children[0]?.killed, false);
});

test("describeHold includes background tasks", () => {
  assert.equal(describeHold(0, 0, 1, null), "1 background task");
  assert.equal(describeHold(0, 0, 2, null), "2 background tasks");
  assert.equal(describeHold(1, 1, 2, null), "1 agent, 1 subagent, 2 background tasks");
  assert.equal(describeHold(0, 0, 0, 45_000), "releasing in 45 s");
  assert.equal(describeHold(0, 0, 0, null), null);
});

test("an unexpected suppressor child exit pushes a status update with the command error", async (t) => {
  const { context, emit, subscribeStatus } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const paseo = fakePaseoWithRunning([]);

  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);

  emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
  await flushMicrotasks();

  const subscription = subscribeStatus(paseo);
  emit("agent.turn.before", { agent: fakeAgent("a"), turnId: null }, paseo);
  assert.equal(subscription.latest().holding, true);
  assert.equal(subscription.latest().commandError, null);

  children[0]?.emit("exit", 1, null);
  assert.equal(subscription.latest().holding, false);
  assert.match(subscription.latest().commandError ?? "", /exited on its own/);
});

test("placement subscription pushes initial values, pushes on placement changes only, and stops after abort", async () => {
  const { context, emit, subscribePlacement, publishSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const paseo = fakePaseoWithRunning([]);

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
    await flushMicrotasks();

    // Load the real settings first: a subscriber that arrives before they load waits for the
    // loaded placement instead of being pushed the in-memory defaults.
    publishSettings({
      status: "ready",
      revision: "1",
      values: {
        mode: "auto",
        keepDisplayAwake: false,
        customCommand: "",
        showAboveComposer: false,
        showInSidebarFooter: false,
        showInSidebarHeader: false,
        showInWorkspaceHeader: true,
      },
    });
    const subscription = subscribePlacement(paseo);
    // Initial placement is pushed immediately once settings are ready.
    assert.equal(subscription.events.length, 1);
    assert.deepEqual(subscription.latest(), {
      showAboveComposer: false,
      showInSidebarFooter: false,
      showInSidebarHeader: false,
      showInWorkspaceHeader: true,
    });

    // An unrelated settings change (mode) does not re-push placement.
    publishSettings({
      status: "ready",
      revision: "2",
      values: {
        mode: "always",
        keepDisplayAwake: false,
        customCommand: "",
        showAboveComposer: false,
        showInSidebarFooter: false,
        showInSidebarHeader: false,
        showInWorkspaceHeader: true,
      },
    });
    assert.equal(subscription.events.length, 1);

    // Another unrelated change (keepDisplayAwake) also does not re-push.
    publishSettings({
      status: "ready",
      revision: "3",
      values: {
        mode: "always",
        keepDisplayAwake: true,
        customCommand: "",
        showAboveComposer: false,
        showInSidebarFooter: false,
        showInSidebarHeader: false,
        showInWorkspaceHeader: true,
      },
    });
    assert.equal(subscription.events.length, 1);

    // A placement change pushes exactly once with the new flags.
    publishSettings({
      status: "ready",
      revision: "4",
      values: {
        mode: "always",
        keepDisplayAwake: true,
        customCommand: "",
        showAboveComposer: true,
        showInSidebarFooter: false,
        showInSidebarHeader: false,
        showInWorkspaceHeader: true,
      },
    });
    assert.equal(subscription.events.length, 2);
    assert.deepEqual(subscription.latest(), {
      showAboveComposer: true,
      showInSidebarFooter: false,
      showInSidebarHeader: false,
      showInWorkspaceHeader: true,
    });

    // Re-publishing the same placement does not push again.
    publishSettings({
      status: "ready",
      revision: "5",
      values: {
        mode: "off",
        keepDisplayAwake: true,
        customCommand: "",
        showAboveComposer: true,
        showInSidebarFooter: false,
        showInSidebarHeader: false,
        showInWorkspaceHeader: true,
      },
    });
    assert.equal(subscription.events.length, 2);

    // After abort, further placement changes push nothing.
    subscription.abort();
    publishSettings({
      status: "ready",
      revision: "6",
      values: {
        mode: "off",
        keepDisplayAwake: true,
        customCommand: "",
        showAboveComposer: false,
        showInSidebarFooter: false,
        showInSidebarHeader: false,
        showInWorkspaceHeader: true,
      },
    });
    assert.equal(subscription.events.length, 2);
  } finally {
    cleanup();
  }
});

test("a placement subscriber that arrives before settings load gets only the loaded placement, with no default flash", async () => {
  const { context, subscribePlacement, resolveSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const paseo = fakePaseoWithRunning([]);

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    const subscription = subscribePlacement(paseo);
    // Settings have not loaded yet: nothing is pushed, not even the defaults.
    assert.equal(subscription.events.length, 0);

    resolveSettings({
      status: "ready",
      revision: "1",
      values: {
        mode: "auto",
        keepDisplayAwake: false,
        customCommand: "",
        showAboveComposer: true,
        showInSidebarFooter: false,
        showInSidebarHeader: true,
        showInWorkspaceHeader: false,
      },
    });
    await flushMicrotasks();

    // Exactly one push, carrying the loaded placement rather than the defaults
    // (composer true / footer false / header true / workspace false).
    assert.equal(subscription.events.length, 1);
    assert.deepEqual(subscription.latest(), {
      showAboveComposer: true,
      showInSidebarFooter: false,
      showInSidebarHeader: true,
      showInWorkspaceHeader: false,
    });
  } finally {
    cleanup();
  }
});

test("a placement subscriber waiting on a settings read that rejects still gets the default placement", async () => {
  const { context, subscribePlacement, rejectSettings } = createFakeContext();
  const tracker = new HoldTracker();
  const { spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const paseo = fakePaseoWithRunning([]);

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    const subscription = subscribePlacement(paseo);
    assert.equal(subscription.events.length, 0);

    rejectSettings(new Error("relay disconnected"));
    await flushMicrotasks();

    assert.equal(subscription.events.length, 1);
    assert.deepEqual(subscription.latest(), {
      showAboveComposer: false,
      showInSidebarFooter: false,
      showInSidebarHeader: false,
      showInWorkspaceHeader: true,
    });
  } finally {
    cleanup();
  }
});

test("reconcile preserves background work held by an error agent", async () => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const allEntries: FakeListResult["entries"] = [
    {
      agent: {
        id: "error-agent",
        status: "error",
        archivedAt: null,
        backgroundWork: { count: 1, runningCount: 1 },
      },
    },
  ];
  // A fake list that actually honors filter.statuses, the way the daemon does: a statuses
  // filter limited to running/idle/initializing would hide the error agent entirely.
  const paseo = {
    agents: {
      list: (options?: { filter?: { statuses?: string[] } }) => {
        const statuses = options?.filter?.statuses;
        const entries =
          statuses === undefined
            ? allEntries
            : allEntries.filter((entry) => statuses.includes(entry.agent.status ?? "running"));
        return Promise.resolve({ entries, pageInfo: { hasMore: false, nextCursor: null } });
      },
    },
    observeEvents: fakeSubagentFeed().observeEvents,
  } as never as PaseoApi;

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
    await flushMicrotasks();

    assert.equal(children.length, 1);
    assert.equal(suppressor.active, true);
  } finally {
    cleanup();
  }
});

test("reconcile requests background helper agents with includeBackground", async () => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  const seen: { includeBackground?: unknown; filterIncludeBackground?: unknown }[] = [];
  const paseo = {
    agents: {
      list: (options?: { includeBackground?: boolean; filter?: { includeBackground?: boolean } }) => {
        seen.push({
          includeBackground: options?.includeBackground,
          filterIncludeBackground: options?.filter?.includeBackground,
        });
        const result: FakeListResult = {
          entries: [
            { agent: { id: "helper", status: "running", archivedAt: null, backgroundWork: { count: 0 } } },
          ],
          pageInfo: { hasMore: false, nextCursor: null },
        };
        return Promise.resolve(result);
      },
    },
    observeEvents: fakeSubagentFeed().observeEvents,
  } as never as PaseoApi;

  const cleanup = contribute(context, { tracker, suppressor });
  try {
    emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
    await flushMicrotasks();

    assert.equal(seen.length >= 1, true);
    assert.equal(seen[0]?.includeBackground, true);
    assert.equal(seen[0]?.filterIncludeBackground, true);
    assert.equal(children.length, 1);
    assert.equal(suppressor.active, true);
  } finally {
    cleanup();
  }
});

test("reconcile falls back when a handle rejects includeBackground, and does not retry it on that handle", async (t) => {
  const { context, emit } = createFakeContext();
  const tracker = new HoldTracker();
  const { children, spawnFn } = recorder();
  const suppressor = new SleepSuppressor("darwin", 999, spawnFn);
  let withBackgroundAttempts = 0;
  let withoutBackgroundCalls = 0;
  const paseo = {
    agents: {
      list: (options?: { includeBackground?: boolean; filter?: { includeBackground?: boolean } }) => {
        if (options?.includeBackground === true || options?.filter?.includeBackground === true) {
          withBackgroundAttempts++;
          return Promise.reject(new Error("unknown field includeBackground"));
        }
        withoutBackgroundCalls++;
        const result: FakeListResult = {
          entries: [
            { agent: { id: "a", status: "running", archivedAt: null, backgroundWork: { count: 0 } } },
          ],
          pageInfo: { hasMore: false, nextCursor: null },
        };
        return Promise.resolve(result);
      },
    },
    observeEvents: fakeSubagentFeed().observeEvents,
  } as never as PaseoApi;

  // Drive the reconcile interval itself, so setInterval must be mocked before contribute().
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const cleanup = contribute(context, { tracker, suppressor });
  t.after(cleanup);
  try {
    emit("agent.create.after", { agent: fakeAgent("bootstrap") }, paseo);
    await flushMicrotasks();

    // The first page with includeBackground was rejected and retried without it; the hold
    // still landed.
    assert.equal(withBackgroundAttempts, 1);
    assert.equal(withoutBackgroundCalls >= 1, true);
    assert.equal(children.length, 1);
    assert.equal(suppressor.active, true);

    // The next reconcile tick goes straight to the accepted shape for this handle.
    t.mock.timers.tick(RECONCILE_INTERVAL_MS);
    await flushMicrotasks();
    assert.equal(withBackgroundAttempts, 1);
    assert.equal(suppressor.active, true);
  } finally {
    cleanup();
  }
});
