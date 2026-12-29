import type { PluginServerContext } from "@getpaseo/plugin/server";
import { assertLaunchAllowed, rulesSettings } from "./server/guard.js";

export default function contribute(server: PluginServerContext) {
  const rules = server.registerSettings(rulesSettings);
  // agent.create.before runs earlier but cannot tell who is starting the agent.
  return server.addHook("agent.open.before", async ({ request }) => assertLaunchAllowed(request, rules));
}
