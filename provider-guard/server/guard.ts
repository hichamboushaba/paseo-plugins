import type { PluginHooks, PluginSettings } from "@getpaseo/plugin/server";
import { isAllowed, type rulesSettings } from "../shared/rules.js";
import { readRepo } from "./git-remote.js";

const PARENT_AGENT_LABEL = "paseo.parent-agent-id";

type OpenRequest = Pick<
  PluginHooks["agent.open.before"]["request"],
  "provider" | "cwd" | "reason" | "labels"
>;
type RulesReader = Pick<PluginSettings<typeof rulesSettings.schema>, "read">;

/**
 * Throws, which makes Paseo refuse the launch, when the rules do not allow the provider in the agent's repository.
 * A detached agent has no parent label, so only `callerAgentId` tells that another agent started it.
 */
export async function assertLaunchAllowed(
  request: OpenRequest,
  rules: RulesReader,
  callerAgentId?: string,
): Promise<void> {
  if (request.reason !== "create") return;
  const startedByAgent = callerAgentId !== undefined || Boolean(request.labels[PARENT_AGENT_LABEL]);

  const current = await rules.read();
  if (current.status !== "ready") {
    if (!startedByAgent) return;
    throw new Error(
      `Provider Guard cannot read its rules, so agents cannot start other agents on this host. ` +
        `Ask the user to open the Provider Guard settings. ${current.error}`,
    );
  }
  const { appliesTo, providers } = current.values;
  if (appliesTo === "agent-started" && !startedByAgent) return;
  const rule = providers[request.provider];
  if (rule === undefined) return;

  const refuse = (place: string) =>
    new Error(
      `Provider Guard refused this launch: provider "${request.provider}" is not allowed in ${place}. ` +
        `Do not retry. Use a different provider for this repository.`,
    );
  const repo = await readRepo(request.cwd).catch((error: Error) => {
    throw refuse(`${request.cwd}, because its Git remote could not be read (${error.message})`);
  });
  if (!isAllowed(rule, repo)) throw refuse(repo ?? `${request.cwd}, which has no Git remote named "origin"`);
}
