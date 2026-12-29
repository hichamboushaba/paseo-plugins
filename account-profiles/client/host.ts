import type { PluginClientContext, PluginWorkspaceLayout, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import type { PluginState } from "../shared/types.js";

type SettingsId = "profiles" | "routing" | "display";

/** What a bound component receives from the host that created it. One host exists per `contribute` call. */
export interface PluginHost {
  openSettings(id: SettingsId): void;
  composers: PluginClientContext["composers"];
  workspaceLayout: PluginClientContext["workspaceLayout"];
  focusTracker: FocusTracker;
  /** Opens and focuses an agent tab inside its workspace; returns true if the layout accepted it. */
  openAgentTab(workspaceId: string, agentId: string): boolean;
  /** Adds a listener to the host's single state subscription. Returns the function that removes it. */
  subscribeState(listener: (state: PluginState) => void): () => void;
  /** The latest state from that subscription, or null before the first one arrives. */
  getState(): PluginState | null;
  /** Tracks the project currently chosen on the New workspace screen for this host. */
  getNewWorkspaceProject(): string | null;
  setNewWorkspaceProject(projectId: string | null): void;
  subscribeNewWorkspaceProject(listener: () => void): () => void;
}

export interface HostProps {
  readonly pluginHost: PluginHost;
}

/**
 * Fans one source subscription out to any number of listeners. `open` starts the source and returns
 * the function that stops it, so every mounted surface shares one daemon subscription.
 */
export function createStateFanout(open: (onState: (state: PluginState) => void) => () => void) {
  const listeners = new Set<(state: PluginState) => void>();
  let latest: PluginState | null = null;
  const stop = open((state) => {
    latest = state;
    for (const listener of [...listeners]) listener(state);
  });
  return {
    subscribe(listener: (state: PluginState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getState: (): PluginState | null => latest,
    stop,
  };
}

/** Simple host-scoped observable value backed by a plain closure. */
export function createValueStore<T>(initial: T) {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get(): T {
      return current;
    },
    set(next: T): void {
      if (Object.is(current, next)) return;
      current = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Not `paseo/new_tab`: that page has no composer, and Paseo reports one for every workspace this device never opened. */
const DRAFT_PANEL_ID = "paseo/draft";

/** True when a workspace's layout currently shows a new chat in its focused or active main pane. */
export function hasActiveDraftTab(layout: PluginWorkspaceLayoutState): boolean {
  const activeTabIds = new Set<string>();
  if (layout.focusedTabId !== null) activeTabIds.add(layout.focusedTabId);
  for (const pane of layout.panes) {
    if (pane.kind === "main" && pane.activeTabId !== null) activeTabIds.add(pane.activeTabId);
  }
  return layout.tabs.some((tab) => activeTabIds.has(tab.id) && tab.panelId === DRAFT_PANEL_ID);
}

/** Every workspace whose layout shows a draft or new-chat tab in a focused or active main pane. */
export function listActiveDraftWorkspaceIds(
  workspaceIds: readonly string[],
  readLayout: (workspaceId: string) => PluginWorkspaceLayoutState | null,
): string[] {
  return workspaceIds.filter((workspaceId) => {
    const layout = readLayout(workspaceId);
    return layout !== null && hasActiveDraftTab(layout);
  });
}

/**
 * The workspace a draft composer belongs to. Paseo does not say, so with several open drafts this takes `openedIn`, the
 * workspace whose tab opened as the composer appeared. Null when that is unknown, so callers never guess an account.
 */
export function pickActiveDraftWorkspaceId(draftWorkspaceIds: readonly string[], openedIn: string | null): string | null {
  if (draftWorkspaceIds.length === 1) return draftWorkspaceIds[0] ?? null;
  return openedIn !== null && draftWorkspaceIds.includes(openedIn) ? openedIn : null;
}

/** How soon after a tab switch a composer must appear to count as the one that switch opened. */
const JUST_SWITCHED_MS = 2_000;

interface FocusTracker {
  /** Starts watching workspaces that are not watched yet. */
  track(workspaceIds: readonly string[]): void;
  /** The workspace where the user switched tabs a moment ago, or null. Older switches say nothing about what is on screen. */
  justSwitchedIn(): string | null;
  /** Calls `listener` after any watched layout changes. */
  subscribe(listener: () => void): () => void;
  stop(): void;
}

/** Notices tab switches. Runs from plugin start, so it already watches when a new chat opens. */
export function createFocusTracker(
  layoutOf: (workspaceId: string) => Pick<PluginWorkspaceLayout, "get" | "subscribe">,
  now: () => number = Date.now,
): FocusTracker {
  const stops = new Map<string, () => void>();
  const listeners = new Set<() => void>();
  let last: { workspaceId: string; at: number } | null = null;
  // Separate function so each subscription gets its own activation record on Hermes, where
  // dynamically evaluated `for...of` loops share block bindings across iterations.
  const watchWorkspace = (workspaceId: string) => {
    if (stops.has(workspaceId)) return;
    const layout = layoutOf(workspaceId);
    let focusedTabId = layout.get().focusedTabId;
    stops.set(
      workspaceId,
      layout.subscribe(() => {
        const next = layout.get().focusedTabId;
        // A change from or to null is a layout loading or closing. Same-tab changes are titles and background work.
        if (next !== null && focusedTabId !== null && next !== focusedTabId) last = { workspaceId, at: now() };
        focusedTabId = next;
        for (const listener of [...listeners]) listener();
      }),
    );
  };
  return {
    track(workspaceIds) {
      for (const workspaceId of workspaceIds) watchWorkspace(workspaceId);
    },
    justSwitchedIn: () => (last !== null && now() - last.at <= JUST_SWITCHED_MS ? last.workspaceId : null),
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      for (const stop of stops.values()) stop();
      stops.clear();
      listeners.clear();
    },
  };
}

/**
 * Focuses the composer of a chat that was just started. Its composer may not be mounted yet, so it is tried
 * a few times. Resolves false when no composer could take focus, and the caller then falls back to a message.
 */
export async function focusAgentComposer(
  composers: PluginClientContext["composers"],
  agentId: string,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<boolean> {
  const attempts = options.attempts ?? 3;
  const delayMs = options.delayMs ?? 150;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    for (const composer of composers({ agentId })) {
      try {
        await composer.focus();
        return true;
      } catch {
        // Not ready yet; the next composer or the next attempt may succeed.
      }
    }
    if (attempt < attempts) await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
  }
  return false;
}
