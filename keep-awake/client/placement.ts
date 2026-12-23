import type { KeepAwakePlacement } from "../shared/status.js";

export type PlacementCleanup = () => void | Promise<void>;

export interface PlacementHost {
  addAboveComposer(): PlacementCleanup;
  addSidebarFooter(): PlacementCleanup;
  addSidebarHeader(): PlacementCleanup;
  startWorkspaceHeader(): void;
  stopWorkspaceHeader(): void | Promise<void>;
}

export interface PlacementController {
  /** Apply a placement snapshot. Idempotent: only transitions register or unregister. */
  apply(placement: KeepAwakePlacement): void;
  /** Remove every active registration and stop the workspace header loop. Safe to call twice. */
  clear(): Promise<void>;
  readonly disposed: boolean;
  readonly aboveComposerActive: boolean;
  readonly sidebarFooterActive: boolean;
  readonly sidebarHeaderActive: boolean;
  readonly workspaceHeaderActive: boolean;
}

/**
 * Owns the four independent Keep Awake placements. Nothing is registered until the first
 * placement snapshot arrives (from the server's placement subscription), so a disabled
 * placement never flashes on screen before its first value lands. A closure, not a class,
 * for the same Hermes reason as createHeaderButtons.
 */
export function createPlacementController(host: PlacementHost): PlacementController {
  let composerCleanup: PlacementCleanup | null = null;
  let footerCleanup: PlacementCleanup | null = null;
  let headerCleanup: PlacementCleanup | null = null;
  let workspaceActive = false;
  let disposed = false;

  const runCleanup = (cleanup: PlacementCleanup | null): Promise<void> => {
    if (cleanup === null) {
      return Promise.resolve();
    }
    try {
      return Promise.resolve(cleanup()).catch(() => undefined);
    } catch {
      return Promise.resolve();
    }
  };

  const stopWorkspace = (): Promise<void> => {
    if (!workspaceActive) {
      return Promise.resolve();
    }
    workspaceActive = false;
    try {
      return Promise.resolve(host.stopWorkspaceHeader()).catch(() => undefined);
    } catch {
      return Promise.resolve();
    }
  };

  return {
    apply(placement: KeepAwakePlacement): void {
      if (disposed) {
        return;
      }
      if (placement.showAboveComposer && composerCleanup === null) {
        composerCleanup = host.addAboveComposer();
      } else if (!placement.showAboveComposer && composerCleanup !== null) {
        const cleanup = composerCleanup;
        composerCleanup = null;
        void runCleanup(cleanup);
      }

      if (placement.showInSidebarFooter && footerCleanup === null) {
        footerCleanup = host.addSidebarFooter();
      } else if (!placement.showInSidebarFooter && footerCleanup !== null) {
        const cleanup = footerCleanup;
        footerCleanup = null;
        void runCleanup(cleanup);
      }

      if (placement.showInSidebarHeader && headerCleanup === null) {
        headerCleanup = host.addSidebarHeader();
      } else if (!placement.showInSidebarHeader && headerCleanup !== null) {
        const cleanup = headerCleanup;
        headerCleanup = null;
        void runCleanup(cleanup);
      }

      if (placement.showInWorkspaceHeader && !workspaceActive) {
        workspaceActive = true;
        host.startWorkspaceHeader();
      } else if (!placement.showInWorkspaceHeader && workspaceActive) {
        void stopWorkspace();
      }
    },

    async clear(): Promise<void> {
      if (disposed) {
        return;
      }
      disposed = true;
      const composer = composerCleanup;
      const footer = footerCleanup;
      const header = headerCleanup;
      composerCleanup = null;
      footerCleanup = null;
      headerCleanup = null;
      await Promise.all([
        runCleanup(composer),
        runCleanup(footer),
        runCleanup(header),
        stopWorkspace(),
      ]);
    },

    get disposed(): boolean {
      return disposed;
    },
    get aboveComposerActive(): boolean {
      return composerCleanup !== null;
    },
    get sidebarFooterActive(): boolean {
      return footerCleanup !== null;
    },
    get sidebarHeaderActive(): boolean {
      return headerCleanup !== null;
    },
    get workspaceHeaderActive(): boolean {
      return workspaceActive;
    },
  };
}
