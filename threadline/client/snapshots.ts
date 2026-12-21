import type {
  PluginAgentSnapshot,
  PluginProjectSnapshot,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import {
  useAgents,
  useHosts,
  useProjects,
  useWorkspaces,
  type AgentRef,
  type Group,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { useMemo } from "react";
import {
  projectFields,
  threadFields,
  workspaceFields,
  type ProjectSnapshotFields,
  type ThreadSnapshotFields,
  type WorkspaceSnapshotFields,
} from "./model/paseo.js";
import type { DiffStat, Host, Project, Thread, Workspace } from "./model/types.js";

const EMPTY_DIFF_STATS: Record<string, DiffStat> = {};

const isVisibleAgent = (agent: PluginAgentSnapshot): boolean => !agent.background;
const groupAgent = (agent: PluginAgentSnapshot) => ({
  key: agent.ref.key,
  title: JSON.stringify(threadFields(agent)),
});

const isVisibleWorkspace = (workspace: PluginWorkspaceSnapshot): boolean => !workspace.background;
const groupWorkspace = (workspace: PluginWorkspaceSnapshot) => ({
  key: workspace.ref.key,
  title: JSON.stringify(workspaceFields(workspace)),
});

const matchNoneWorkspace = (): boolean => false;
const isVisibleWorkspaceWithDiff = (workspace: PluginWorkspaceSnapshot): boolean =>
  !workspace.background &&
  workspace.diffStat !== null &&
  (workspace.diffStat.additions > 0 || workspace.diffStat.deletions > 0);
const groupWorkspaceDiff = (workspace: PluginWorkspaceSnapshot) => ({
  key: workspace.ref.key,
  title: `${workspace.diffStat?.additions ?? 0}:${workspace.diffStat?.deletions ?? 0}`,
});

const groupProject = (project: PluginProjectSnapshot) => ({
  key: project.ref.key,
  title: JSON.stringify(projectFields(project)),
});

function toThread(group: Group<AgentRef>): Thread {
  const fields = JSON.parse(group.title ?? "{}") as ThreadSnapshotFields;
  return {
    ...fields,
    ref: group.items[0],
    lastActivityAt: fields.lastActivityAt ?? 0,
  };
}

function toWorkspace(group: Group<WorkspaceRef>): Workspace {
  const fields = JSON.parse(group.title ?? "{}") as WorkspaceSnapshotFields;
  return {
    ...fields,
    ref: group.items[0],
  };
}

function toProject(group: Group<ProjectRef>): Project {
  const fields = JSON.parse(group.title ?? "{}") as ProjectSnapshotFields;
  return {
    ...fields,
    ref: group.items[0],
  };
}

export function useSidebarSnapshots(): {
  threads: Thread[];
  workspaces: Workspace[];
  projects: Project[];
  hosts: Host[];
} {
  const agentGroups = useAgents({ where: isVisibleAgent, groupBy: groupAgent });
  const workspaceGroups = useWorkspaces({ where: isVisibleWorkspace, groupBy: groupWorkspace });
  const projectGroups = useProjects({ groupBy: groupProject });
  const rawHosts = useHosts();

  const threads = useMemo(() => agentGroups.map(toThread), [agentGroups]);
  const workspaces = useMemo(() => workspaceGroups.map(toWorkspace), [workspaceGroups]);
  const projects = useMemo(() => projectGroups.map(toProject), [projectGroups]);
  const hosts = useMemo<Host[]>(
    () =>
      rawHosts.map((host) => ({
        id: host.serverId,
        label: host.label,
        online: host.status === "online",
      })),
    [rawHosts],
  );

  return { threads, workspaces, projects, hosts };
}

export function useWorkspaceDiffStats(enabled: boolean): Record<string, DiffStat> {
  const diffGroups = useWorkspaces({
    where: enabled ? isVisibleWorkspaceWithDiff : matchNoneWorkspace,
    groupBy: groupWorkspaceDiff,
  });

  return useMemo(() => {
    if (!enabled || diffGroups.length === 0) return EMPTY_DIFF_STATS;
    const stats: Record<string, DiffStat> = {};
    for (const group of diffGroups) {
      const [rawAdd, rawDel] = (group.title ?? "").split(":");
      const additions = Number.parseInt(rawAdd ?? "", 10);
      const deletions = Number.parseInt(rawDel ?? "", 10);
      if (
        Number.isFinite(additions) &&
        Number.isFinite(deletions) &&
        (additions > 0 || deletions > 0)
      ) {
        stats[group.key] = { additions, deletions };
      }
    }
    return Object.keys(stats).length > 0 ? stats : EMPTY_DIFF_STATS;
  }, [enabled, diffGroups]);
}
