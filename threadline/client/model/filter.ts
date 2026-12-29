import type { ProjectRef } from "@getpaseo/plugin/client";
import type { Layout } from "../../shared/layout.js";
import { getHiddenProjects, mergeProjectEntries, resolveIconRef } from "./rows.js";
import { compareKeys } from "./threads.js";
import type { FilterMatches, Host, Project, Workspace } from "./types.js";

/** Workspaces outside any project carry an empty project key. */
const NO_PROJECT_KEY = "";

export interface SidebarFilter {
  hosts: readonly string[];
  /** Project keys on each host, so a pick survives projects merging across hosts. */
  projects: readonly string[];
}

export const EMPTY_FILTER: SidebarFilter = { hosts: [], projects: [] };

export interface HostFilterOption {
  key: string;
  label: string;
  values: readonly string[];
  selected: boolean;
  online: boolean;
}

export interface ProjectFilterOption {
  key: string;
  label: string;
  values: readonly string[];
  selected: boolean;
  /** Null for No project. */
  iconRef: ProjectRef | null;
}

export interface FilterOptions {
  hosts: HostFilterOption[];
  projects: ProjectFilterOption[];
}

export function getFilterOptions(
  input: {
    projects: readonly Project[];
    workspaces: readonly Workspace[];
    hosts: readonly Host[];
    projectKeys: Readonly<Record<string, string>>;
    layout: Pick<Layout, "hiddenProjects">;
  },
  filter: SidebarFilter,
): FilterOptions {
  const { projects, workspaces, hosts, projectKeys, layout } = input;
  const pickedHosts = new Set(filter.hosts);
  const pickedProjects = new Set(filter.projects);

  const hostOptions =
    hosts.length < 2
      ? []
      : hosts.map((host) => ({
          key: host.id,
          label: host.label,
          values: [host.id],
          selected: pickedHosts.has(host.id),
          online: host.online,
        }));

  const hidden = new Set(
    getHiddenProjects(projects, hosts, projectKeys, layout).map((entry) => entry.key),
  );
  const projectOptions: ProjectFilterOption[] = mergeProjectEntries(projects, hosts, projectKeys)
    .allEntries.filter((entry) => !hidden.has(entry.key))
    .sort((a, b) => a.name.localeCompare(b.name) || compareKeys(a.key, b.key))
    .map((entry) => ({
      key: entry.key,
      label: entry.name,
      values: entry.placements.map((placement) => placement.key),
      selected: entry.placements.some((placement) => pickedProjects.has(placement.key)),
      iconRef: resolveIconRef(entry.placements[0], entry.placements),
    }));
  if (workspaces.some((ws) => !ws.background && ws.projectKey === NO_PROJECT_KEY)) {
    projectOptions.push({
      key: "no_project",
      label: "No project",
      values: [NO_PROJECT_KEY],
      selected: pickedProjects.has(NO_PROJECT_KEY),
      iconRef: null,
    });
  }

  return { hosts: hostOptions, projects: projectOptions };
}

export function toggleFilterOption(
  filter: SidebarFilter,
  dimension: keyof SidebarFilter,
  option: { values: readonly string[]; selected: boolean },
): SidebarFilter {
  const rest = filter[dimension].filter((value) => !option.values.includes(value));
  return { ...filter, [dimension]: option.selected ? rest : [...rest, ...option.values] };
}

/** Null when nothing is picked, or when nothing picked exists any more. */
export function resolveFilter(
  options: FilterOptions,
  projects: readonly Project[],
  workspaces: readonly Workspace[],
): FilterMatches | null {
  const hostIds = new Set(options.hosts.flatMap((o) => (o.selected ? o.values : [])));
  const projectKeys = new Set(options.projects.flatMap((o) => (o.selected ? o.values : [])));
  if (hostIds.size === 0 && projectKeys.size === 0) return null;
  const matches = (hostId: string, projectKey: string): boolean =>
    (hostIds.size === 0 || hostIds.has(hostId)) &&
    (projectKeys.size === 0 || projectKeys.has(projectKey));
  return {
    projectKeys: new Set(projects.filter((p) => matches(p.hostId, p.key)).map((p) => p.key)),
    workspaceKeys: new Set(
      workspaces.filter((ws) => matches(ws.hostId, ws.projectKey)).map((ws) => ws.key),
    ),
  };
}

export function filterLabel(options: FilterOptions): string {
  const describe = (
    list: readonly { label: string; selected: boolean }[],
    plural: string,
  ): string[] => {
    const selected = list.filter((option) => option.selected);
    if (selected.length === 0) return [];
    return [selected.length === 1 ? selected[0].label : `${selected.length} ${plural}`];
  };
  return [...describe(options.hosts, "hosts"), ...describe(options.projects, "projects")].join(
    " · ",
  );
}
