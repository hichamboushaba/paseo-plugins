import type { PluginClientContext, PluginScreenProps, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { IssueDeskScreen } from "./client/issue-desk-screen.js";
import {
  ConnectionSettingsScreen,
  PromptsSettingsScreen,
  ReposSettingsScreen,
} from "./client/settings-screen.js";
import { ISSUE_DESK_ICON } from "./shared/icon.js";

function IssueDeskSidebarItem({ currentScreen, openScreen }: PluginSidebarItemProps) {
  return (
    <SidebarRow
      icon={ISSUE_DESK_ICON}
      active={currentScreen?.screenId === "main"}
      onPress={() => openScreen({ screenId: "main" })}
    />
  );
}

export default function contribute(client: PluginClientContext) {
  // Bound once here, so Paseo keeps one component identity for the screen.
  function BoundIssueDeskScreen(props: PluginScreenProps) {
    return <IssueDeskScreen {...props} openSettings={(id) => client.openSettings(id)} />;
  }

  const stops = [
    client.addScreen({ id: "main", title: "Issue Desk", Component: BoundIssueDeskScreen }),
    client.addSidebarHeaderItem({ id: "main", title: "Issue Desk", Component: IssueDeskSidebarItem }),
    client.addSettingsScreen({
      id: "connection",
      title: "Connection",
      icon: "Plug",
      Component: ConnectionSettingsScreen,
    }),
    client.addSettingsScreen({
      id: "prompts",
      title: "Prompts",
      icon: "MessageSquareText",
      Component: PromptsSettingsScreen,
    }),
    client.addSettingsScreen({
      id: "repos",
      title: "Repositories",
      icon: "FolderGit2",
      Component: ReposSettingsScreen,
    }),
    client.addCommandCenterItem({
      id: "open-issue-desk",
      title: "Open Issue Desk",
      icon: ISSUE_DESK_ICON,
      keywords: ["issue-desk", "issues", "linear", "github", "board"],
      context: "global",
      onSelect({ openScreen }) {
        openScreen({ screenId: "main" });
      },
    }),
  ];

  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
