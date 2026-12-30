import { usePaseo, useProjects, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearApiKeyRpc,
  connectionStatusRpc,
  getIssueDetailRpc,
  listCatalogRpc,
  saveApiKeyRpc,
  teamFacetsRpc,
} from "../shared/rpc.js";
import { issueDeskSettings, type IssueDeskSettings } from "../shared/settings.js";

/** Every query of this plugin starts with this key, so a new API key can refresh them all. */
export const ROOT_KEY = "issue-desk";
export const ISSUES_KEY = [ROOT_KEY, "issues"] as const;
const DETAIL_KEY = [ROOT_KEY, "detail"] as const;

export function issueDetailKey(id: string) {
  return [...DETAIL_KEY, id] as const;
}

const DEFAULT_SETTINGS: IssueDeskSettings = issueDeskSettings.schema.parse({});

export interface IssueDeskSettingsHandle {
  loading: boolean;
  /** Set when the saved settings could not be read. `values` are the defaults then. */
  error: string | null;
  saving: boolean;
  saveError: string | null;
  canSave: boolean;
  values: IssueDeskSettings;
  update(change: (current: IssueDeskSettings) => IssueDeskSettings): Promise<boolean>;
}

export function useIssueDeskSettings(): IssueDeskSettingsHandle {
  const state = useSettings(issueDeskSettings);
  return {
    loading: state.status === "loading",
    error: state.status === "error" || state.status === "invalid" ? state.error : null,
    saving: state.saving,
    saveError: state.saveError,
    canSave: state.status === "ready" && !state.saving,
    values: state.status === "ready" ? state.values : DEFAULT_SETTINGS,
    async update(change) {
      if (state.status !== "ready") return false;
      return state.save(change(state.values), state.revision);
    },
  };
}

export function useConnectionStatus() {
  const getStatus = useRpc(connectionStatusRpc);
  return useQuery({ queryKey: [ROOT_KEY, "connection"], queryFn: () => getStatus({}), staleTime: 60_000 });
}

export function useSaveApiKey() {
  const saveKey = useRpc(saveApiKeyRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (apiKey: string) => saveKey({ apiKey: apiKey.trim() }),
    // The variables hold the key, so do not keep them in the mutation cache.
    gcTime: 0,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ROOT_KEY] }),
  });
}

export function useClearApiKey() {
  const clearKey = useRpc(clearApiKeyRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => clearKey({}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [ROOT_KEY] }),
  });
}

export function useCatalog() {
  const listCatalog = useRpc(listCatalogRpc);
  return useQuery({ queryKey: [ROOT_KEY, "catalog"], queryFn: () => listCatalog({}), staleTime: 5 * 60_000 });
}

export function useTeamFacets(teamId: string | null) {
  const getFacets = useRpc(teamFacetsRpc);
  return useQuery({
    queryKey: [ROOT_KEY, "team-facets", teamId],
    queryFn: () => getFacets({ teamId: teamId ?? "" }),
    enabled: Boolean(teamId),
    staleTime: 5 * 60_000,
  });
}

export function useIssueDetail(id: string) {
  const getDetail = useRpc(getIssueDetailRpc);
  return useQuery({ queryKey: issueDetailKey(id), queryFn: () => getDetail({ id }), staleTime: 30_000 });
}

export interface HostProject {
  id: string;
  name: string;
  rootPath: string;
}

export function useHostProjects() {
  const paseo = usePaseo();
  return useQuery({
    queryKey: [ROOT_KEY, "projects"],
    queryFn: async (): Promise<HostProject[]> => {
      const { projects } = await paseo.projects.list();
      return projects.map((project) => ({
        id: project.projectId,
        name: project.projectDisplayName,
        rootPath: project.projectRootPath,
      }));
    },
  });
}

/** `ProjectIcon` takes Paseo's own project references, which only its live project list provides. */
export function useProjectRef(hostId: string, projectId: string) {
  return useProjects({ hosts: [hostId], where: (project) => project.ref.id === projectId })[0] ?? null;
}

export function useAgentProfiles() {
  const paseo = usePaseo();
  return useQuery({
    queryKey: [ROOT_KEY, "agent-profiles"],
    queryFn: async () => (await paseo.config.get()).config.agentProfiles ?? [],
  });
}
