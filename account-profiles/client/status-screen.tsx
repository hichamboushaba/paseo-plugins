import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import { Loading, ProviderIcon, ScrollView, SettingsCard, useToast } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { isManagedProvider, MANAGED_PROVIDERS, PROVIDER_DISPLAY_NAMES } from "../shared/providers.js";
import type { AccountChange, ProfileDto, ProviderStatusMap } from "../shared/types.js";
import { ResolutionBlock, SignInBlock } from "./composer-pill.js";
import { ContinueInNewChat } from "./continue-chat.js";
import {
  authStatusTone,
  changedAccountFrom,
  errorMessage,
  formatAuthDetail,
  formatAuthStatus,
  formatIsolationMode,
} from "./helpers.js";
import type { HostProps } from "./host.js";
import { AccountChangeLine, Badge, Button, CardRow, ColorDot, ErrorText, Muted, type PluginTheme, sizes } from "./parts.js";
import { useAccountProfilesState, useAgentProfile, useAuthStatus, useStateInvalidationSubscription } from "./state.js";

/** Account Profile screen. Opened with an `agentId`, shows that chat's profile; without one, summarizes all profiles. */
export function AccountProfileScreen(props: PluginScreenProps & HostProps) {
  const agentId = props.params.agentId as string | undefined;
  if (agentId === undefined || agentId === "") return <AllProfiles {...props} />;
  return <AgentProfileStatus {...props} agentId={agentId} />;
}

function AgentProfileStatus({
  agentId,
  theme,
  layout,
  navigation,
  pluginHost,
}: PluginScreenProps & HostProps & { agentId: string }) {
  const view = useAgentProfile(agentId);
  const state = useAccountProfilesState();
  const auth = useAuthStatus();
  const provider = useAgent(agentId, (agent) => agent.provider);
  const toast = useToast();
  useStateInvalidationSubscription(pluginHost);

  if (state.isPending || view.isPending) return <Loading />;
  const loadError = view.isError ? view.error : state.isError ? state.error : null;
  const resolved = view.data?.resolved ?? null;
  const managed = isManagedProvider(provider) ? provider : null;
  const profiles = state.data?.profiles ?? [];
  const current = resolved === null ? null : (profiles.find((profile) => profile.id === resolved.profileId) ?? null);
  const signIn =
    resolved !== null && managed !== null ? (auth.data?.byProfile[resolved.profileId]?.[managed] ?? null) : null;

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 16 : 24, gap: 16, maxWidth: 680 }}
    >
      {loadError === null ? null : (
        <SettingsCard>
          <CardRow>
            <ErrorText message={errorMessage(loadError, "Could not load this chat's account profile.")} theme={theme} />
          </CardRow>
        </SettingsCard>
      )}

      {resolved === null ? (
        loadError === null ? (
          <SettingsCard>
            <CardRow>
              <Muted theme={theme}>Account Profiles does not manage this chat&apos;s provider.</Muted>
            </CardRow>
          </SettingsCard>
        ) : null
      ) : (
        <SettingsCard>
          <CardRow vertical={14} gap={4}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <ColorDot color={current?.color ?? "neutral"} theme={theme} size={12} />
              <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).lg, fontWeight: "600" }}>
                {resolved.profileName}
              </Text>
              {current?.isDefault ? <Badge label="Default" theme={theme} tone="success" /> : null}
            </View>
            <Muted theme={theme}>{formatIsolationMode(current?.usesHostDefaults ?? false)}</Muted>
          </CardRow>

          <CardRow>
            <ResolutionBlock resolution={resolved} theme={theme} />
          </CardRow>

          {signIn !== null && managed !== null ? (
            <CardRow>
              <SignInBlock
                providerId={managed}
                status={signIn}
                changedFrom={changedAccountFrom(auth.data?.accountChanges ?? [], resolved.profileId, managed)}
                theme={theme}
              />
            </CardRow>
          ) : null}

          <CardRow vertical={14}>
            <ContinueInNewChat
              agentId={agentId}
              currentProfile={{ id: resolved.profileId, name: resolved.profileName }}
              profiles={profiles}
              theme={theme}
              queuedSwitch={state.data?.queuedSwitches[agentId] ?? null}
              onSwitched={(target) => {
                toast.show(`Switched to ${target.name}.`);
              }}
              onQueued={(target) => {
                toast.show(`Switch to ${target.name} queued — it applies when this turn ends.`);
              }}
              onStarted={(chat) => {
                if (chat.carryFailed) toast.show("Could not carry over the conversation. The new chat is empty.");
                if (navigation?.openAgent) {
                  navigation.openAgent({ agentId: chat.newAgentId });
                } else if (!pluginHost.openAgentTab(chat.workspaceId, chat.newAgentId)) {
                  toast.show(`Started a new chat on ${chat.profile.name}.`);
                }
              }}
            />
          </CardRow>
        </SettingsCard>
      )}

      <Button
        label="Manage profiles"
        icon="Settings"
        theme={theme}
        onPress={() => pluginHost.openSettings("profiles")}
      />
    </ScrollView>
  );
}

function AllProfiles({ theme, layout, pluginHost }: PluginScreenProps & HostProps) {
  const state = useAccountProfilesState();
  const auth = useAuthStatus();
  useStateInvalidationSubscription(pluginHost);

  if (state.isPending) return <Loading />;
  const profiles = state.data?.profiles ?? [];
  const sz = sizes(theme);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.surface0 }}
      contentContainerStyle={{ padding: layout.compact ? 16 : 24, gap: 16, maxWidth: 680 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.lg, fontWeight: "600" }}>Account Profiles</Text>
        <Button
          label="Manage profiles"
          icon="Settings"
          size="sm"
          theme={theme}
          onPress={() => pluginHost.openSettings("profiles")}
        />
      </View>

      {state.isError ? (
        <SettingsCard>
          <CardRow>
            <ErrorText message={errorMessage(state.error, "Could not load account profiles.")} theme={theme} />
          </CardRow>
        </SettingsCard>
      ) : null}

      {profiles.length === 0 && !state.isError ? (
        <SettingsCard>
          <CardRow>
            <Muted theme={theme}>No profiles yet.</Muted>
          </CardRow>
        </SettingsCard>
      ) : (
        <View style={{ gap: 12 }}>
          {profiles.map((profile) => (
            <ProfileSummary
            key={profile.id}
            profile={profile}
            byProvider={auth.data?.byProfile[profile.id]}
            accountChanges={auth.data?.accountChanges ?? []}
            theme={theme}
          />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

function ProfileSummary({
  profile,
  byProvider,
  accountChanges,
  theme,
}: {
  profile: ProfileDto;
  byProvider: ProviderStatusMap | undefined;
  accountChanges: readonly AccountChange[];
  theme: PluginTheme;
}) {
  const sz = sizes(theme);
  return (
    <SettingsCard>
      <CardRow vertical={12} gap={4}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <ColorDot color={profile.color} theme={theme} size={10} />
          <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "600" }}>{profile.name}</Text>
          {profile.isDefault ? <Badge label="Default" theme={theme} tone="success" /> : null}
        </View>
        <Muted theme={theme}>{formatIsolationMode(profile.usesHostDefaults)}</Muted>
      </CardRow>
      {MANAGED_PROVIDERS.map((providerId) => {
        const status = byProvider?.[providerId];
        if (status === undefined) return null;
        const detail = formatAuthDetail(status);
        const changedFrom = changedAccountFrom(accountChanges, profile.id, providerId);
        return (
          <CardRow key={providerId} vertical={10} gap={3}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <ProviderIcon provider={providerId} size={15} color={theme.colors.foreground} />
              <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
                {PROVIDER_DISPLAY_NAMES[providerId]}
              </Text>
              <Badge label={formatAuthStatus(status.status)} tone={authStatusTone(status.status)} theme={theme} />
            </View>
            {detail === null ? null : (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs, paddingLeft: 23 }}>{detail}</Text>
            )}
            {changedFrom === null ? null : (
              <View style={{ paddingLeft: 23 }}>
                <AccountChangeLine from={changedFrom} theme={theme} />
              </View>
            )}
          </CardRow>
        );
      })}
    </SettingsCard>
  );
}
