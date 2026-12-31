import { useAgent } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { isManagedProvider, PROVIDER_DISPLAY_NAMES } from "../shared/providers.js";
import { cancelQueuedSwitchRpc, continueInNewChatRpc, switchProfileRpc } from "../shared/rpc.js";
import type { ProfileDto, QueuedSwitch } from "../shared/types.js";
import { errorMessage } from "./helpers.js";
import { Button, ColorDot, ErrorText, Muted, type PluginTheme, sizes } from "./parts.js";
import { extraColors } from "./theme.js";
import { useProfileMutation } from "./state.js";

interface ContinuedChat {
  newAgentId: string;
  workspaceId: string;
  profile: ProfileDto;
  /** The user asked to carry the conversation over, but the new chat started without it. */
  carryFailed: boolean;
}

/**
 * Lets a chat switch profiles in place (queued until the current turn ends when busy) and continue in a new
 * chat under another profile with optional conversation carry-over.
 */
export function ContinueInNewChat({
  agentId,
  currentProfile,
  profiles,
  theme,
  queuedSwitch,
  onStarted,
  onSwitched,
  onQueued,
}: {
  agentId: string;
  currentProfile: Pick<ProfileDto, "id" | "name">;
  profiles: readonly ProfileDto[];
  theme: PluginTheme;
  queuedSwitch?: QueuedSwitch | null;
  onStarted(chat: ContinuedChat): void;
  onSwitched?(profile: ProfileDto): void;
  onQueued?(profile: ProfileDto): void;
}) {
  const provider = useAgent(agentId, (agent) => agent.provider);
  const status = useAgent(agentId, (agent) => agent.status);
  const switchProfile = useProfileMutation(switchProfileRpc);
  const cancelQueued = useProfileMutation(cancelQueuedSwitchRpc);
  const continueInNewChat = useProfileMutation(continueInNewChatRpc);

  const [switchTarget, setSwitchTarget] = useState<ProfileDto | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [continueTarget, setContinueTarget] = useState<ProfileDto | null>(null);
  const [continueError, setContinueError] = useState<string | null>(null);
  const [carryContext, setCarryContext] = useState(false);

  const providerDisplay = isManagedProvider(provider) ? PROVIDER_DISPLAY_NAMES[provider] : "This provider";
  const isBusy = status === "running" || status === "initializing";
  const sz = sizes(theme);
  const others = profiles.filter((profile) => profile.id !== currentProfile.id);
  const queuedTarget =
    queuedSwitch == null ? null : (profiles.find((profile) => profile.id === queuedSwitch.profileId) ?? null);

  const performSwitch = async () => {
    if (switchTarget === null || switchProfile.isPending) return;
    setSwitchError(null);
    try {
      const result = await switchProfile.mutateAsync({ agentId, profileId: switchTarget.id });
      const target = switchTarget;
      setSwitchTarget(null);
      if (result.mode === "queued") {
        onQueued?.(target);
      } else {
        onSwitched?.(target);
      }
    } catch (cause) {
      setSwitchError(errorMessage(cause, "Could not switch this chat."));
    }
  };

  const cancelQueuedSwitch = async () => {
    setSwitchError(null);
    try {
      await cancelQueued.mutateAsync({ agentId });
    } catch (cause) {
      setSwitchError(errorMessage(cause, "Could not cancel the queued switch."));
    }
  };

  const startNewChat = async () => {
    if (continueTarget === null) return;
    setContinueError(null);
    try {
      const result = await continueInNewChat.mutateAsync({
        agentId,
        profileId: continueTarget.id,
        carryContext,
      });
      onStarted({
        newAgentId: result.newAgentId,
        workspaceId: result.workspaceId,
        profile: continueTarget,
        carryFailed: carryContext && !result.carriedContext,
      });
      setContinueTarget(null);
    } catch (cause) {
      setContinueError(errorMessage(cause, "Could not start the new chat."));
    }
  };

  if (others.length === 0) {
    return <Muted theme={theme}>Add another profile in Settings to move this chat.</Muted>;
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
          Switch this chat
        </Text>
        {queuedSwitch != null ? (
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
              {queuedTarget === null ? "Switch queued" : `Switch to ${queuedTarget.name} is queued`}
            </Text>
            <Muted theme={theme}>
              {queuedTarget === null
                ? "The profile you chose no longer exists, so this switch cannot happen. Cancel it to pick another profile."
                : `Applies by itself when this turn ends. Messages sent before then still run on ${currentProfile.name}. If the switch fails, this chat stays on ${currentProfile.name} and a notice appears here.`}
            </Muted>
            <ErrorText message={switchError} theme={theme} />
            <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
              <Button
                label={cancelQueued.isPending ? "Canceling…" : "Cancel queued switch"}
                size="sm"
                theme={theme}
                variant="secondary"
                onPress={cancelQueuedSwitch}
                disabled={cancelQueued.isPending}
              />
            </View>
          </View>
        ) : switchTarget === null ? (
          <View style={{ gap: 6 }}>
            <Muted theme={theme}>{isBusy ? "Switching applies when this turn finishes." : "Copies this chat and its full history."}</Muted>
            <View style={{ marginHorizontal: -8 }}>
              {others.map((profile) => (
                <ProfileActionRow
                  key={profile.id}
                  profile={profile}
                  icon="RefreshCw"
                  accessibilityLabel={`Switch this chat to ${profile.name}`}
                  theme={theme}
                  onPress={() => {
                    setSwitchError(null);
                    setContinueTarget(null);
                    setSwitchTarget(profile);
                  }}
                />
              ))}
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, lineHeight: 19 }}>
              {isBusy
                ? `This turn finishes on ${currentProfile.name} first. Then this chat's full history is copied to ${switchTarget.name} and ${providerDisplay} continues on ${switchTarget.name}'s account. A copy stays on ${currentProfile.name}. Running subagents will stop.`
                : `Copies this chat's full history to ${switchTarget.name}, then ${providerDisplay} continues on ${switchTarget.name}'s account. A copy stays on ${currentProfile.name}. Running subagents will stop.`}
            </Text>
            <ErrorText message={switchError} theme={theme} />
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button
                label="Cancel"
                size="sm"
                theme={theme}
                onPress={() => {
                  setSwitchTarget(null);
                  setSwitchError(null);
                }}
                disabled={switchProfile.isPending}
              />
              <Button
                label={
                  switchProfile.isPending
                    ? isBusy
                      ? "Queuing…"
                      : "Switching…"
                    : isBusy
                      ? "Switch after this turn"
                      : `Switch to ${switchTarget.name}`
                }
                size="sm"
                theme={theme}
                variant="primary"
                onPress={performSwitch}
                disabled={switchProfile.isPending}
              />
            </View>
          </View>
        )}
      </View>

      <View
        style={{
          gap: 8,
          borderTopWidth: 1,
          borderColor: theme.colors.border,
          paddingTop: 12,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
          Continue in a new chat
        </Text>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            paddingVertical: 2,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, flex: 1 }}>
            Carry over conversation
          </Text>
          <Switch
            accessibilityLabel="Carry over conversation"
            value={carryContext}
            onValueChange={setCarryContext}
            disabled={continueInNewChat.isPending}
            trackColor={{ false: extraColors(theme).surface3, true: theme.colors.accent }}
          />
        </View>

        {continueTarget === null ? (
          <View style={{ gap: 6 }}>
            <Muted theme={theme}>{`This chat stays on ${currentProfile.name}.`}</Muted>
            <View style={{ marginHorizontal: -8 }}>
              {others.map((profile) => (
                <ProfileActionRow
                  key={profile.id}
                  profile={profile}
                  icon="ArrowRight"
                  accessibilityLabel={`Continue in a new chat on ${profile.name}`}
                  theme={theme}
                  onPress={() => {
                    setContinueError(null);
                    setSwitchTarget(null);
                    setContinueTarget(profile);
                  }}
                />
              ))}
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, lineHeight: 19 }}>
              {carryContext
                ? `Starts a new chat on ${continueTarget.name} with this chat's recent messages.`
                : `Starts an empty chat on ${continueTarget.name}.`}
            </Text>
            <ErrorText message={continueError} theme={theme} />
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button
                label="Cancel"
                size="sm"
                theme={theme}
                onPress={() => {
                  setContinueTarget(null);
                  setContinueError(null);
                }}
                disabled={continueInNewChat.isPending}
              />
              <Button
                label={continueInNewChat.isPending ? "Starting…" : "Start chat"}
                size="sm"
                theme={theme}
                variant="primary"
                onPress={startNewChat}
                disabled={continueInNewChat.isPending}
              />
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

function ProfileActionRow({
  profile,
  icon,
  accessibilityLabel,
  disabled = false,
  theme,
  onPress,
}: {
  profile: ProfileDto;
  icon: string;
  accessibilityLabel: string;
  disabled?: boolean;
  theme: PluginTheme;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 6,
        minHeight: 32,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ColorDot color={profile.color} theme={theme} size={9} />
        <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).base, fontWeight: "400" }}>
          {profile.name}
        </Text>
      </View>
      <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}
