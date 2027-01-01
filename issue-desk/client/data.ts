import { usePaseo, useProjects, useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { type InfiniteData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PROVIDER_META } from "../shared/providers.js";
import {
  clearApiKeyRpc,
  connectionStatusRpc,
  containerFacetsRpc,
  enableGhCliRpc,
  getIssueDetailRpc,
  listCatalogRpc,
  saveApiKeyRpc,
  searchMembersRpc,
  updateIssueRpc,
} from "../shared/rpc.js";
import { issueDeskSettings, type IssueDeskSettings } from "../shared/settings.js";
import type { HostProject, IssueDetail, IssueSummary, ProviderId } from "../shared/types.js";
import { errorMessage } from "./helpers.js";

/** Every query of this plugin starts with this key, so a new API key can refresh them all. */
export const ROOT_KEY = "issue-desk";

export function issuesKey(provider: ProviderId) {
  return [ROOT_KEY, provider, "issues"] as const;
}

export function detailRootKey(provider: ProviderId) {
  return [ROOT_KEY, provider, "detail"] as const;
}

export function issueDetailKey(provider: ProviderId, id: string) {
  return [...detailRootKey(provider), id] as const;
}

export function catalogKey(provider: ProviderId) {
  return [ROOT_KEY, provider, "catalog"] as const;
}

export function containerFacetsKey(provider: ProviderId, containerId: string | null) {
  return [ROOT_KEY, provider, "container-facets", containerId] as const;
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
    mutationFn: (input: { provider: ProviderId; apiKey: string }) =>
      saveKey({ provider: input.provider, apiKey: input.apiKey.trim() }),
    // The variables hold the key, so do not keep them in the mutation cache.
    gcTime: 0,
    onSuccess: async (_data, variables) => {
      await queryClient.resetQueries({ queryKey: [ROOT_KEY, variables.provider] });
      await queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "connection"] });
    },
  });
}

export function useEnableGhCli() {
  const enable = useRpc(enableGhCliRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => enable({}),
    onSuccess: async () => {
      await queryClient.resetQueries({ queryKey: [ROOT_KEY, "github"] });
      await queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "connection"] });
    },
  });
}

export function useClearApiKey() {
  const clearKey = useRpc(clearApiKeyRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (provider: ProviderId) => clearKey({ provider }),
    onSuccess: async (_data, provider) => {
      await queryClient.resetQueries({ queryKey: [ROOT_KEY, provider] });
      await queryClient.invalidateQueries({ queryKey: [ROOT_KEY, "connection"] });
    },
  });
}

export function useCatalog(provider: ProviderId) {
  const listCatalog = useRpc(listCatalogRpc);
  return useQuery({
    queryKey: catalogKey(provider),
    queryFn: () => listCatalog({ provider }),
    staleTime: 5 * 60_000,
  });
}

export function useContainerFacets(provider: ProviderId, containerId: string | null) {
  const getFacets = useRpc(containerFacetsRpc);
  return useQuery({
    queryKey: containerFacetsKey(provider, containerId),
    queryFn: () => getFacets({ provider, containerId: containerId ?? "" }),
    enabled: Boolean(containerId),
    staleTime: 5 * 60_000,
  });
}

export function useSearchMembers(
  provider: ProviderId,
  containerId: string | null,
  query: string,
  enabled: boolean,
) {
  const search = useRpc(searchMembersRpc);
  const trimmed = query.trim();
  return useQuery({
    queryKey: [ROOT_KEY, provider, "member-search", containerId, trimmed],
    queryFn: () => search({ provider, containerId: containerId ?? "", query: trimmed }).then((res) => res.members),
    enabled: enabled && Boolean(containerId) && trimmed.length > 0,
    staleTime: 60_000,
  });
}

export function useIssueDetail(provider: ProviderId, id: string) {
  const getDetail = useRpc(getIssueDetailRpc);
  return useQuery({
    queryKey: issueDetailKey(provider, id),
    queryFn: () => getDetail({ provider, id }),
    staleTime: 30_000,
  });
}

interface IssuesPageData {
  issues: IssueSummary[];
  hasNextPage: boolean;
  endCursor: string | null;
  warning?: string | null;
}

/** Changes the status or assignees of an issue, patching cached detail and list pages immediately. */
export function useUpdateIssue(provider: ProviderId) {
  const updateIssue = useRpc(updateIssueRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (change: {
      issueId: string;
      stateId?: string;
      addAssigneeIds?: string[];
      removeAssigneeIds?: string[];
    }) => updateIssue({ provider, ...change }),
    onSuccess: async (updated, variables) => {
      if (updated.warning) {
        toast.show(updated.warning, { variant: "warning", durationMs: 5_000 });
      }
      const changedState = variables.stateId !== undefined;
      const changedAssignees =
        (variables.addAssigneeIds?.length ?? 0) > 0 || (variables.removeAssigneeIds?.length ?? 0) > 0;

      // A load that started before the change would put the old values back.
      await queryClient.cancelQueries({ queryKey: issueDetailKey(provider, variables.issueId) });
      // Patch only the field this change sent, so a status change and an assignee change in flight do not overwrite each other.
      queryClient.setQueryData<IssueDetail>(issueDetailKey(provider, variables.issueId), (issue) =>
        issue
          ? {
              ...issue,
              ...(changedState ? { state: updated.state } : {}),
              ...(changedAssignees ? { assignees: updated.assignees } : {}),
            }
          : issue,
      );

      // Patch cached list pages immediately so GitHub's search index lag does not flash the old state.
      queryClient.setQueriesData<InfiniteData<IssuesPageData>>({ queryKey: issuesKey(provider) }, (data) => {
        if (!data) return data;
        return {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            issues: page.issues.map((issue) =>
              issue.id === variables.issueId
                ? {
                    ...issue,
                    ...(changedState ? { state: updated.state } : {}),
                    ...(changedAssignees ? { assignees: updated.assignees } : {}),
                  }
                : issue,
            ),
          })),
        };
      });

      const refreshLists = () => void queryClient.invalidateQueries({ queryKey: issuesKey(provider) });
      const refreshDelayMs = PROVIDER_META[provider].listRefreshDelayMs;
      if (refreshDelayMs > 0) {
        setTimeout(refreshLists, refreshDelayMs);
      } else {
        refreshLists();
      }
      // Every open detail, because a parent issue lists this one with its status and assignee.
      void queryClient.invalidateQueries({ queryKey: detailRootKey(provider) });
    },
    onError: (error) => toast.error(`Could not update the issue: ${errorMessage(error)}`),
  });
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

export function useDebounced(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
