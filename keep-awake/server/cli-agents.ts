import { execCommand } from "@getpaseo/plugin/server";
import { nonHeartbeatCountFromSummary, type BackgroundWorkSummaryLike } from "./background-work.js";

const TIMEOUT_MS = 10_000;
const MAX_BUFFER = 16 * 1024 * 1024;

export interface AgentListEntry {
  id: string;
  status?: string;
  archivedAt?: string | null;
  backgroundWork?: BackgroundWorkSummaryLike;
}

export interface AgentSnapshot {
  runningIds: string[];
  // Non-heartbeat background-work count per non-archived agent id.
  backgroundWork: Map<string, number>;
}

export function resolveCliCommand(env: NodeJS.ProcessEnv): { command: string; args: string[] } {
  const args = ["agent", "ls", "-g", "--json"];
  if (env.PASEO_HOME !== undefined && env.PASEO_HOME !== "") {
    args.push("--home", env.PASEO_HOME);
  }
  return { command: env.PASEO_CLI !== undefined && env.PASEO_CLI !== "" ? env.PASEO_CLI : "paseo", args };
}

export function parseAgentEntries(stdout: string): AgentListEntry[] | null {
  let payload: unknown;
  try {
    payload = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!Array.isArray(payload)) {
    return null;
  }
  const entries: AgentListEntry[] = [];
  for (const entry of payload) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const { id, status, archivedAt, backgroundWork } = entry as {
      id?: unknown;
      status?: unknown;
      archivedAt?: unknown;
      backgroundWork?: unknown;
    };
    if (typeof id !== "string" || id === "") {
      continue;
    }
    entries.push({
      id,
      status: typeof status === "string" ? status : undefined,
      archivedAt: typeof archivedAt === "string" ? archivedAt : null,
      backgroundWork: isBackgroundWorkSummary(backgroundWork) ? backgroundWork : undefined,
    });
  }
  return entries;
}

function isBackgroundWorkSummary(value: unknown): value is BackgroundWorkSummaryLike {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const summary = value as BackgroundWorkSummaryLike;
  return (
    typeof summary.count === "number" &&
    (summary.runningCount === undefined || typeof summary.runningCount === "number") &&
    (summary.heartbeatCount === undefined || typeof summary.heartbeatCount === "number")
  );
}

export function parseRunningAgentIds(stdout: string): string[] | null {
  const entries = parseAgentEntries(stdout);
  if (entries === null) {
    return null;
  }
  return entries.filter((entry) => entry.status === "running").map((entry) => entry.id);
}

export function snapshotFromEntries(entries: readonly AgentListEntry[]): AgentSnapshot {
  const runningIds: string[] = [];
  const backgroundWork = new Map<string, number>();
  for (const entry of entries) {
    if (entry.archivedAt !== null && entry.archivedAt !== undefined) {
      continue;
    }
    if (entry.status === "running") {
      runningIds.push(entry.id);
    }
    if (entry.status !== "closed") {
      backgroundWork.set(entry.id, nonHeartbeatCountFromSummary(entry.backgroundWork));
    }
  }
  return { runningIds, backgroundWork };
}

export function parseAgentSnapshot(stdout: string): AgentSnapshot | null {
  const entries = parseAgentEntries(stdout);
  return entries === null ? null : snapshotFromEntries(entries);
}

// `execCommand` from the SDK handles Windows `.cmd` shims (npm's `paseo.cmd`), which Node's
// `execFile` cannot spawn directly, so no hand-rolled `cmd.exe` quoting is needed here.
export async function listAgentSnapshotViaCli(
  env: NodeJS.ProcessEnv = process.env,
): Promise<AgentSnapshot | null> {
  const { command, args } = resolveCliCommand(env);
  try {
    const { stdout } = await execCommand(command, args, {
      env,
      timeout: TIMEOUT_MS,
      maxBuffer: MAX_BUFFER,
    });
    return parseAgentSnapshot(stdout);
  } catch (error) {
    console.error("[keep-awake] cli agent listing failed:", error);
    return null;
  }
}

export async function listRunningAgentIdsViaCli(
  env: NodeJS.ProcessEnv = process.env,
): Promise<string[] | null> {
  const snapshot = await listAgentSnapshotViaCli(env);
  return snapshot === null ? null : snapshot.runningIds;
}
