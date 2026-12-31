import type { PluginChatFooterItemProps } from "@getpaseo/plugin/client";
import { Text, View } from "react-native";
import { dismissSwitchFailureRpc } from "../shared/rpc.js";
import type { HostProps } from "./host.js";
import { errorMessage } from "./helpers.js";
import { Button, ErrorText, Muted, sizes } from "./parts.js";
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
  const sz = sizes(theme);

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 12,
        marginHorizontal: 12,
        marginVertical: 8,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        borderRadius: 10,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm }}>
          {`Could not switch to ${targetName}. This chat is still on ${resolved.profileName}.`}
        </Text>
        <Muted theme={theme}>{failed.message}</Muted>
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button
          label="Switch again"
          size="sm"
          theme={theme}
          onPress={() => props.openScreen({ screenId: "status", params: { agentId: props.agentId } })}
        />
        <Button
          label="Dismiss"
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
  );
}
