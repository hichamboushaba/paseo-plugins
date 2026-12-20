import type { PluginClientContext, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import type { PluginState } from "../shared/types.js";

export type SettingsId = "profiles" | "routing" | "display";

/** What a bound component receives from the host that created it. One host exists per `contribute` call. */
export interface PluginHost {
  openSettings(id: SettingsId): void;
  composers: PluginClientContext["composers"];
  workspaceLayout: PluginClientContext["workspaceLayout"];
  /** Opens and focuses an agent tab inside its workspace; returns true if the layout accepted it. */
  openAgentTab(workspaceId: string, agentId: string): boolean;
  /** Adds a listener to the host's single state subscription. Returns the function that removes it. */
  subscribeState(listener: (state: PluginState) => void): () => void;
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
  const stop = open((state) => {
    for (const listener of [...listeners]) listener(state);
  });
  return {
    subscribe(listener: (state: PluginState) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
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

const DRAFT_PANEL_IDS = new Set(["paseo/draft", "paseo/new_tab"]);

/** True when a workspace's layout currently shows a draft or new-chat tab in its focused or active main pane. */
export function hasActiveDraftTab(layout: PluginWorkspaceLayoutState): boolean {
  const activeTabIds = new Set<string>();
  if (layout.focusedTabId !== null) activeTabIds.add(layout.focusedTabId);
  for (const pane of layout.panes) {
    if (pane.kind === "main" && pane.activeTabId !== null) activeTabIds.add(pane.activeTabId);
  }
  return layout.tabs.some((tab) => activeTabIds.has(tab.id) && DRAFT_PANEL_IDS.has(tab.panelId));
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
 * Finds the workspace ID whose draft composer is most likely active.
 * - One workspace with an active draft tab -> returns it.
 * - Multiple workspaces with active draft tabs -> prefers the one touched most recently (if recorded),
 *   otherwise returns null so callers never guess the wrong workspace.
 */
export function pickActiveDraftWorkspaceId(
  workspaceIds: readonly string[],
  readLayout: (workspaceId: string) => PluginWorkspaceLayoutState | null,
  lastActivityByWorkspace: ReadonlyMap<string, number>,
): string | null {
  const candidates = listActiveDraftWorkspaceIds(workspaceIds, readLayout);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0] ?? null;

  let bestId: string | null = null;
  let bestAt = -1;
  let tied = false;
  for (const id of candidates) {
    const at = lastActivityByWorkspace.get(id);
    if (at === undefined) continue;
    if (at > bestAt) {
      bestId = id;
      bestAt = at;
      tied = false;
    } else if (at === bestAt) {
      tied = true;
    }
  }
  return tied ? null : bestId;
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
