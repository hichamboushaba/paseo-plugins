import { useAgent } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import type { ProfileDto } from "../shared/types.js";
import { errorMessage } from "./helpers.js";
import { Button, ColorDot, ErrorText, Muted, type PluginTheme, sizes } from "./parts.js";
import { useContinueInNewChat, useSwitchProfile } from "./state.js";

export interface ContinuedChat {
  newAgentId: string;
  workspaceId: string;
  profile: ProfileDto;
  /** The user asked to carry the conversation over, but the new chat started without it. */
  carryFailed: boolean;
}

/**
 * Lets Claude chats switch profiles in place (when idle) and lets any managed chat continue in a new chat
 * under another profile with optional conversation carry-over.
 */
export function ContinueInNewChat({
  agentId,
  currentProfile,
  profiles,
  theme,
  onStarted,
  onSwitched,
}: {
  agentId: string;
  currentProfile: Pick<ProfileDto, "id" | "name">;
  profiles: readonly ProfileDto[];
  theme: PluginTheme;
  onStarted(chat: ContinuedChat): void;
  onSwitched?(profile: ProfileDto): void;
}) {
  const provider = useAgent(agentId, (agent) => agent.provider);
  const status = useAgent(agentId, (agent) => agent.status);
  const switchProfile = useSwitchProfile();
  const continueInNewChat = useContinueInNewChat();

  const [switchTarget, setSwitchTarget] = useState<ProfileDto | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  const [continueTarget, setContinueTarget] = useState<ProfileDto | null>(null);
  const [continueError, setContinueError] = useState<string | null>(null);
  const [carryContext, setCarryContext] = useState(false);

  const isClaude = provider === "claude";
  const isBusy = status === "running";
  const busyHint = "Available when the current turn finishes.";
  const sz = sizes(theme);
  const others = profiles.filter((profile) => profile.id !== currentProfile.id);

  const performSwitch = async () => {
    if (switchTarget === null || isBusy) return;
    setSwitchError(null);
    try {
      await switchProfile.mutateAsync({ agentId, profileId: switchTarget.id });
      const switchedTo = switchTarget;
      setSwitchTarget(null);
      onSwitched?.(switchedTo);
    } catch (cause) {
      setSwitchError(errorMessage(cause, "Could not switch this chat."));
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
      {isClaude ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>
            Switch this chat
          </Text>
          {switchTarget === null ? (
            <View style={{ gap: 6 }}>
              <Muted theme={theme}>{isBusy ? busyHint : "Keeps this chat and its history."}</Muted>
              {others.map((profile) => (
                <Pressable
                  key={profile.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Switch this chat to ${profile.name}`}
                  accessibilityState={{ disabled: isBusy }}
                  disabled={isBusy}
                  onPress={() => {
                    setSwitchError(null);
                    setContinueTarget(null);
                    setSwitchTarget(profile);
                  }}
                  style={({ pressed }) => ({
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    borderWidth: 1,
                    borderColor: theme.colors.border,
                    backgroundColor: theme.colors.surface2,
                    borderRadius: 7,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    opacity: isBusy ? 0.45 : pressed ? 0.75 : 1,
                  })}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                    <ColorDot color={profile.color} theme={theme} size={9} />
                    <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
                      {profile.name}
                    </Text>
                  </View>
                  <Icon name="RefreshCw" size={14} color={theme.colors.foregroundMuted} />
                </Pressable>
              ))}
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, lineHeight: 19 }}>
                {`Claude restarts on ${switchTarget.name} with this chat's history. Running subagents will stop.`}
              </Text>
              {isBusy ? <Muted theme={theme}>{busyHint}</Muted> : null}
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
                  label={switchProfile.isPending ? "Switching…" : `Switch to ${switchTarget.name}`}
                  size="sm"
                  theme={theme}
                  variant="primary"
                  onPress={performSwitch}
                  disabled={isBusy || switchProfile.isPending}
                />
              </View>
            </View>
          )}
        </View>
      ) : null}

      <View
        style={{
          gap: 8,
          ...(isClaude
            ? { borderTopWidth: 1, borderColor: theme.colors.border, paddingTop: 12 }
            : {}),
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>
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
            trackColor={{ false: theme.colors.border, true: theme.colors.accent }}
          />
        </View>

        {continueTarget === null ? (
          <View style={{ gap: 6 }}>
            <Muted theme={theme}>{`This chat stays on ${currentProfile.name}.`}</Muted>
            {others.map((profile) => (
              <Pressable
                key={profile.id}
                accessibilityRole="button"
                accessibilityLabel={`Continue in a new chat on ${profile.name}`}
                onPress={() => {
                  setContinueError(null);
                  setSwitchTarget(null);
                  setContinueTarget(profile);
                }}
                style={({ pressed }) => ({
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface2,
                  borderRadius: 7,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <ColorDot color={profile.color} theme={theme} size={9} />
                  <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
                    {profile.name}
                  </Text>
                </View>
                <Icon name="ArrowRight" size={14} color={theme.colors.foregroundMuted} />
              </Pressable>
            ))}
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
