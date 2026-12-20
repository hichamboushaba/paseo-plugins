import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createServerPlugin } from "./server/plugin.js";

// Paseo calls this once per daemon load. Everything that routes agents lives in server/plugin.ts.
export default function contribute(server: PluginServerContext) {
  return createServerPlugin(server);
}
