import { defineSettings } from "@getpaseo/plugin";
import { execCommand, type PluginHooks, type PluginSettings } from "@getpaseo/plugin/server";
import { z } from "zod";

// Strict, so a misspelled key is reported instead of silently removing every limit.
export const rulesSettings = defineSettings({
  id: "rules",
  scope: "host",
  version: 1,
  schema: z.strictObject({
    /** Provider ID to the repositories it may be started in, for example "github.com/acme/api". */
    allowedRepos: z.record(z.string(), z.array(z.string())).default({}),
  }),
});

const PARENT_AGENT_LABEL = "paseo.parent-agent-id";
const GIT_TIMEOUT_MS = 5_000;

type OpenRequest = Pick<
  PluginHooks["agent.open.before"]["request"],
  "provider" | "cwd" | "reason" | "labels"
>;
type Rules = Pick<PluginSettings<typeof rulesSettings.schema>, "read">;

/** Throws, which makes Paseo refuse the launch, when another agent starts a limited provider outside its repositories. */
export async function assertLaunchAllowed(request: OpenRequest, rules: Rules): Promise<void> {
  if (request.reason !== "create" || !request.labels[PARENT_AGENT_LABEL]) return;

  const current = await rules.read();
  if (current.status !== "ready") {
    throw new Error(
      `Repo Guard cannot read its rules, so agents cannot start other agents on this host. ` +
        `Ask the user to fix the Repo Guard rules file. ${current.error}`,
    );
  }
  const allowedRepos = current.values.allowedRepos[request.provider];
  if (allowedRepos === undefined) return;

  const repo = await readRepo(request.cwd).catch((error: unknown) => {
    throw refusal(request, `the Git remote "origin" of ${request.cwd} could not be read (${gitReason(error)})`);
  });
  if (!allowedRepos.some((allowed) => normalizeRepo(allowed) === repo)) {
    throw refusal(request, `${repo} is not on its list of allowed repositories`);
  }
}

function refusal(request: OpenRequest, reason: string): Error {
  return new Error(
    `Repo Guard refused this launch: agents cannot start provider "${request.provider}" here because ${reason}. ` +
      `Do not retry. Use a worker from a different (cloud) provider for this repository.`,
  );
}

async function readRepo(directory: string): Promise<string> {
  const { stdout } = await execCommand("git", ["-C", directory, "remote", "get-url", "origin"], {
    timeout: GIT_TIMEOUT_MS,
  });
  return normalizeRepo(stdout);
}

function gitReason(error: unknown): string {
  const { stderr, message } = error as { stderr?: string; message: string };
  return stderr?.trim() || message;
}

/** Reduces the SSH, HTTPS, and short forms of a remote to `host/owner/repo`, without credentials. */
export function normalizeRepo(remote: string): string {
  let value = remote.trim().toLowerCase();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//u.test(value);
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//u, "").replace(/^[^@/]+@/u, "");
  value = hasScheme ? value.replace(/^([^/:]+):\d+\//u, "$1/") : value.replace(/^([^/:]+):/u, "$1/");
  return value.replace(/\/+$/u, "").replace(/\.git$/u, "");
}
