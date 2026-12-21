import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createClientErrorLogger } from "./server/error-report.js";
import { reportClientErrorRpc } from "./shared/error-report.js";
import { layoutSettings } from "./shared/layout.js";

export default function contribute(server: PluginServerContext) {
  const handleClientError = createClientErrorLogger();
  server.registerSettings(layoutSettings);
  server.handle(reportClientErrorRpc, async (input) => handleClientError(input));
  return () => {};
}
