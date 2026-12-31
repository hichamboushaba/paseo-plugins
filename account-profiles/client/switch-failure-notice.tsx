import type { PluginChatFooterItemProps } from "@getpaseo/plugin/client";
import { View } from "react-native";
import { dismissSwitchFailureRpc } from "../shared/rpc.js";
import type { HostProps } from "./host.js";
import { errorMessage } from "./helpers.js";
import { Button, ErrorText, WarningBanner } from "./parts.js";
import { useAccountProfilesState, useAgentProfile, useProfileMutation, useStateInvalidationSubscription } from "./state.js";

/**
 * Shown under a chat whose queued switch could not be applied, until dismissed. The current profile name comes
 * from the chat's live resolution, so the notice stays true even if restoring the old profile failed.
 */
export function SwitchFailureNotice(props: PluginChatFooterItemProps & HostProps) {
  const view = useAgentProfile(props.agentId);
  const state = useAccountProfilesState();
  const dismiss = useProfileMutation(dismissSwitchFailureRpc);
  useStateInvalidationSubscription(props.pluginHost);

  const failed = state.data?.failedSwitches[props.agentId] ?? null;
  const resolved = view.data?.resolved ?? null;
  if (failed === null || resolved === null) return null;
  const targetName =
    state.data?.profiles.find((profile) => profile.id === failed.profileId)?.name ?? "the chosen profile";
  const theme = props.theme;

  return (
    <WarningBanner
      title={`Could not switch to ${targetName}. This chat is still on ${resolved.profileName}.`}
      lines={[failed.message]}
      theme={theme}
      style={{ marginHorizontal: 12, marginVertical: 8 }}
      action={
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Button
              label="Switch again"
              size="sm"
              theme={theme}
              onPress={() => props.openScreen({ screenId: "status", params: { agentId: props.agentId } })}
            />
            <Button
              label="Dismiss"
              variant="subtle"
              size="sm"
              theme={theme}
              disabled={dismiss.isPending}
              onPress={() => dismiss.mutate({ agentId: props.agentId })}
            />
          </View>
          {dismiss.isError ? (
            <View style={{ width: "100%" }}>
              <ErrorText message={errorMessage(dismiss.error, "Could not dismiss this notice.")} theme={theme} />
            </View>
          ) : null}
        </View>
      }
    />
  );
}
