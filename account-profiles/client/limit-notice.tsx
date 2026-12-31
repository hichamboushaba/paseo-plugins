import type { PluginChatFooterItemProps } from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import { isManagedProvider, type ManagedProviderId, PROVIDER_DISPLAY_NAMES } from "../shared/providers.js";
import type { HostProps } from "./host.js";
import { Button, WarningBanner } from "./parts.js";
import { useAccountProfilesState, useAgentProfile, useStateInvalidationSubscription } from "./state.js";

/**
 * Shown under a chat whose last turn hit its account's usage limit. It only offers the status screen, where
 * the user picks another profile; it never switches by itself.
 */
export function LimitNotice(props: PluginChatFooterItemProps & HostProps) {
  const provider = useAgent(props.agentId, (agent) => agent.provider);
  if (!isManagedProvider(provider)) return null;
  return <ManagedLimitNotice {...props} provider={provider} />;
}

function ManagedLimitNotice({
  agentId,
  openScreen,
  theme,
  pluginHost,
  provider,
}: PluginChatFooterItemProps & HostProps & { provider: ManagedProviderId }) {
  const view = useAgentProfile(agentId);
  const state = useAccountProfilesState();
  useStateInvalidationSubscription(pluginHost);

  const resolved = view.data?.resolved ?? null;
  if (view.data?.limitReached !== true || resolved === null) return null;
  const hasAnotherProfile = (state.data?.profiles ?? []).some((profile) => profile.id !== resolved.profileId);
  if (!hasAnotherProfile) return null;

  return (
    <WarningBanner
      title={`${resolved.profileName} reached its ${PROVIDER_DISPLAY_NAMES[provider]} limit.`}
      lines={[]}
      theme={theme}
      style={{ marginHorizontal: 12, marginVertical: 8 }}
      action={
        <Button
          label="Use another profile"
          size="sm"
          theme={theme}
          onPress={() => openScreen({ screenId: "status", params: { agentId } })}
        />
      }
    />
  );
}
