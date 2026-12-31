import type { PluginServerContext } from "@getpaseo/plugin/server";
import { assertLaunchAllowed } from "./server/guard.js";
import { listRepos } from "./server/repos.js";
import { listReposRpc } from "./shared/rpc.js";
import { rulesSettings } from "./shared/rules.js";

export default function contribute(server: PluginServerContext) {
  const rules = server.registerSettings(rulesSettings);
  server.handle(listReposRpc, (_input, { paseo }) => listRepos(paseo));
  // agent.create.before runs earlier but cannot tell who is starting the agent.
  return server.addHook("agent.open.before", async ({ request }) => assertLaunchAllowed(request, rules));
}
