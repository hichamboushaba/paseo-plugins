import type { PluginClientContext } from "@getpaseo/plugin/client";
import { bindHost } from "./client/bind-host.js";
import { NewWorkspaceProjectTracker, ProfileComposerControl } from "./client/composer-control.js";
import { createProfilePill } from "./client/composer-pill.js";
import { createFocusTracker, createStateFanout, createValueStore, type PluginHost } from "./client/host.js";
import { LimitNotice } from "./client/limit-notice.js";
import { SwitchFailureNotice } from "./client/switch-failure-notice.js";
import { SwitchNotice } from "./client/switch-notice.js";
import { DisplaySettingsScreen } from "./client/settings-display.js";
import { ProfilesSettingsScreen } from "./client/settings-profiles.js";
import { McpsSettingsScreen } from "./client/settings-mcps.js";
import { RoutingSettingsScreen } from "./client/settings-routing.js";
import { AccountProfileScreen } from "./client/status-screen.js";
import { ProfileWorkspaceBadge } from "./client/workspace-badge.js";
import { watchStateSubscription } from "./shared/rpc.js";

export default function contribute(client: PluginClientContext) {
  const stops: (() => void)[] = [];

  // One daemon subscription serves every surface this host mounts.
  const state = createStateFanout((onState) => {
    const subscription = client.subscribe(watchStateSubscription, null, (event) => onState(event.state));
    void subscription.ready.catch(() => undefined);
    return () => {
      void subscription.release();
    };
  });
  stops.push(state.stop);

  const focusTracker = createFocusTracker((workspaceId) => client.workspaceLayout(workspaceId));
  state.subscribe((next) => focusTracker.track(Object.keys(next.workspaceProfiles)));
  stops.push(focusTracker.stop);

  const newWorkspaceProject = createValueStore<string | null>(null);

  // Every component below is bound to this host once so Paseo keeps a stable component per registration.
  const host: PluginHost = {
    openSettings: (id) => client.openSettings(id),
    composers: (selector) => client.composers(selector),
    workspaceLayout: (workspaceId) => client.workspaceLayout(workspaceId),
    focusTracker,
    openAgentTab(workspaceId, agentId) {
      try {
        client.workspaceLayout(workspaceId).open({ panelId: "paseo/agent", params: { agentId } });
        return true;
      } catch {
        return false;
      }
    },
    subscribeState: state.subscribe,
    getState: state.getState,
    getNewWorkspaceProject: newWorkspaceProject.get,
    setNewWorkspaceProject: newWorkspaceProject.set,
    subscribeNewWorkspaceProject: newWorkspaceProject.subscribe,
  };

  stops.push(
    client.addSettingsScreen({
      id: "profiles",
      title: "Profiles",
      icon: "Users",
      Component: bindHost(ProfilesSettingsScreen, host),
    }),
  );
  stops.push(
    client.addSettingsScreen({
      id: "mcps",
      title: "MCPs",
      icon: "Plug",
      Component: bindHost(McpsSettingsScreen, host),
    }),
  );
  stops.push(
    client.addSettingsScreen({
      id: "routing",
      title: "Routing",
      icon: "GitBranch",
      Component: bindHost(RoutingSettingsScreen, host),
    }),
  );
  stops.push(
    client.addSettingsScreen({
      id: "display",
      title: "Display",
      icon: "SlidersHorizontal",
      Component: bindHost(DisplaySettingsScreen, host),
    }),
  );
  stops.push(
    client.addScreen({
      id: "status",
      title: "Account Profile",
      Component: bindHost(AccountProfileScreen, host),
    }),
  );

  stops.push(
    client.addNewWorkspaceItem({
      id: "project-tracker",
      Component: bindHost(NewWorkspaceProjectTracker, host),
    }),
  );
  stops.push(client.addComposerItem({ id: "profile", Component: bindHost(ProfileComposerControl, host) }));
  stops.push(client.addChatFooterItem({ id: "limit-notice", Component: bindHost(LimitNotice, host) }));
  stops.push(client.addChatFooterItem({ id: "switch-notice", Component: bindHost(SwitchNotice, host) }));
  stops.push(client.addChatFooterItem({ id: "switch-failure-notice", Component: bindHost(SwitchFailureNotice, host) }));
  stops.push(client.addComposerPillItem({ id: "profile", title: "Account profile", Component: createProfilePill(host) }));
  stops.push(
    client.addWorkspaceRowBadgeItem({
      id: "profile",
      title: "Account profile",
      icon: "Users",
      Component: bindHost(ProfileWorkspaceBadge, host),
    }),
  );

  stops.push(
    client.addCommandCenterItem({
      id: "open-settings",
      title: "Account Profiles: Open settings",
      icon: "Users",
      context: "global",
      onSelect({ openSettings }) {
        openSettings("profiles");
      },
    }),
  );
  stops.push(
    client.addCommandCenterItem({
      id: "inspect-agent-profile",
      title: "Account Profiles: Show or switch profile",
      icon: "Users",
      context: "agent",
      onSelect({ agent, openScreen }) {
        openScreen({ screenId: "status", params: { agentId: agent.id } });
      },
    }),
  );

  stops.push(
    client.addSlashCommand({
      name: "profile",
      description: "Show or switch this chat's account profile",
      argumentHint: "[settings]",
      context: "agent",
      onSubmit({ args, agent, openScreen, openSettings }) {
        if (args.trim().toLowerCase() === "settings") {
          openSettings("profiles");
          return;
        }
        openScreen({ screenId: "status", params: { agentId: agent.id } });
      },
    }),
  );

  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
