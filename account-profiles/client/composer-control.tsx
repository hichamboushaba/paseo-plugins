import { type PluginComposer, useComposer, useNewWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Select } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { isManagedProvider, REQUESTED_PROFILE_METADATA_KEY } from "../shared/providers.js";
import type { ResolvePreview } from "../shared/types.js";
import {
  AUTO_VALUE,
  formatProfileOptionDescription,
  describeProfilesByProject,
  formatShortResolutionReason,
  joinProfileNames,
  requestedProfileIdOf,
} from "./helpers.js";
import { type HostProps, listActiveDraftWorkspaceIds, pickActiveDraftWorkspaceId, type PluginHost } from "./host.js";
import {
  useAccountProfilesState,
  useResolvePreview,
  useResolvePreviews,
  useStateInvalidationSubscription,
} from "./state.js";

/** Caps how many workspaces a draft preview resolves when it cannot tell which one the draft belongs to. */
const MAX_PREVIEW_WORKSPACES = 25;

/**
 * Silent New workspace item that reports the selected project to the host store so the composer
 * control can preview what "Auto" resolves to before the user sends a message.
 */
export function NewWorkspaceProjectTracker({ pluginHost }: HostProps) {
  const newWorkspace = useNewWorkspace();
  const projectId = newWorkspace.project?.id ?? null;
  useEffect(() => {
    pluginHost.setNewWorkspaceProject(projectId);
    return () => {
      pluginHost.setNewWorkspaceProject(null);
    };
  }, [pluginHost, projectId]);
  return null;
}

/** Composer control for a new chat or the New workspace screen. Running chats keep the profile they were pinned to. */
export function ProfileComposerControl({ pluginHost }: HostProps) {
  const composer = useComposer();
  // Read once, as the composer appears: that is the only moment a tab switch says which workspace it is in.
  const [openedIn] = useState(() => pluginHost.focusTracker.justSwitchedIn());
  if (composer.context === "agent" || !isManagedProvider(composer.agent.provider)) return null;
  return <ProfileSelect composer={composer} pluginHost={pluginHost} openedIn={openedIn} />;
}

const BY_PROJECT_NAME = { groupBy: (workspace: { projectDisplayName: string }) => workspace.projectDisplayName };

/** Workspaces that could own the draft composer this control sits in. Just one when the plugin can tell. */
function useDraftWorkspaces(pluginHost: PluginHost, enabled: boolean, openedIn: string | null): string[] {
  const workspaces = useWorkspaces();
  const workspaceIds = useMemo(() => workspaces.map((ref) => ref.id), [workspaces]);
  const workspaceKey = workspaceIds.join("\n");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    pluginHost.focusTracker.track(workspaceIds);
    return pluginHost.focusTracker.subscribe(() => setTick((value) => value + 1));
  }, [enabled, pluginHost, workspaceKey]);

  return useMemo(() => {
    void tick;
    if (!enabled) return [];
    const drafts = listActiveDraftWorkspaceIds(workspaceIds, (workspaceId) => pluginHost.workspaceLayout(workspaceId).get());
    const picked = pickActiveDraftWorkspaceId(drafts, openedIn);
    if (picked !== null) return [picked];
    // When no layout shows a draft tab, every workspace is a candidate, so the label still names real profiles.
    return (drafts.length > 0 ? drafts : workspaceIds).slice(0, MAX_PREVIEW_WORKSPACES);
  }, [enabled, pluginHost, workspaceKey, tick, openedIn]);
}

type AutoPreview = Pick<ResolvePreview, "profileName" | "source" | "matchedPattern"> & { projectName?: string };

interface AutoLabel {
  label: string;
  description: string;
}

function autoLabelFor(previews: readonly AutoPreview[]): AutoLabel | null {
  const first = previews[0];
  if (first === undefined) return null;
  const names = [...new Set(previews.map((preview) => preview.profileName))];
  if (names.length === 1) {
    return { label: `Auto · ${first.profileName}`, description: formatShortResolutionReason(first) };
  }
  return {
    label: `Auto · ${joinProfileNames(names)}`,
    description: describeProfilesByProject(previews),
  };
}

function ProfileSelect({ composer, pluginHost, openedIn }: HostProps & { composer: PluginComposer; openedIn: string | null }) {
  const state = useAccountProfilesState();
  useStateInvalidationSubscription(pluginHost);

  const newWorkspaceProjectId = useSyncExternalStore(
    pluginHost.subscribeNewWorkspaceProject,
    pluginHost.getNewWorkspaceProject,
    pluginHost.getNewWorkspaceProject,
  );
  const isNewWorkspace = composer.context === "new-workspace";
  const drafts = useDraftWorkspaces(pluginHost, composer.context === "draft", openedIn);

  const profiles = state.data?.profiles ?? [];
  const rules = state.data?.routingRules ?? [];
  const assignments = state.data?.projectAssignments ?? {};
  const defaultProfile = profiles.find((profile) => profile.isDefault) ?? null;
  const routingIsTrivial = rules.length === 0 && Object.keys(assignments).length === 0;

  // New workspace: resolve the chosen project, or the default when none is chosen yet.
  const single = useResolvePreview(
    isNewWorkspace ? (newWorkspaceProjectId !== null ? { projectId: newWorkspaceProjectId } : {}) : null,
  );
  // Draft: resolve every workspace the draft could belong to, so the label names the profile even when the
  // layout cannot say which workspace is on screen.
  const many = useResolvePreviews(isNewWorkspace || routingIsTrivial ? [] : drafts);

  const byProject = useWorkspaces(BY_PROJECT_NAME);
  const projectNames = useMemo(
    () => new Map(byProject.flatMap((group) => group.items.map((ref) => [ref.id, group.key] as const))),
    [byProject],
  );

  const autoPreviews: AutoPreview[] = useMemo(() => {
    if (isNewWorkspace) return single.data ? [single.data] : [];
    // With no assignments and no rules, every workspace resolves to the default profile.
    if (routingIsTrivial) {
      return defaultProfile === null
        ? []
        : [{ profileName: defaultProfile.name, source: "default", matchedPattern: null }];
    }
    const resolved = many.data;
    if (resolved === undefined) return [];
    return drafts.flatMap((workspaceId) => {
      const preview = resolved.get(workspaceId);
      return preview === undefined ? [] : [{ ...preview, projectName: projectNames.get(workspaceId) }];
    });
  }, [isNewWorkspace, single.data, routingIsTrivial, defaultProfile, many.data, drafts, projectNames]);

  const loading = isNewWorkspace ? single.isPending : !routingIsTrivial && many.isPending;
  const auto =
    autoLabelFor(autoPreviews) ??
    (defaultProfile !== null && !loading
      ? { label: `Auto · ${defaultProfile.name}`, description: "Default profile" }
      : { label: "Auto", description: "Checking…" });

  const requested = requestedProfileIdOf(composer.agent.metadata[REQUESTED_PROFILE_METADATA_KEY]);
  const known = requested !== null && profiles.some((profile) => profile.id === requested);
  // Keep a deleted draft choice visible so the user understands why starting the chat will refuse.
  const deletedChoice = requested !== null && !known ? requested : null;

  return (
    <Select
      title="Account profile"
      icon="Users"
      value={requested ?? AUTO_VALUE}
      options={[
        { value: AUTO_VALUE, label: auto.label, description: auto.description },
        ...profiles.map((profile) => ({
          value: profile.id,
          label: profile.name,
          description: formatProfileOptionDescription(profile),
        })),
        ...(deletedChoice === null
          ? []
          : [
              {
                value: deletedChoice,
                label: state.data === undefined ? deletedChoice : `${deletedChoice} (deleted)`,
                description: "Pick another profile before starting.",
              },
            ]),
      ]}
      onValueChange={({ value: next }) =>
        composer.setMetadata({ [REQUESTED_PROFILE_METADATA_KEY]: next === AUTO_VALUE ? null : next })
      }
    />
  );
}
