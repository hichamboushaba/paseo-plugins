import type { PluginClientContext } from "@getpaseo/plugin/client";
import { withSidebarErrorBoundary } from "./client/error-boundary.js";
import { ThreadlineSettingsScreen } from "./client/settings-screen.js";
import {
  ACTION_FOCUS_SEARCH,
  ACTION_NEXT_ATTENTION,
  ACTION_NEXT_THREAD,
  ACTION_PREV_THREAD,
} from "./client/shortcuts.js";
import { ThreadlineView } from "./client/view.js";

const GuardedThreadlineView = withSidebarErrorBoundary("threadline", ThreadlineView);

export default function contribute(client: PluginClientContext) {
  const cleanups = [
    client.addSidebarView({
      id: "threadline",
      title: "Threadline",
      Component: GuardedThreadlineView,
    }),
    client.addSettingsScreen({
      id: "settings",
      title: "Threadline",
      icon: "ListTree",
      Component: ThreadlineSettingsScreen,
    }),
    client.addAction({
      id: ACTION_NEXT_ATTENTION,
      title: "Next thread needing attention",
      icon: "Bell",
      context: "global",
    }),
    client.addKeybinding({
      action: ACTION_NEXT_ATTENTION,
      combo: "Mod+Shift+U",
    }),
    client.addAction({
      id: ACTION_NEXT_THREAD,
      title: "Next thread in sidebar",
      icon: "ArrowDown",
      context: "global",
    }),
    client.addKeybinding({
      action: ACTION_NEXT_THREAD,
      combo: "Mod+Alt+ArrowDown",
    }),
    client.addAction({
      id: ACTION_PREV_THREAD,
      title: "Previous thread in sidebar",
      icon: "ArrowUp",
      context: "global",
    }),
    client.addKeybinding({
      action: ACTION_PREV_THREAD,
      combo: "Mod+Alt+ArrowUp",
    }),
    client.addAction({
      id: ACTION_FOCUS_SEARCH,
      title: "Focus sidebar search",
      icon: "Search",
      context: "global",
    }),
    client.addKeybinding({
      action: ACTION_FOCUS_SEARCH,
      combo: "Mod+Alt+F",
    }),
  ];

  return () => {
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      cleanups[i]();
    }
  };
}
