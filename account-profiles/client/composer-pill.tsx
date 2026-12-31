import type { PluginComposerPillItemProps, PluginComposerPillPopoverProps } from "@getpaseo/plugin/client";
import { useAgent } from "@getpaseo/plugin/client";
import { ComposerPill, ProviderIcon, ScrollView, useToast } from "@getpaseo/plugin/client/ui";
import type { ComponentType } from "react";
import { Text, View } from "react-native";
import {
  isManagedProvider,
  PROVIDER_DISPLAY_NAMES,
  stampedAgentIdOf,
  type ManagedProviderId,
} from "../shared/providers.js";
import type { ProviderAuthStatus, ResolvePreview } from "../shared/types.js";
import { bindHost } from "./bind-host.js";
import { ContinueInNewChat } from "./continue-chat.js";
import {
  authStatusTone,
  errorMessage,
  formatAuthDetail,
  formatAuthStatus,
  formatIsolationMode,
  formatResolutionDetail,
  formatResolutionSource,
  changedAccountFrom,
  shouldShowProfileIndicator,
} from "./helpers.js";
import { focusAgentComposer, type HostProps, type PluginHost } from "./host.js";
import { AccountChangeLine, Badge, Button, ColorDot, ErrorText, Muted, type PluginTheme, sizes } from "./parts.js";
import { useAccountProfilesState, useAgentProfile, useAuthStatus, useStateInvalidationSubscription } from "./state.js";

/**
 * The profile pill for one host. Built once per registration so Paseo receives a stable component reference.
 */
export function createProfilePill(host: PluginHost): ComponentType<PluginComposerPillItemProps> {
  const Popover = bindHost(
    (props: PluginComposerPillPopoverProps & HostProps) => (
      <ProfilePopover agentId={props.agentId} theme={props.theme} close={props.close} pluginHost={props.pluginHost} />
    ),
    host,
  );
  return function ProfilePill(props: PluginComposerPillItemProps) {
    const provider = useAgent(props.agentId, (agent) => agent.provider);
    if (!isManagedProvider(provider)) return null;
    return <ManagedProfilePill {...props} pluginHost={host} popover={Popover} />;
  };
}

/** Pill above the composer. In inside placement it shows only for a failed setup, or until the chat's identity stamp lands. */
function ManagedProfilePill({
  agentId,
  openPopover,
  pluginHost,
  popover,
}: PluginComposerPillItemProps & HostProps & { popover: ComponentType<PluginComposerPillPopoverProps> }) {
  const view = useAgentProfile(agentId);
  const state = useAccountProfilesState();
  const metadata = useAgent(agentId, (agent) => agent.metadata);
  useStateInvalidationSubscription(pluginHost);
  const resolved = view.data?.resolved ?? null;
  if (resolved === null || state.data === undefined) return null;
  const settings = state.data.settings;
  const hasPreparationError =
    state.data.profiles.find((profile) => profile.id === resolved.profileId)?.preparedError != null;
  const queued = state.data.queuedSwitches[agentId] ?? null;
  const queuedTargetName =
    queued === null ? null : (state.data.profiles.find((profile) => profile.id === queued.profileId)?.name ?? null);
  const stamped = stampedAgentIdOf(metadata ?? {}) !== null;
  const visible =
    settings.composerProfilePlacement === "inside" && stamped
      ? hasPreparationError
      : queued !== null ||
        shouldShowProfileIndicator({
          isDefaultProfile: resolved.isDefaultProfile,
          showDefaultPill: settings.showDefaultPill,
          hasPreparationError,
        });
  if (!visible) return null;
  return (
    <ComposerPill
      icon="Users"
      label={queuedTargetName === null ? resolved.profileName : `${resolved.profileName} → ${queuedTargetName}`}
      title={
        queued === null
          ? `Account profile: ${resolved.profileName}`
          : queuedTargetName === null
            ? `Account profile: ${resolved.profileName} (switch queued after this turn)`
            : `Account profile: ${resolved.profileName} (switch to ${queuedTargetName} queued after this turn)`
      }
      onPress={() => openPopover(popover)}
    />
  );
}

export function ProfilePopover({
  agentId,
  theme,
  close,
  pluginHost,
  density = "default",
}: {
  agentId: string;
  theme: PluginTheme;
  close: () => void;
  pluginHost: PluginHost;
  /** Tighter padding for the floating panel. */
  density?: "default" | "floating";
}) {
  const view = useAgentProfile(agentId);
  const state = useAccountProfilesState();
  const auth = useAuthStatus();
  const provider = useAgent(agentId, (agent) => agent.provider);
  const toast = useToast();
  useStateInvalidationSubscription(pluginHost);

  const resolved = view.data?.resolved ?? null;
  const managed = isManagedProvider(provider) ? provider : null;
  const profiles = state.data?.profiles ?? [];
  const current = resolved === null ? null : (profiles.find((profile) => profile.id === resolved.profileId) ?? null);
  const signIn =
    resolved !== null && managed !== null ? (auth.data?.byProfile[resolved.profileId]?.[managed] ?? null) : null;
  const loadError = view.isError ? view.error : state.isError ? state.error : null;
  const sz = sizes(theme);

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView style={{ flex: 1 }}>
        <View style={{ padding: density === "floating" ? 12 : 16, gap: density === "floating" ? 10 : 14 }}>
          {view.isPending ? <Muted theme={theme}>Loading profile…</Muted> : null}
          <ErrorText
            message={loadError === null ? null : errorMessage(loadError, "Could not load this chat's account profile.")}
            theme={theme}
          />
          {!view.isPending && resolved === null && loadError === null ? (
            <Muted theme={theme}>Account Profiles does not manage this chat&apos;s provider.</Muted>
          ) : null}
          {resolved !== null ? (
            <>
              <View style={{ gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <ColorDot color={current?.color ?? "neutral"} theme={theme} size={11} />
                  <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>
                    {resolved.profileName}
                  </Text>
                  {current?.isDefault ? <Badge label="Default" theme={theme} tone="success" /> : null}
                </View>
                <Muted theme={theme}>{formatIsolationMode(current?.usesHostDefaults ?? false)}</Muted>
              </View>

              <View style={{ borderTopWidth: 1, borderColor: theme.colors.border, paddingTop: 12, gap: 12 }}>
                <ResolutionBlock resolution={resolved} theme={theme} />
                {signIn !== null && managed !== null ? (
                  <SignInBlock
                    providerId={managed}
                    status={signIn}
                    changedFrom={changedAccountFrom(auth.data?.accountChanges ?? [], resolved.profileId, managed)}
                    theme={theme}
                  />
                ) : null}
              </View>

              <View style={{ borderTopWidth: 1, borderColor: theme.colors.border, paddingTop: 12 }}>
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
                    close();
                    toast.show(`Switch to ${target.name} queued — it applies when this turn ends.`);
                  }}
                  onStarted={(chat) => {
                    close();
                    if (chat.carryFailed) toast.show("Could not carry over the conversation. The new chat is empty.");
                    if (pluginHost.openAgentTab(chat.workspaceId, chat.newAgentId)) return;
                    void focusAgentComposer(pluginHost.composers, chat.newAgentId).then((focused) => {
                      if (!focused) {
                        toast.show(`Started a new chat on ${chat.profile.name}.`);
                      }
                    });
                  }}
                />
              </View>
            </>
          ) : null}

          <View style={{ borderTopWidth: 1, borderColor: theme.colors.border, paddingTop: 12 }}>
            <Button
              label="Manage profiles"
              icon="Settings"
              size="sm"
              variant="subtle"
              theme={theme}
              onPress={() => {
                pluginHost.openSettings("profiles");
                close();
              }}
            />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

export function ResolutionBlock({
  resolution,
  theme,
}: {
  resolution: ResolvePreview;
  theme: PluginTheme;
}) {
  return (
    <View style={{ gap: 3 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, fontWeight: "500" }}>
        {formatResolutionSource(resolution.source)}
      </Text>
      <Muted theme={theme}>
        {formatResolutionDetail({ source: resolution.source, matchedPattern: resolution.matchedPattern })}
      </Muted>
    </View>
  );
}

export function SignInBlock({
  providerId,
  status,
  changedFrom,
  theme,
}: {
  providerId: ManagedProviderId;
  status: ProviderAuthStatus;
  /** The account this sign-in was last seen with, when it now shows a different one. */
  changedFrom: string | null;
  theme: PluginTheme;
}) {
  const detail = formatAuthDetail(status);
  return (
    <View style={{ gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <ProviderIcon provider={providerId} size={15} color={theme.colors.foreground} />
        <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, fontWeight: "500" }}>
          {PROVIDER_DISPLAY_NAMES[providerId]}
        </Text>
        <Badge label={formatAuthStatus(status.status)} tone={authStatusTone(status.status)} theme={theme} />
      </View>
      {detail === null ? null : <Muted theme={theme}>{detail}</Muted>}
      {changedFrom === null ? null : <AccountChangeLine from={changedFrom} theme={theme} />}
    </View>
  );
}
