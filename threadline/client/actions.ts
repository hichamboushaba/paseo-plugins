import {
  getPaseoClient,
  openExternalUrl,
  type PluginPaseoApi,
  type PluginSidebarViewProps,
  type ProjectRef,
} from "@getpaseo/plugin/client";
import {
  removeFoldedThreads,
  removeFromOrder,
  unpinThread,
  type LayoutEdit,
} from "./model/layout.js";
import { pickProjectCommandWorkspaceId } from "./model/project-ops.js";
import type { Host, Project, Thread, Workspace } from "./model/types.js";

export type ActionResult =
  | { ok: true; skipped?: true }
  | { ok: false; error: string };

/** `warnings` is set when Paseo blocked the archive. Nothing changed; `force` archives anyway. */
export type ArchiveWorkspaceResult =
  | ActionResult
  | { ok: false; error: string; warnings: string[] };

function offlineHostError(hostId: string, hosts: readonly Host[]): string | null {
  const host = hosts.find((entry) => entry.id === hostId);
  if (host && host.online) return null;
  return `${host ? host.label : hostId} is offline`;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function pickRenameWorkspaceId(
  thread: Thread,
  workspaces: readonly Workspace[],
  activeWorkspaceKey: string | null,
): string | null {
  const preferred = workspaces.find(
    (workspace) =>
      !workspace.background &&
      workspace.hostId === thread.hostId &&
      workspace.key !== activeWorkspaceKey,
  );
  if (preferred) return preferred.id;
  const own = workspaces.find((workspace) => workspace.key === thread.workspaceKey);
  return own ? own.id : null;
}

export async function renameThread(input: {
  thread: Thread;
  title: string;
  workspaces: readonly Workspace[];
  activeWorkspaceKey: string | null;
  hosts: readonly Host[];
}): Promise<ActionResult> {
  const trimmed = input.title.trim();
  const current = input.thread.title?.trim() ?? "";
  if (trimmed.length === 0 || trimmed === current) {
    return { ok: true, skipped: true };
  }
  const offline = offlineHostError(input.thread.hostId, input.hosts);
  if (offline) return { ok: false, error: offline };
  const workspaceId = pickRenameWorkspaceId(
    input.thread,
    input.workspaces,
    input.activeWorkspaceKey,
  );
  if (!workspaceId) {
    return { ok: false, error: "Workspace is no longer available" };
  }
  try {
    await getPaseoClient(input.thread.hostId).terminals.create({
      workspaceId,
      name: "Rename thread",
      command: "paseo",
      args: ["agent", "update", input.thread.id, `--name=${trimmed}`],
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function renameWorkspace(input: {
  paseo: PluginPaseoApi;
  workspace: Workspace;
  title: string;
  hosts: readonly Host[];
}): Promise<ActionResult> {
  const trimmed = input.title.trim();
  const current = (input.workspace.title ?? input.workspace.name).trim();
  if (trimmed.length === 0 || trimmed === current) {
    return { ok: true, skipped: true };
  }
  const offline = offlineHostError(input.workspace.hostId, input.hosts);
  if (offline) return { ok: false, error: offline };
  try {
    await input.paseo.workspaces.ref(input.workspace.ref).setTitle(trimmed);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

async function runHostAction(
  hostId: string,
  hosts: readonly Host[],
  run: () => Promise<void>,
): Promise<ActionResult> {
  const offline = offlineHostError(hostId, hosts);
  if (offline) return { ok: false, error: offline };
  try {
    await run();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export function markWorkspaceUnread(input: {
  paseo: PluginPaseoApi;
  workspace: Workspace;
  hosts: readonly Host[];
}): Promise<ActionResult> {
  return runHostAction(input.workspace.hostId, input.hosts, () =>
    input.paseo.workspaces.ref(input.workspace.ref).markUnread(),
  );
}

export function clearThreadAttention(input: {
  paseo: PluginPaseoApi;
  thread: Thread;
  hosts: readonly Host[];
}): Promise<ActionResult> {
  return runHostAction(input.thread.hostId, input.hosts, () =>
    input.paseo.agents.ref(input.thread.ref).clearAttention(),
  );
}

export function clearWorkspaceAttention(input: {
  paseo: PluginPaseoApi;
  workspace: Workspace;
  hosts: readonly Host[];
}): Promise<ActionResult> {
  return runHostAction(input.workspace.hostId, input.hosts, () =>
    input.paseo.workspaces.ref(input.workspace.ref).clearAttention(),
  );
}

export async function archiveThread(input: {
  paseo: PluginPaseoApi;
  thread: Thread;
  foldedKeysToRemove?: readonly string[];
  hosts: readonly Host[];
  editLayout: (edit: LayoutEdit) => void;
}): Promise<ActionResult> {
  const offline = offlineHostError(input.thread.hostId, input.hosts);
  if (offline) return { ok: false, error: offline };
  try {
    await input.paseo.agents.ref(input.thread.ref).archive();
    const foldedKeys = input.foldedKeysToRemove ?? [input.thread.key];
    const orderThreadKeys =
      foldedKeys.includes(input.thread.key) ? foldedKeys : [input.thread.key, ...foldedKeys];
    input.editLayout((layout) =>
      removeFromOrder(
        removeFoldedThreads(unpinThread(layout, input.thread.key), foldedKeys),
        [],
        orderThreadKeys,
      ),
    );
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export async function archiveWorkspace(input: {
  paseo: PluginPaseoApi;
  workspace: Workspace;
  pinnedKeysToRemove: readonly string[];
  foldedKeysToRemove?: readonly string[];
  threadKeysToRemove?: readonly string[];
  force?: boolean;
  hosts: readonly Host[];
  editLayout: (edit: LayoutEdit) => void;
}): Promise<ArchiveWorkspaceResult> {
  const offline = offlineHostError(input.workspace.hostId, input.hosts);
  if (offline) return { ok: false, error: offline };
  try {
    const result = await input.paseo.workspaces
      .ref(input.workspace.ref)
      .archive({ force: input.force });
    if (result && typeof result.error === "string" && result.error.length > 0) {
      if (result.warnings && result.warnings.length > 0) {
        const warnings = result.warnings.map((warning) =>
          warning.plugin ? `${warning.plugin.name}: ${warning.message}` : warning.message,
        );
        return { ok: false, error: result.error, warnings };
      }
      return { ok: false, error: result.error };
    }
    const foldedKeys = input.foldedKeysToRemove ?? [];
    const threadKeys = input.threadKeysToRemove ?? [];
    const toRemove = input.pinnedKeysToRemove;
    input.editLayout((layout) => {
      let next = layout;
      for (const key of toRemove) {
        next = unpinThread(next, key);
      }
      next = removeFoldedThreads(next, foldedKeys);
      return removeFromOrder(next, [input.workspace.key], threadKeys);
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export type RenameProjectResult =
  | { ok: true; skipped?: true; skippedOfflineHosts?: string[] }
  | { ok: false; error: string };

export async function renameProject(input: {
  placements: readonly Project[];
  title: string;
  workspaces: readonly Workspace[];
  activeWorkspaceKey: string | null;
  hosts: readonly Host[];
}): Promise<RenameProjectResult> {
  const trimmed = input.title.trim();
  if (trimmed.length === 0) {
    return { ok: true, skipped: true };
  }
  const skippedOfflineHosts: string[] = [];
  const errors: string[] = [];
  let renamedCount = 0;

  for (const placement of input.placements) {
    if (placement.name.trim() === trimmed) {
      continue;
    }
    const host = input.hosts.find((entry) => entry.id === placement.hostId);
    if (!host || !host.online) {
      skippedOfflineHosts.push(host ? host.label : placement.hostId);
      continue;
    }
    const workspaceId = pickProjectCommandWorkspaceId(
      placement.hostId,
      null,
      input.workspaces,
      input.activeWorkspaceKey,
    );
    if (!workspaceId) {
      errors.push(`No available workspace on ${host.label}`);
      continue;
    }
    try {
      await getPaseoClient(placement.hostId).terminals.create({
        workspaceId,
        name: "Rename project",
        command: "paseo",
        args: ["project", "rename", "--", placement.id, trimmed],
      });
      renamedCount += 1;
    } catch (error) {
      errors.push(`${host.label}: ${errorMessage(error)}`);
    }
  }

  if (renamedCount === 0) {
    if (errors.length > 0) return { ok: false, error: errors.join("; ") };
    if (skippedOfflineHosts.length > 0) {
      return { ok: false, error: `${skippedOfflineHosts.join(", ")} is offline` };
    }
    return { ok: true, skipped: true };
  }
  if (errors.length > 0) {
    return { ok: false, error: errors.join("; ") };
  }
  return { ok: true, skippedOfflineHosts };
}

export interface RemoveProjectResult {
  startedKeys: string[];
  skippedOfflineHosts: string[];
  blockedLastProjectHosts: string[];
  errors: string[];
}

export async function removeProject(input: {
  placements: readonly Project[];
  workspaces: readonly Workspace[];
  activeWorkspaceKey: string | null;
  hosts: readonly Host[];
}): Promise<RemoveProjectResult> {
  const startedKeys: string[] = [];
  const skippedOfflineHosts: string[] = [];
  const blockedLastProjectHosts: string[] = [];
  const errors: string[] = [];

  for (const placement of input.placements) {
    const host = input.hosts.find((entry) => entry.id === placement.hostId);
    const label = host ? host.label : placement.hostId;
    if (!host || !host.online) {
      skippedOfflineHosts.push(label);
      continue;
    }
    const workspaceId = pickProjectCommandWorkspaceId(
      placement.hostId,
      placement.key,
      input.workspaces,
      input.activeWorkspaceKey,
    );
    if (!workspaceId) {
      blockedLastProjectHosts.push(label);
      continue;
    }
    try {
      await getPaseoClient(placement.hostId).terminals.create({
        workspaceId,
        name: "Remove project",
        command: "paseo",
        args: ["project", "delete", "--", placement.id],
      });
      startedKeys.push(placement.key);
    } catch (error) {
      errors.push(`${label}: ${errorMessage(error)}`);
    }
  }

  return { startedKeys, skippedOfflineHosts, blockedLastProjectHosts, errors };
}

export async function startNewThreadInWorkspace(input: {
  paseo: PluginPaseoApi;
  navigation: PluginSidebarViewProps["navigation"];
  workspace: Workspace;
  sourceThread: Thread | null;
  hosts: readonly Host[];
  dismiss: () => void;
}): Promise<ActionResult> {
  const offline = offlineHostError(input.workspace.hostId, input.hosts);
  if (offline) return { ok: false, error: offline };
  const source = input.sourceThread;
  if (!source?.model) {
    input.navigation.openWorkspace(input.workspace.ref);
    input.dismiss();
    return { ok: true };
  }
  try {
    const created = await input.paseo.workspaces.ref(input.workspace.ref).agents.create({
      config: {
        provider: `${source.provider}/${source.model}`,
        modeId: source.currentModeId ?? undefined,
        thinkingOptionId: source.thinkingOptionId ?? undefined,
      },
    });
    await openExternalUrl(`paseo://h/${input.workspace.hostId}/agent/${created.id}`);
    input.dismiss();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

export function startNewThreadForProject(input: {
  navigation: PluginSidebarViewProps["navigation"];
  projectRef: ProjectRef;
  hosts: readonly Host[];
  dismiss: () => void;
}): ActionResult {
  const offline = offlineHostError(input.projectRef.hostId, input.hosts);
  if (offline) return { ok: false, error: offline };
  input.navigation.openProject(input.projectRef);
  input.dismiss();
  return { ok: true };
}
