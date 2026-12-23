import type {
  PluginHookContext,
  PluginServerContext,
  PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import {
  BackgroundWorkTracker,
  nonHeartbeatCountFromSummary,
} from "./server/background-work.js";
import { listAgentSnapshotViaCli, type AgentSnapshot } from "./server/cli-agents.js";
import { applySubagentUpdate } from "./server/subagents.js";
import { SleepSuppressor } from "./server/suppressor.js";
import { HoldTracker } from "./server/tracker.js";
import { DEFAULT_SETTINGS, keepAwakeSettings, shouldHold, type KeepAwakeSettings } from "./shared/settings.js";
import {
  placementSubscription,
  statusSubscription,
  type KeepAwakePlacement,
  type KeepAwakeStatus,
} from "./shared/status.js";

export const RECONCILE_INTERVAL_MS = 60_000;
export const RELEASE_GRACE_MS = 60_000;
export const STATUS_COUNTDOWN_INTERVAL_MS = 1_000;
const PAGE_LIMIT = 200;

// Paseo's plugin build resolves even type-only imports, and the daemon supplies @getpaseo/plugin but
// not @getpaseo/client -- an npm install has no devDependencies to fall back on -- so take the API
// type from the hook context instead of importing it.
type PaseoApi = PluginHookContext["paseo"];

export default function contribute(
  server: PluginServerContext,
  dependencies: { tracker?: HoldTracker; suppressor?: SleepSuppressor } = {},
) {
  const tracker = dependencies.tracker ?? new HoldTracker();
  // Separate from `tracker`: reconcile() replaces its contents with a fresh snapshot of running
  // agents on every tick, which would drop these push-only holds that only the subagent feed
  // maintains.
  const subagents = new HoldTracker();
  // Same reasoning for background work: reconcile() also refreshes it from the agent list, but
  // push updates between ticks are the fresher source, so it keeps its own state.
  const backgroundWork = new BackgroundWorkTracker();
  const suppressor = dependencies.suppressor ?? new SleepSuppressor();
  let settingsValues: KeepAwakeSettings = DEFAULT_SETTINGS;
  let paseo: PaseoApi | null = null;
  let disposed = false;

  // --- Status subscription ---------------------------------------------------
  // Subscribers are pushed a fresh snapshot whenever anything visible changes. A synchronous
  // handler returning its cleanup keeps the subscription open (see `PluginServerContext.handle`);
  // an async handler resolving to `undefined` would close it at once, so the handler below stays
  // synchronous and pushes the initial snapshot itself.
  const subscribers = new Set<PluginSubscriptionContext<KeepAwakeStatus>>();
  let countdownTimer: ReturnType<typeof setInterval> | null = null;

  // --- Placement subscription ------------------------------------------------
  // Pushed only when a placement flag actually changes (see pushPlacement), so unrelated
  // settings changes never churn client registrations. Nothing is pushed until the real
  // settings have loaded (settingsReady): subscribers that arrive earlier wait for the loaded
  // placement instead of flashing the in-memory defaults first.
  const placementSubscribers = new Set<PluginSubscriptionContext<KeepAwakePlacement>>();
  let lastPlacement: KeepAwakePlacement | null = null;
  let settingsReady = false;

  const buildPlacement = (): KeepAwakePlacement => ({
    showAboveComposer: settingsValues.showAboveComposer,
    showInSidebarFooter: settingsValues.showInSidebarFooter,
    showInSidebarHeader: settingsValues.showInSidebarHeader,
    showInWorkspaceHeader: settingsValues.showInWorkspaceHeader,
  });

  const pushPlacement = (): void => {
    if (disposed || !settingsReady) {
      return;
    }
    const next = buildPlacement();
    if (
      lastPlacement !== null &&
      lastPlacement.showAboveComposer === next.showAboveComposer &&
      lastPlacement.showInSidebarFooter === next.showInSidebarFooter &&
      lastPlacement.showInSidebarHeader === next.showInSidebarHeader &&
      lastPlacement.showInWorkspaceHeader === next.showInWorkspaceHeader
    ) {
      return;
    }
    lastPlacement = next;
    for (const subscriber of [...placementSubscribers]) {
      void subscriber.push(next).catch(() => {
        // A subscriber that is going away will be removed by its cleanup.
      });
    }
  };

  const buildStatus = (): KeepAwakeStatus => ({
    platform: process.platform,
    supported: suppressor.supported,
    holding: suppressor.active,
    heldBy: tracker.ids(),
    holdReason: describeHold(
      tracker.ids().length,
      subagents.ids().length,
      backgroundWork.totalCount,
      suppressor.releaseInMs,
    ),
    command: suppressor.describe({
      keepDisplayAwake: settingsValues.keepDisplayAwake,
      customCommand: settingsValues.customCommand,
    }),
    commandError: suppressor.commandError,
  });

  const refreshCountdownTimer = (): void => {
    const wanted =
      !disposed && subscribers.size > 0 && suppressor.releaseInMs !== null;
    if (!wanted) {
      if (countdownTimer !== null) {
        clearInterval(countdownTimer);
        countdownTimer = null;
      }
      return;
    }
    if (countdownTimer === null) {
      countdownTimer = setInterval(() => {
        pushStatus();
        // pushStatus() re-evaluates whether the countdown is still running.
      }, STATUS_COUNTDOWN_INTERVAL_MS);
      countdownTimer.unref?.();
    }
  };

  const pushStatus = (): void => {
    if (disposed || subscribers.size === 0) {
      refreshCountdownTimer();
      return;
    }
    const status = buildStatus();
    for (const subscriber of [...subscribers]) {
      void subscriber.push(status).catch(() => {
        // A subscriber that is going away will be removed by its cleanup; a failed push is not
        // a reason to tear down the others.
      });
    }
    refreshCountdownTimer();
  };

  let applying = false;

  const stopSuppressorListener = suppressor.onChange(() => {
    if (!applying) {
      pushStatus();
    }
  });

  const apply = (): void => {
    if (disposed) {
      return;
    }
    applying = true;
    try {
      suppressor.sync(
        shouldHold(
          settingsValues.mode,
          tracker.holding || subagents.holding || backgroundWork.holding,
        ),
        { keepDisplayAwake: settingsValues.keepDisplayAwake, customCommand: settingsValues.customCommand },
        settingsValues.mode === "auto" ? RELEASE_GRACE_MS : 0,
      );
    } finally {
      applying = false;
    }
    pushPlacement();
    pushStatus();
  };

  const settings = server.registerSettings(keepAwakeSettings);

  let sawSettingsUpdate = false;

  void settings
    .read()
    .then((state) => {
      if (sawSettingsUpdate) {
        return;
      }
      // The read settled, so waiting placement subscribers can stop waiting: a ready state
      // applies (and pushes) the loaded placement, while an invalid one pushes the defaults
      // settingsValues still holds. Either way they get exactly one initial snapshot.
      settingsReady = true;
      if (state.status !== "ready") {
        pushPlacement();
        return;
      }
      settingsValues = state.values;
      apply();
    })
    .catch((error: unknown) => {
      console.error("[keep-awake] settings read failed:", error);
      if (!sawSettingsUpdate) {
        settingsReady = true;
        pushPlacement();
      }
    });

  const unsubscribe = settings.subscribe((state) => {
    if (state.status !== "ready") {
      return;
    }
    sawSettingsUpdate = true;
    settingsReady = true;
    settingsValues = state.values;
    apply();
  });

  let reconcileEpoch = 0;
  let mutationEpoch = 0;

  async function reconcile(): Promise<void> {
    const epoch = ++reconcileEpoch;
    const mutationsAtStart = mutationEpoch;
    const snapshot: AgentSnapshot | null =
      paseo !== null ? await listAgentSnapshot(paseo) : await listAgentSnapshotViaCli();
    if (disposed || snapshot === null || epoch !== reconcileEpoch) {
      return;
    }
    // A turn/background-work handler may have mutated state while we were awaiting the snapshot
    // above. That handler already applied its own change, so an add from a stale snapshot is
    // harmless (it only over-holds briefly), but a drop could release a hold for work that
    // started after the snapshot was taken -- skip drops whenever that race happened.
    const skipDrops = mutationEpoch !== mutationsAtStart;
    const { added, dropped } = tracker.reconcile(snapshot.runningIds, skipDrops);
    if (added.length > 0) {
      console.log(`[keep-awake] acquired missed holds: ${added.join(", ")}`);
    }
    if (dropped.length > 0) {
      console.log(`[keep-awake] released stale holds: ${dropped.join(", ")}`);
    }
    backgroundWork.reconcile(snapshot.backgroundWork, skipDrops);
    apply();
  }

  let feed: AbortController | null = null;

  // Subscribes to the daemon's subagent and background-work feeds. Safe to call unconditionally:
  // it is a no-op once disposed, while a feed is already live, or before any handle has been
  // captured. Called on every captured handle and at the start of every reconcile tick, so a
  // failed attempt is retried the next time either happens.
  function ensureFeed(): void {
    if (disposed || feed !== null || paseo === null) {
      return;
    }
    const controller = new AbortController();
    // Set before subscribing: the observer's callbacks can fire synchronously, and they must see a
    // live feed rather than re-entering this guard.
    feed = controller;
    try {
      paseo
        .observeEvents(["agent.provider_subagents.update", "agent.background_work.update"], {
          signal: controller.signal,
        })
        .subscribe({
          snapshot: () => {},
          update: (message) => {
            if (message.type === "agent.background_work.update") {
              if (!backgroundWork.applyUpdate(message.payload)) {
                return;
              }
              mutationEpoch++;
              apply();
              console.log(
                `[keep-awake] background_work_update agent=${message.payload.agentId} ` +
                  `holding=${backgroundWork.holding} active=${suppressor.active} ` +
                  `ids=${backgroundWork.agentIds().join(",")}`,
              );
              return;
            }
            if (
              message.type !== "agent.provider_subagents.update" ||
              !applySubagentUpdate(subagents, message.payload)
            ) {
              return;
            }
            apply();
            console.log(
              `[keep-awake] subagent_update holding=${subagents.holding} active=${suppressor.active} ids=${subagents.ids().join(",")}`,
            );
          },
          error: (error) => {
            if (feed === controller) {
              feed = null;
            }
            console.error("[keep-awake] feed failed:", error);
          },
        });
    } catch (error) {
      feed = null;
      console.error("[keep-awake] could not subscribe to event feed:", error);
    }
  }

  const capture = (context: { paseo: PaseoApi }): void => {
    const isFirst = paseo === null;
    paseo = context.paseo;
    ensureFeed();
    if (isFirst) {
      void reconcile().catch((error: unknown) => {
        console.error("[keep-awake] first reconcile failed:", error);
      });
    }
  };

  server.addHook("agent.turn.before", async (payload, context) => {
    capture(context);
    tracker.add(payload.agent.id);
    mutationEpoch++;
    apply();
    console.log(
      `[keep-awake] agent.turn.before agent=${payload.agent.id} ` +
        `holding=${tracker.holding} active=${suppressor.active} ids=${tracker.ids().join(",")}`,
    );
  });

  server.addHook("agent.turn.after", async (payload, context) => {
    capture(context);
    tracker.remove(payload.agent.id);
    mutationEpoch++;
    apply();
    console.log(
      `[keep-awake] agent.turn.after agent=${payload.agent.id} ` +
        `holding=${tracker.holding} active=${suppressor.active} ids=${tracker.ids().join(",")}`,
    );
  });

  // Neither permission hook starts or ends a turn (see the README's permission-prompt
  // limitation), so these exist only to capture a handle sooner -- the event feed can then
  // start before the next turn hook, which matters most right after a reload.
  server.addHook("agent.permission.before", async (_payload, context) => {
    capture(context);
  });
  server.addHook("agent.permission.after", async (_payload, context) => {
    capture(context);
  });

  server.addHook("agent.create.after", async (_payload, context) => {
    capture(context);
  });
  server.addHook("agent.archive.after", async (payload, context) => {
    capture(context);
    if (backgroundWork.remove(payload.agent.id)) {
      mutationEpoch++;
      apply();
    }
  });
  server.addHook("workspace.create.after", async (_payload, context) => {
    capture(context);
  });
  server.addHook("workspace.archive.after", async (_payload, context) => {
    capture(context);
  });

  const timer = setInterval(() => {
    ensureFeed();
    void reconcile().catch((error: unknown) => {
      console.error("[keep-awake] reconcile failed:", error);
    });
  }, RECONCILE_INTERVAL_MS);

  void reconcile().catch((error: unknown) => {
    console.error("[keep-awake] startup reconcile failed:", error);
  });

  // Synchronous handler on purpose: returning the cleanup function keeps the subscription open
  // until the subscriber goes away, at which point the daemon invokes the cleanup once.
  server.handle(statusSubscription, (_input, context) => {
    capture(context);
    subscribers.add(context);
    void context.push(buildStatus()).catch(() => {});
    refreshCountdownTimer();
    return () => {
      subscribers.delete(context);
      refreshCountdownTimer();
    };
  });

  // Synchronous handler on purpose, like the status subscription above: returning the cleanup
  // keeps the subscription open. When the real settings have loaded, the handler pushes the
  // current placement itself; before that it only registers the subscriber, and the read /
  // subscribe paths above push the loaded placement as soon as settingsReady flips.
  server.handle(placementSubscription, (_input, context) => {
    capture(context);
    placementSubscribers.add(context);
    if (settingsReady) {
      const current = buildPlacement();
      lastPlacement = current;
      void context.push(current).catch(() => {});
    }
    return () => {
      placementSubscribers.delete(context);
    };
  });

  console.log(
    `[keep-awake] ready on ${process.platform}; ` +
      `${suppressor.supported ? "supported" : "unsupported platform, holds will be skipped"}`,
  );

  return () => {
    disposed = true;
    clearInterval(timer);
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    subscribers.clear();
    placementSubscribers.clear();
    lastPlacement = null;
    stopSuppressorListener();
    unsubscribe();
    // The daemon's plugin host disposes the PaseoApi handle before running plugin cleanup, so the
    // subscription itself is already gone -- aborting the signal we passed in is enough for the
    // library to release its own state; there is no handle left to call release() on.
    feed?.abort();
    feed = null;
    tracker.clear();
    subagents.clear();
    backgroundWork.clear();
    suppressor.stop();
  };
}

export function describeHold(
  agents: number,
  subagents: number,
  backgroundTasks: number,
  releaseInMs: number | null,
): string | null {
  const parts: string[] = [];
  if (agents > 0) {
    parts.push(`${agents} agent${agents === 1 ? "" : "s"}`);
  }
  if (subagents > 0) {
    parts.push(`${subagents} subagent${subagents === 1 ? "" : "s"}`);
  }
  if (backgroundTasks > 0) {
    parts.push(`${backgroundTasks} background task${backgroundTasks === 1 ? "" : "s"}`);
  }
  if (parts.length > 0) {
    return parts.join(", ");
  }
  return releaseInMs === null ? null : `releasing in ${Math.ceil(releaseInMs / 1000)} s`;
}

// Handles that rejected a list request with includeBackground set (older or restricted hosts).
// Remembered per handle so reconcile does not re-pay a doomed first-page request every tick.
const includeBackgroundRejected = new WeakSet<object>();

// Lists agents in one pass, without a statuses filter: agents whose last turn failed (status
// "error") can still hold live background shells, and idle agents matter for the same reason --
// an agent that ended its turn can still hold live background shells, and
// `agent.background_work.update` pushes only reach this plugin once it is subscribed --
// reconcile is how a shell that predates (re)load is picked up. Archived agents are filtered
// out by the request and closed ones skipped below, so they never hold anything. Hidden helper
// agents (background: true) are requested via includeBackground so they are not dropped.
// If a handle rejects that flag on the first page, the snapshot is retried once without it and
// the handle is remembered, so reconcile never breaks on hosts that do not accept it.
async function listAgentSnapshot(paseo: PaseoApi): Promise<AgentSnapshot | null> {
  const runningIds: string[] = [];
  const backgroundWork = new Map<string, number>();
  let cursor: string | undefined;
  let useIncludeBackground = !includeBackgroundRejected.has(paseo);
  const listPage = (withBackground: boolean, pageCursor: string | undefined) =>
    paseo.agents.list({
      ...(withBackground ? { includeBackground: true } : {}),
      filter: {
        includeArchived: false,
        ...(withBackground ? { includeBackground: true } : {}),
      },
      page: { limit: PAGE_LIMIT, cursor: pageCursor },
    });
  try {
    for (;;) {
      let result: Awaited<ReturnType<typeof listPage>>;
      try {
        result = await listPage(useIncludeBackground, cursor);
      } catch (error) {
        // Only a first-page failure can be retried without includeBackground: retrying mid-list
        // would re-read earlier pages and duplicate their entries.
        if (!useIncludeBackground || cursor !== undefined) {
          throw error;
        }
        includeBackgroundRejected.add(paseo);
        useIncludeBackground = false;
        result = await listPage(false, cursor);
      }
      for (const entry of result.entries) {
        const agent = entry.agent;
        if (agent.archivedAt !== null && agent.archivedAt !== undefined) {
          continue;
        }
        if (agent.status === "running") {
          runningIds.push(agent.id);
        }
        if (agent.status !== "closed") {
          backgroundWork.set(agent.id, nonHeartbeatCountFromSummary(agent.backgroundWork));
        }
      }
      if (!result.pageInfo.hasMore || result.pageInfo.nextCursor === null) {
        return { runningIds, backgroundWork };
      }
      cursor = result.pageInfo.nextCursor;
    }
  } catch (error) {
    console.error("[keep-awake] could not list agents:", error);
    return null;
  }
}
