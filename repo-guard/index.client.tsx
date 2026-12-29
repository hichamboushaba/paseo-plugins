import type { PluginClientContext } from "@getpaseo/plugin/client";
import { RepoGuardSettingsScreen } from "./client/settings-screen.js";

export default function contribute(client: PluginClientContext) {
  return client.addSettingsScreen({
    id: "rules",
    title: "Repo Guard",
    icon: "Shield",
    Component: RepoGuardSettingsScreen,
  });
}
