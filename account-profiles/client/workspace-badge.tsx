import type { PluginWorkspaceRowBadgeItemProps } from "@getpaseo/plugin/client";
import { WorkspaceRowBadge } from "@getpaseo/plugin/client/ui";
import { useSyncExternalStore } from "react";
import { shouldShowProfileIndicator } from "./helpers.js";
import type { HostProps } from "./host.js";

/**
 * The sidebar badge: the profiles of a workspace's open chats. It reads the host's one shared state rather than a
 * query, so hundreds of rows do not each refetch and invalidate.
 */
export function ProfileWorkspaceBadge({ workspaceId, pluginHost }: PluginWorkspaceRowBadgeItemProps & HostProps) {
  const state = useSyncExternalStore(pluginHost.subscribeState, pluginHost.getState);
  if (state === null) return null;
  const names = (state.workspaceProfiles[workspaceId] ?? []).flatMap((profileId) => {
    const profile = state.profiles.find((candidate) => candidate.id === profileId);
    if (profile === undefined) return [];
    const visible = shouldShowProfileIndicator({
      isDefaultProfile: profile.isDefault,
      showDefaultPill: state.settings.showDefaultPill,
      hasPreparationError: profile.preparedError !== null,
    });
    return visible ? [profile.name] : [];
  });
  if (names.length === 0) return null;
  return <WorkspaceRowBadge icon="Users" label={names.join(", ")} />;
}
