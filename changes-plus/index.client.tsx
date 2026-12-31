import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import { ChangesPlusPanel } from "./client/panel.js";

export default function contribute(client: PluginClientContext) {
  const stopPanel = client.addWorkspacePanel({
    id: "changes-plus",
    title: "Changes+",
    icon: "MessageSquareCode",
    locations: ["workspace", "explorer"],
    minWidth: 520,
    params: z.object({ threadId: z.string().optional() }),
    Component: ChangesPlusPanel,
  });
  const stopAction = client.addAction({
    id: "open",
    title: "Open Changes+",
    icon: "MessageSquareCode",
    context: "workspace",
    run({ workspaceLayout }) {
      workspaceLayout.open({ panelId: "changes-plus" });
    },
  });
  const stopKey = client.addKeybinding({ action: "open", combo: "Mod+Shift+D" });
  const stopCmd = client.addCommandCenterItem({
    id: "open-changes-plus",
    action: "open",
    keywords: ["changes", "diff", "review", "comments"],
  });
  return () => {
    stopCmd();
    stopKey();
    stopAction();
    stopPanel();
  };
}
