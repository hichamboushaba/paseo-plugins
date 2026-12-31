import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ProviderGuardSettingsScreen } from "./client/settings-screen.js";

export default function contribute(client: PluginClientContext) {
  return client.addSettingsScreen({
    id: "rules",
    title: "Provider Guard",
    icon: "Shield",
    Component: ProviderGuardSettingsScreen,
  });
}
