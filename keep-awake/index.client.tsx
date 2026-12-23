import type { PluginClientContext } from "@getpaseo/plugin/client";
import { createKeepAwakeComposerPill } from "./client/composer-pill.js";
import { createHeaderButtons } from "./client/header-buttons.js";
import { KeepAwakeIcon } from "./client/keep-awake-icon.js";
import { collectAllPages } from "./client/list-all.js";
import { createKeepAwakeModePopover } from "./client/mode-popover.js";
import { setKeepAwakeMode } from "./client/mode.js";
import { MODE_PRESENTATION } from "./client/modes.js";
import { createPlacementController } from "./client/placement.js";
import { createKeepAwakeSidebarItem } from "./client/sidebar-item.js";
import { KeepAwakeSettingsScreen } from "./client/settings-screen.js";
import { DEFAULT_SETTINGS, KEEP_AWAKE_MODES } from "./shared/settings.js";
import { placementSubscription } from "./shared/status.js";

const REFRESH_DEBOUNCE_MS = 250;
const WORKSPACE_PAGE_LIMIT = 200;

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({
    id: "keep-awake",
    title: "Settings",
    icon: "Coffee",
    Component: KeepAwakeSettingsScreen,
  });

  client.addCommandCenterItem({
    id: "open-keep-awake-settings",
    title: "Keep awake settings",
    icon: "Coffee",
    context: "global",
    onSelect({ openSettings }) {
      openSettings("keep-awake");
    },
  });

  for (const mode of KEEP_AWAKE_MODES) {
    const { label, icon } = MODE_PRESENTATION[mode];
    client.addCommandCenterItem({
      id: `set-keep-awake-${mode}`,
      title: `Keep awake: ${label.toLowerCase()}`,
      icon,
      keywords: ["caffeine", "sleep", "insomnia", "display", "awake"],
      context: "global",
      async onSelect({ rpc }) {
        if ((await setKeepAwakeMode(rpc, mode)) === null) {
          throw new Error("Could not change the keep-awake setting");
        }
      },
    });
  }

  // Wrapped in an arrow so the call keeps its receiver regardless of how the
  // host implements openSettings.
  const modePopover = createKeepAwakeModePopover((id) => client.openSettings(id));
  const composerPill = createKeepAwakeComposerPill(modePopover);
  const sidebarItem = createKeepAwakeSidebarItem(modePopover);

  const buttons = createHeaderButtons({
    add: (workspaceId) =>
      client.addHeaderButton({
        id: "keep-awake",
        workspaceId,
        button: {
          title: "Keep awake",
          icon: KeepAwakeIcon,
          behavior: {
            kind: "popover",
            Content: modePopover,
          },
        },
      }),
  });

  let disposed = false;
  let workspaceEnabled = false;
  // Bumped on every workspace-header start/stop so an in-flight workspaces.list from a
  // previous activation can tell it is stale and release its stream instead of reconciling.
  let workspaceGeneration = 0;
  let stopListening: (() => void) | null = null;
  let releaseStream: (() => Promise<void>) | null = null;
  let pending: ReturnType<typeof setTimeout> | null = null;

  async function refresh(generation: number): Promise<void> {
    try {
      const first = await client.paseo.workspaces.list({ page: { limit: WORKSPACE_PAGE_LIMIT } });
      const entries = await collectAllPages(first, (cursor) =>
        client.paseo.workspaces.list({ page: { limit: WORKSPACE_PAGE_LIMIT, cursor } }),
      );
      if (!disposed && workspaceEnabled && generation === workspaceGeneration) {
        buttons.reconcile(entries.map((workspace) => workspace.id));
      }
    } catch (error) {
      console.error("[keep-awake] could not list workspaces", error);
    }
  }

  function scheduleRefresh(generation: number): void {
    if (pending !== null || disposed || !workspaceEnabled || generation !== workspaceGeneration) {
      return;
    }
    pending = setTimeout(() => {
      pending = null;
      void refresh(generation);
    }, REFRESH_DEBOUNCE_MS);
  }

  function startWorkspaceHeader(): void {
    if (disposed || workspaceEnabled) {
      return;
    }
    workspaceEnabled = true;
    const generation = ++workspaceGeneration;

    void (async () => {
      try {
        const initial = await client.paseo.workspaces.list({
          subscribe: {},
          page: { limit: WORKSPACE_PAGE_LIMIT },
        });
        if (disposed || !workspaceEnabled || generation !== workspaceGeneration) {
          await initial.subscription.release();
          return;
        }
        releaseStream = () => initial.subscription.release();
        const entries = await collectAllPages(initial, (cursor) =>
          client.paseo.workspaces.list({ page: { limit: WORKSPACE_PAGE_LIMIT, cursor } }),
        );
        if (disposed || !workspaceEnabled || generation !== workspaceGeneration) {
          return;
        }
        buttons.reconcile(entries.map((workspace) => workspace.id));
        stopListening = client.paseo.workspaces.subscribe(() => scheduleRefresh(generation));
      } catch (error) {
        console.error("[keep-awake] could not track workspaces", error);
      }
    })();
  }

  async function stopWorkspaceHeader(): Promise<void> {
    workspaceEnabled = false;
    workspaceGeneration++;
    if (pending !== null) {
      clearTimeout(pending);
      pending = null;
    }
    stopListening?.();
    stopListening = null;
    buttons.clear();
    const release = releaseStream;
    releaseStream = null;
    if (release !== null) {
      await release();
    }
  }

  const placements = createPlacementController({
    addAboveComposer: () =>
      client.addComposerPillItem({
        id: "keep-awake-composer",
        title: "Keep awake",
        Component: composerPill,
      }),
    addSidebarFooter: () =>
      client.addSidebarFooterItem({
        id: "keep-awake-footer",
        title: "Keep awake",
        Component: sidebarItem,
      }),
    addSidebarHeader: () =>
      client.addSidebarHeaderItem({
        id: "keep-awake-header",
        title: "Keep awake",
        Component: sidebarItem,
      }),
    startWorkspaceHeader,
    stopWorkspaceHeader,
  });

  // Nothing registers until the server pushes the first placement snapshot, so a placement
  // the user turned off never flashes before its first value lands. If the placement
  // subscription errors or closes before any snapshot arrives (for example the server half is
  // unavailable), fall back to the default placement so the workspace header button — the
  // long-standing location — still registers instead of no UI at all.
  let receivedPlacement = false;
  const applyDefaultPlacement = (): void => {
    if (disposed || receivedPlacement) {
      return;
    }
    try {
      placements.apply({
        showAboveComposer: DEFAULT_SETTINGS.showAboveComposer,
        showInSidebarFooter: DEFAULT_SETTINGS.showInSidebarFooter,
        showInSidebarHeader: DEFAULT_SETTINGS.showInSidebarHeader,
        showInWorkspaceHeader: DEFAULT_SETTINGS.showInWorkspaceHeader,
      });
    } catch (error) {
      console.error("[keep-awake] could not apply the default placement", error);
    }
  };
  const placementHandle = client.subscribe(
    placementSubscription,
    {},
    (placement) => {
      receivedPlacement = true;
      placements.apply(placement);
    },
    {
      onClosed: () => {
        applyDefaultPlacement();
      },
    },
  );
  void placementHandle.ready.catch(() => {
    applyDefaultPlacement();
  });

  return async () => {
    disposed = true;
    void placementHandle.release().catch(() => undefined);
    await placements.clear();
    if (pending !== null) {
      clearTimeout(pending);
      pending = null;
    }
    stopListening?.();
    stopListening = null;
    buttons.clear();
    const release = releaseStream;
    releaseStream = null;
    await release?.();
  };
}
