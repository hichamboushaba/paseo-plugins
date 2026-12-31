import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { DiffThreadsPanel } from "./client/panel.js";

export default function contribute(client: PluginClientContext) {
  const stopPanel = client.addWorkspacePanel({
    id: "diff-threads",
    title: "Diff Threads",
    icon: "MessageSquareCode",
    locations: ["workspace", "explorer"],
    minWidth: 520,
    params: z.object({ threadId: z.string().optional() }),
    Component: DiffThreadsPanel,
  });
  const stopAction = client.addAction({
    id: "open",
    title: "Open Diff Threads",
    icon: "MessageSquareCode",
    context: "workspace",
    run({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "diff-threads" });
    },
  });
  const stopKey = client.addKeybinding({ action: "open", combo: "Mod+Shift+D" });
  const stopCmd = client.addCommandCenterItem({
    id: "open-diff-threads",
    action: "open",
    keywords: ["diff", "review", "comments"],
  });
  return () => {
    stopCmd();
    stopKey();
    stopAction();
    stopPanel();
  };
}
