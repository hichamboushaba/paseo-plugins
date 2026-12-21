import type { PluginRpcContract } from "@getpaseo/plugin";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { ZodType } from "zod";
import { getAgentProfileRpc, getAuthStatusRpc, getMcpStatusRpc, syncMcpRpc, getStateRpc, resolvePreviewRpc } from "../shared/rpc.js";
import type { PluginHost } from "./host.js";

/** Every query this plugin reads or writes starts with this key, so one invalidation refreshes them all. */
const ACCOUNT_PROFILES_QUERY_KEY = "account-profiles";

const STATE_KEY = [ACCOUNT_PROFILES_QUERY_KEY, "state"] as const;
const AUTH_KEY = [ACCOUNT_PROFILES_QUERY_KEY, "auth"] as const;
const MCP_KEY = [ACCOUNT_PROFILES_QUERY_KEY, "mcps"] as const;
const AGENT_KEY = [ACCOUNT_PROFILES_QUERY_KEY, "agent"] as const;
const PROJECTS_KEY = [ACCOUNT_PROFILES_QUERY_KEY, "projects"] as const;
const PREVIEW_KEY = [ACCOUNT_PROFILES_QUERY_KEY, "preview"] as const;

/** The plugin state: profiles, assignments, rules, settings, and host diagnostics. */
export function useAccountProfilesState() {
  const getState = useRpc(getStateRpc);
  return useQuery({
    queryKey: STATE_KEY,
    queryFn: async () => (await getState(null)).state,
  });
}

/**
 * Keeps the cached state current while the calling component is mounted. The host holds one daemon
 * subscription and pushes each full state to its listeners, including the pins written when an agent
 * opens, so every mounted surface refreshes without polling or opening its own subscription.
 */
export function useStateInvalidationSubscription(host: PluginHost): void {
  const queryClient = useQueryClient();
  useEffect(
    () =>
      host.subscribeState((state) => {
        queryClient.setQueryData(STATE_KEY, state);
        void queryClient.invalidateQueries({ queryKey: AGENT_KEY });
        void queryClient.invalidateQueries({ queryKey: PREVIEW_KEY });
      }),
    [host, queryClient],
  );
}

/** Live routing preview for a workspace, project, or empty default scope. */
export function useResolvePreview(
  input: { workspaceId?: string; projectId?: string } | null,
) {
  const resolvePreview = useRpc(resolvePreviewRpc);
  const workspaceId = input?.workspaceId ?? null;
  const projectId = input?.projectId ?? null;
  return useQuery({
    queryKey: [...PREVIEW_KEY, workspaceId, projectId],
    enabled: input !== null,
    staleTime: 15_000,
    queryFn: async () => {
      if (workspaceId !== null) return (await resolvePreview({ workspaceId })).resolved;
      if (projectId !== null) return (await resolvePreview({ projectId })).resolved;
      return (await resolvePreview({})).resolved;
    },
  });
}

/** Routing previews for several workspaces at once, keyed by workspace ID. */
export function useResolvePreviews(workspaceIds: readonly string[]) {
  const resolvePreview = useRpc(resolvePreviewRpc);
  return useQuery({
    queryKey: [...PREVIEW_KEY, "many", ...workspaceIds],
    enabled: workspaceIds.length > 0,
    staleTime: 15_000,
    queryFn: async () => {
      const entries = await Promise.all(
        workspaceIds.map(async (workspaceId) => {
          try {
            return [workspaceId, (await resolvePreview({ workspaceId })).resolved] as const;
          } catch {
            return null;
          }
        }),
      );
      return new Map(entries.filter((entry) => entry !== null));
    },
  });
}

/** Sign-in status for every profile and provider, with duplicate-account warnings. */
export function useAuthStatus() {
  const getAuth = useRpc(getAuthStatusRpc);
  return useQuery({
    queryKey: AUTH_KEY,
    queryFn: () => getAuth({}),
    staleTime: 60_000,
  });
}

/** Re-probes every sign-in and replaces the cached status. */
export function useRefreshAuthStatus() {
  const getAuth = useRpc(getAuthStatusRpc);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => getAuth({ refresh: true }),
    onSuccess: (data) => {
      queryClient.setQueryData(AUTH_KEY, data);
    },
  });
}

export function useMcpStatus() {
  const getMcp = useRpc(getMcpStatusRpc);
  return useQuery({ queryKey: MCP_KEY, queryFn: () => getMcp({}), staleTime: 30_000 });
}

export function useRefreshMcpStatus() {
  const getMcp = useRpc(getMcpStatusRpc);
  const syncMcp = useRpc(syncMcpRpc);
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (sync: boolean) => {
    if (sync) await syncMcp(null);
    return getMcp({ refresh: true });
  }, onSuccess: (data) => queryClient.setQueryData(MCP_KEY, data) });
}

/** Which profile an agent runs under, and why. */
export function useAgentProfile(agentId: string) {
  const getProfile = useRpc(getAgentProfileRpc);
  return useQuery({
    queryKey: [...AGENT_KEY, agentId],
    queryFn: () => getProfile({ agentId }),
  });
}

/** The host's projects, for project assignments and routing previews. */
export function useProjects() {
  const paseo = usePaseo();
  return useQuery({
    queryKey: PROJECTS_KEY,
    queryFn: () => paseo.projects.list(),
  });
}

/** Runs a plugin RPC mutation and invalidates all Account Profiles queries once it settles. */
export function useProfileMutation<InputSchema extends ZodType, OutputSchema extends ZodType>(
  contract: PluginRpcContract<InputSchema, OutputSchema>,
) {
  const call = useRpc(contract);
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSettled: () => queryClient.invalidateQueries({ queryKey: [ACCOUNT_PROFILES_QUERY_KEY] }),
  });
}
