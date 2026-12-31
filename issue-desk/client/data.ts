import { usePaseo, useProjects, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  clearApiKeyRpc,
  connectionStatusRpc,
  getIssueDetailRpc,
  listCatalogRpc,
  saveApiKeyRpc,
  teamFacetsRpc,
  updateIssueRpc,
} from "../shared/rpc.js";
import { issueDeskSettings, type IssueDeskSettings } from "../shared/settings.js";
import type { IssueDetail } from "../shared/types.js";
import { errorMessage } from "./helpers.js";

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

/** Changes the status or the assignee of an issue in Linear. */
export function useUpdateIssue() {
  const updateIssue = useRpc(updateIssueRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (change: { issueId: string; stateId?: string; assigneeId?: string | null }) => updateIssue(change),
    onSuccess: async (updated, variables) => {
      // A load that started before the change would put the old values back.
      await queryClient.cancelQueries({ queryKey: issueDetailKey(variables.issueId) });
      // Patch only the field this change sent, so a status change and an assignee change in flight do not overwrite each other.
      queryClient.setQueryData<IssueDetail>(issueDetailKey(variables.issueId), (issue) =>
        issue
          ? {
              ...issue,
              ...(variables.stateId !== undefined ? { state: updated.state } : {}),
              ...(variables.assigneeId !== undefined ? { assignee: updated.assignee } : {}),
            }
          : issue,
      );
      void queryClient.invalidateQueries({ queryKey: ISSUES_KEY });
      // Every open detail, because a parent issue lists this one with its status and assignee.
      void queryClient.invalidateQueries({ queryKey: DETAIL_KEY });
    },
    onError: (error) => toast.error(`Could not update the issue: ${errorMessage(error)}`),
  });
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
