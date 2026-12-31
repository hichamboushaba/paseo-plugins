import { type PluginSurfaceProps, usePaseo, useRpc } from "@getpaseo/plugin/client";
import {
  copyText,
  Icon,
  Loading,
  Modal,
  ProviderIcon,
  SettingsCard,
  SettingsSection,
  SettingsSelect,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { MANAGED_PROVIDERS, type ManagedProviderId, PROVIDER_DISPLAY_NAMES } from "../shared/providers.js";
import {
  acceptAccountRpc,
  cleanupProfileRpc,
  deleteProfileRpc,
  getLoginCommandRpc,
  openLoginTerminalRpc,
  prepareProfileRpc,
  updateProfileRpc,
} from "../shared/rpc.js";
import { profileRemoveBlockReason, type AccountChange, type ProfileDto, type ProviderAuthStatus, type ProviderStatusMap } from "../shared/types.js";
import { SuggestedRules } from "./suggested-rules.js";
import {
  authStatusTone,
  changedAccountFrom,
  describeHostLoginsChange,
  errorMessage,
  formatAuthDetail,
  formatAuthStatus,
  formatFoldersPreview,
  formatFolderSummary,
  NONE_VALUE,
  slugifyProfileName,
} from "./helpers.js";
import type { HostProps } from "./host.js";
import {
  AccountChangeLine,
  Badge,
  Button,
  CardRow,
  ColorDot,
  ErrorText,
  HeaderActions,
  Muted,
  type PluginTheme,
  sizes,
  WarningBanner,
} from "./parts.js";
import { type ProfileModalTarget, ProfileModal } from "./profile-modal.js";
import {
  useAccountProfilesState,
  useAuthStatus,
  useProfileMutation,
  useRefreshAuthStatus,
  useStateInvalidationSubscription,
} from "./state.js";

type ConfirmTarget = { kind: "delete" | "cleanup"; profile: ProfileDto };

export function ProfilesSettingsScreen({ theme, layout, navigation, pluginHost }: PluginSurfaceProps & HostProps) {
  const state = useAccountProfilesState();
  useStateInvalidationSubscription(pluginHost);
  const auth = useAuthStatus();
  const refreshAuth = useRefreshAuthStatus();
  const updateProfile = useProfileMutation(updateProfileRpc);
  const deleteProfile = useProfileMutation(deleteProfileRpc);
  const cleanupProfile = useProfileMutation(cleanupProfileRpc);
  const retryPrepare = useProfileMutation(prepareProfileRpc);
  const toast = useToast();
  const [modal, setModal] = useState<ProfileModalTarget | null>(null);
  const [confirm, setConfirm] = useState<ConfirmTarget | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [pendingHostDefault, setPendingHostDefault] = useState<string | null>(null);
  const [hostDefaultError, setHostDefaultError] = useState<string | null>(null);
  const nextKey = useRef(1);

  if (state.isPending) return <Loading />;
  if (state.error !== null && state.data === undefined) {
    return (
      <View style={{ gap: 12 }}>
        <SettingsCard>
          <CardRow>
            <ErrorText message={errorMessage(state.error, "Could not load account profiles.")} theme={theme} />
          </CardRow>
        </SettingsCard>
      </View>
    );
  }

  const profiles = state.data?.profiles ?? [];
  const warnings = state.data?.warnings ?? [];
  const duplicates = auth.data?.duplicateWarnings ?? [];
  const hostDefault = profiles.find((profile) => profile.usesHostDefaults) ?? null;
  const defaultProfile = profiles.find((profile) => profile.isDefault) ?? null;
  const nameOf = (profileId: string) => profiles.find((profile) => profile.id === profileId)?.name ?? profileId;

  const report = (cause: unknown, fallback: string) => toast.error(errorMessage(cause, fallback));

  // Choosing in the dropdown only records the choice; the confirmation dialog applies it.
  const setHostDefault = (value: string) => {
    if (value === NONE_VALUE && hostDefault === null) return;
    if (hostDefault?.id === value) return;
    setHostDefaultError(null);
    setPendingHostDefault(value);
  };

  const pendingHostTarget =
    pendingHostDefault === null || pendingHostDefault === NONE_VALUE
      ? null
      : (profiles.find((profile) => profile.id === pendingHostDefault) ?? null);
  const pendingHostMissing =
    pendingHostDefault !== null && pendingHostDefault !== NONE_VALUE && pendingHostTarget === null;
  const pendingHostDescription =
    pendingHostDefault === null || pendingHostMissing
      ? null
      : describeHostLoginsChange(hostDefault, pendingHostDefault === NONE_VALUE ? null : pendingHostTarget);

  const runHostDefaultConfirm = async () => {
    if (pendingHostDefault === null || pendingHostMissing) return;
    setHostDefaultError(null);
    try {
      if (pendingHostDefault === NONE_VALUE) {
        if (hostDefault === null) return;
        await updateProfile.mutateAsync({ id: hostDefault.id, usesHostDefaults: false });
        setPendingHostDefault(null);
        toast.show("All profiles now use isolated folders.");
      } else {
        const target = pendingHostTarget;
        await updateProfile.mutateAsync({ id: pendingHostDefault, usesHostDefaults: true });
        setPendingHostDefault(null);
        toast.show(`${target?.name ?? pendingHostDefault} now uses your existing CLI logins.`);
      }
    } catch (cause) {
      setHostDefaultError(errorMessage(cause, "Could not update existing CLI logins."));
    }
  };

  const setFallbackProfile = (value: string) => {
    if (defaultProfile?.id === value) return;
    const target = profiles.find((profile) => profile.id === value);
    updateProfile.mutate(
      { id: value, isDefault: true },
      {
        onSuccess: () => toast.show(`${target?.name ?? value} is now the default profile.`),
        onError: (cause) => report(cause, "Could not change the default profile."),
      },
    );
  };

  // Delete removes the profile; Reset data wipes isolated sign-ins/history while keeping the profile and its rules.
  const runConfirm = async () => {
    if (confirm === null) return;
    setConfirmError(null);
    const { kind, profile } = confirm;
    try {
      if (kind === "delete") await deleteProfile.mutateAsync({ id: profile.id });
      else await cleanupProfile.mutateAsync({ id: profile.id });
    } catch (cause) {
      setConfirmError(
        errorMessage(
          cause,
          kind === "delete" ? `Could not delete ${profile.name}.` : `Could not reset data for ${profile.name}.`,
        ),
      );
      return;
    }
    toast.show(
      kind === "delete"
        ? `Deleted ${profile.name}.`
        : `Reset ${profile.name}.`,
    );
    setConfirm(null);
  };

  const busy = deleteProfile.isPending || cleanupProfile.isPending;
  const warningLines = [
    ...warnings.map((warning) => warning.message),
    ...duplicates.map(
      (warning) =>
        `${warning.profileIds.map(nameOf).join(" and ")} use the same ${PROVIDER_DISPLAY_NAMES[warning.providerId]} account (${warning.accountLabel}), so they share its limits.`,
    ),
  ];

  return (
    <View style={{ gap: layout.compact ? 16 : 20 }}>
      <SuggestedRules theme={theme} />
      <WarningBanner lines={warningLines} theme={theme} />

      {profiles.length > 0 ? (
        <SettingsSection title="Defaults">
          <SettingsCard>
            <SettingsSelect
              label="Existing CLI logins"
              hint="The profile that uses ~/.claude, ~/.codex, and ~/.gemini/antigravity-cli."
              value={hostDefault?.id ?? NONE_VALUE}
              options={[
                ...profiles.map((profile) => ({ label: profile.name, value: profile.id })),
                { label: "None — all isolated", value: NONE_VALUE },
              ]}
              onValueChange={setHostDefault}
            />
            <SettingsSelect
              label="Default profile"
              hint="Used when no assignment, rule, or composer choice applies."
              value={defaultProfile?.id ?? profiles[0]?.id ?? ""}
              options={profiles.map((profile) => ({ label: profile.name, value: profile.id }))}
              onValueChange={setFallbackProfile}
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title="Profiles"
        info="Each profile has its own sign-ins, chat history, and CLI settings."
        trailing={
          <HeaderActions>
            <Button
              label={refreshAuth.isPending ? "Refreshing…" : "Refresh status"}
              icon="RefreshCw"
              size="sm"
              theme={theme}
              disabled={refreshAuth.isPending}
              onPress={() =>
                refreshAuth.mutate(undefined, {
                  onError: (cause) => report(cause, "Could not refresh sign-in status."),
                })
              }
            />
            <Button
              label="New profile"
              icon="Plus"
              size="sm"
              theme={theme}
              variant="primary"
              onPress={() => setModal({ profile: null, key: nextKey.current++ })}
            />
          </HeaderActions>
        }
      >
        {profiles.length === 0 ? (
          <SettingsCard>
            <CardRow>
              <Muted theme={theme}>No profiles yet.</Muted>
            </CardRow>
          </SettingsCard>
        ) : (
          <View style={{ gap: 12 }}>
            {profiles.map((profile) => (
              <ProfileCard
                key={profile.id}
                profile={profile}
                statuses={auth.data?.byProfile[profile.id]}
                accountChanges={auth.data?.accountChanges ?? []}
                theme={theme}
                compact={layout.compact}
                navigation={navigation}
                retrying={retryPrepare.isPending}
                onEdit={() => setModal({ profile, key: nextKey.current++ })}
                onDelete={() => {
                  setConfirmError(null);
                  setConfirm({ kind: "delete", profile });
                }}
                onCleanup={() => {
                  setConfirmError(null);
                  setConfirm({ kind: "cleanup", profile });
                }}
                onRetry={() =>
                  retryPrepare.mutate(
                    { id: profile.id },
                    { onError: (cause) => report(cause, `Could not set up ${profile.name}.`) },
                  )
                }
              />
            ))}
          </View>
        )}
      </SettingsSection>

      <ProfileModal target={modal} theme={theme} onClose={() => setModal(null)} />

      <Modal
        title={
          confirm === null
            ? ""
            : confirm.kind === "cleanup"
              ? `Reset data for ${confirm.profile.name}?`
              : `Delete ${confirm.profile.name}?`
        }
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setConfirm(null);
        }}
      >
        <Modal.Content>
          {confirm === null ? null : (
            <View style={{ gap: 14 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, lineHeight: 20 }}>
                {confirm.kind === "cleanup"
                  ? "Deletes this profile's sign-ins and all its chat history, including archived chats. Its name, color, routing rules, and shared MCP servers stay."
                  : "Also removes its routing rules and project assignments. Its archived chats will not reopen. Its folders and sign-ins stay on disk."}
              </Text>
              <ErrorText message={profileRemoveBlockReason(confirm.profile, confirm.profile.pinnedAgentCount)} theme={theme} />
              <ErrorText message={confirmError} theme={theme} />
              <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
                <Button label="Cancel" theme={theme} onPress={() => setConfirm(null)} disabled={busy} />
                <Button
                  label={
                    confirm.kind === "cleanup"
                      ? busy
                        ? "Resetting…"
                        : "Reset data"
                      : busy
                        ? "Deleting…"
                        : "Delete profile"
                  }
                  theme={theme}
                  variant="danger"
                  onPress={runConfirm}
                  disabled={busy || profileRemoveBlockReason(confirm.profile, confirm.profile.pinnedAgentCount) !== null}
                />
              </View>
            </View>
          )}
        </Modal.Content>
      </Modal>

      <Modal
        title={pendingHostDescription?.title ?? (pendingHostMissing ? "Profile no longer exists" : "")}
        open={pendingHostDefault !== null}
        onOpenChange={(open) => {
          if (!open && !updateProfile.isPending) setPendingHostDefault(null);
        }}
      >
        <Modal.Content>
          <View style={{ gap: 14 }}>
            {pendingHostMissing ? (
              <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, lineHeight: 20 }}>
                That profile no longer exists. Pick another one.
              </Text>
            ) : pendingHostDescription === null ? (
              <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, lineHeight: 20 }}>
                This change has already been applied.
              </Text>
            ) : (
              pendingHostDescription?.lines.map((line) => (
                <Text key={line} style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, lineHeight: 20 }}>
                  {line}
                </Text>
              ))
            )}
            <ErrorText message={hostDefaultError} theme={theme} />
            <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
              <Button
                label="Cancel"
                theme={theme}
                onPress={() => setPendingHostDefault(null)}
                disabled={updateProfile.isPending}
              />
              <Button
                label={
                  updateProfile.isPending
                    ? "Saving…"
                    : (pendingHostDescription?.confirmLabel ?? "Confirm")
                }
                theme={theme}
                variant={pendingHostDescription?.destructive === true ? "danger" : "primary"}
                onPress={() => void runHostDefaultConfirm()}
                disabled={updateProfile.isPending || pendingHostMissing || pendingHostDescription === null}
              />
            </View>
          </View>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function ProfileCard({
  profile,
  statuses,
  accountChanges,
  theme,
  compact,
  navigation,
  retrying,
  onEdit,
  onDelete,
  onCleanup,
  onRetry,
}: {
  profile: ProfileDto;
  statuses: ProviderStatusMap | undefined;
  accountChanges: readonly AccountChange[];
  theme: PluginTheme;
  compact: boolean;
  navigation: PluginSurfaceProps["navigation"];
  retrying: boolean;
  onEdit(): void;
  onDelete(): void;
  onCleanup(): void;
  onRetry(): void;
}) {
  const [foldersOpen, setFoldersOpen] = useState(false);
  const sz = sizes(theme);
  const blockReason = profileRemoveBlockReason(profile, profile.pinnedAgentCount);
  const folders = formatFolderSummary(profile.resolvedPaths);
  const showId = profile.id !== slugifyProfileName(profile.name);

  return (
    <SettingsCard>
      <CardRow vertical={14} gap={10}>
        <View
          style={{
            flexDirection: compact ? "column" : "row",
            alignItems: compact ? "stretch" : "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View style={{ flex: compact ? undefined : 1, gap: 6, minWidth: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <ColorDot color={profile.color} theme={theme} size={10} />
              <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>
                {profile.name}
              </Text>
              {showId ? <Muted theme={theme}>{profile.id}</Muted> : null}
              {profile.isDefault ? <Badge label="Default" theme={theme} tone="success" /> : null}
              {profile.usesHostDefaults ? <Badge label="Existing CLI logins" theme={theme} /> : null}
              {profile.pinnedAgentCount > 0 ? (
                <Badge
                  label={`${profile.pinnedAgentCount} ${profile.pinnedAgentCount === 1 ? "chat" : "chats"}`}
                  theme={theme}
                />
              ) : null}
              {profile.preparedError === null ? null : <Badge label="Setup failed" theme={theme} tone="danger" />}
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap", flexShrink: 0 }}>
            <Button label="Edit" size="sm" theme={theme} onPress={onEdit} />
            {profile.usesHostDefaults ? null : (
              <Button
                label="Reset data"
                size="sm"
                variant="subtle"
                theme={theme}
                disabled={blockReason !== null}
                accessibilityLabel={blockReason ?? `Reset data for ${profile.name}`}
                onPress={onCleanup}
              />
            )}
            <Button
              label="Delete"
              size="sm"
              variant="subtle"
              theme={theme}
              disabled={blockReason !== null}
              accessibilityLabel={blockReason ?? `Delete ${profile.name}`}
              onPress={onDelete}
            />
          </View>
        </View>
      </CardRow>

      {profile.preparedError === null ? null : (
        <CardRow vertical={12} gap={8}>
          <ErrorText message={profile.preparedError} theme={theme} />
          <Button label="Retry setup" size="sm" theme={theme} onPress={onRetry} disabled={retrying} />
        </CardRow>
      )}

      {MANAGED_PROVIDERS.map((providerId) => (
        <ProviderRow
          key={providerId}
          profile={profile}
          providerId={providerId}
          status={statuses?.[providerId]}
          changedFrom={changedAccountFrom(accountChanges, profile.id, providerId)}
          theme={theme}
          compact={compact}
          navigation={navigation}
        />
      ))}

      <CardRow vertical={10} gap={8}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: foldersOpen }}
          onPress={() => setFoldersOpen((open) => !open)}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
            <Icon
              name={foldersOpen ? "ChevronDown" : "ChevronRight"}
              size={14}
              color={theme.colors.foregroundMuted}
            />
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontWeight: "500" }}>
              Folders
            </Text>
            {foldersOpen ? null : (
              <Text
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, flex: 1 }}
              >
                {formatFoldersPreview(profile)}
              </Text>
            )}
          </View>
        </Pressable>

        {foldersOpen ? (
          folders.length === 0 ? (
            <Muted theme={theme}>Not created yet.</Muted>
          ) : (
            <View style={{ gap: 6, paddingLeft: 20 }}>
              {folders.map((folder) => (
                <View key={folder.label} style={{ gap: 1 }}>
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontWeight: "500" }}>
                    {folder.label}
                  </Text>
                  <Text selectable style={{ color: theme.colors.foreground, fontSize: sz.sm }}>
                    {folder.path}
                  </Text>
                </View>
              ))}
            </View>
          )
        ) : null}
      </CardRow>
    </SettingsCard>
  );
}

function ProviderRow({
  profile,
  providerId,
  status,
  changedFrom,
  theme,
  compact,
  navigation,
}: {
  profile: ProfileDto;
  providerId: ManagedProviderId;
  status: ProviderAuthStatus | undefined;
  changedFrom: string | null;
  theme: PluginTheme;
  compact: boolean;
  navigation: PluginSurfaceProps["navigation"];
}) {
  const toast = useToast();
  const paseo = usePaseo();
  const loginCommand = useRpc(getLoginCommandRpc);
  const openTerminal = useRpc(openLoginTerminalRpc);
  const acceptAccount = useProfileMutation(acceptAccountRpc);
  const [busy, setBusy] = useState(false);
  const name = PROVIDER_DISPLAY_NAMES[providerId];
  const detail = status === undefined ? null : formatAuthDetail(status);
  const sz = sizes(theme);

  const copyLogin = async () => {
    setBusy(true);
    try {
      const { commandPreview } = await loginCommand({ profileId: profile.id, providerId });
      await copyText(commandPreview);
      toast.show(`Copied the ${name} sign-in command.`);
    } catch (cause) {
      toast.error(errorMessage(cause, "Could not copy the sign-in command."));
    } finally {
      setBusy(false);
    }
  };

  const openLoginTerminal = async () => {
    setBusy(true);
    try {
      const page = await paseo.workspaces.list({ page: { limit: 1 } });
      const workspace = page.entries[0];
      if (workspace === undefined) {
        toast.show(`No workspace found. Copy the command and run it in a terminal.`);
        return;
      }
      await openTerminal({ profileId: profile.id, providerId, workspaceId: workspace.id });
      toast.show(`Opened a sign-in terminal in ${workspace.name}.`);
      navigation?.openWorkspace({ workspaceId: workspace.id });
    } catch (cause) {
      toast.error(errorMessage(cause, "Could not open a sign-in terminal."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <CardRow vertical={12} gap={8}>
      <View
        style={{
          flexDirection: compact ? "column" : "row",
          alignItems: compact ? "stretch" : "center",
          justifyContent: "space-between",
          gap: compact ? 10 : 12,
        }}
      >
        <View style={{ flex: compact ? undefined : 1, minWidth: 0, gap: 4 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <ProviderIcon provider={providerId} size={16} color={theme.colors.foreground} />
            <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>{name}</Text>
            {status === undefined ? null : (
              <Badge label={formatAuthStatus(status.status)} tone={authStatusTone(status.status)} theme={theme} />
            )}
          </View>
          {detail === null ? null : (
            <Text
              numberOfLines={2}
              style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: 16, paddingLeft: 24 }}
            >
              {detail}
            </Text>
          )}
          {changedFrom === null ? null : (
            <View style={{ paddingLeft: 24 }}>
              <AccountChangeLine
                from={changedFrom}
                theme={theme}
                onAccept={() =>
                  acceptAccount.mutate(
                    { profileId: profile.id, providerId },
                    { onError: (cause) => toast.error(errorMessage(cause, "Could not accept the new account.")) },
                  )
                }
              />
            </View>
          )}
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            flexShrink: 0,
            paddingLeft: compact ? 24 : 0,
          }}
        >
          <Button
            label="Copy command"
            size="sm"
            variant="subtle"
            theme={theme}
            accessibilityLabel={`Copy sign-in command for ${name} as ${profile.name}`}
            disabled={busy}
            onPress={copyLogin}
          />
          <Button
            label={status?.status === "authenticated" ? "Sign in again" : "Sign in"}
            size="sm"
            variant="secondary"
            theme={theme}
            accessibilityLabel={`Open a terminal to sign in to ${name} as ${profile.name}`}
            disabled={busy}
            onPress={openLoginTerminal}
          />
        </View>
      </View>
    </CardRow>
  );
}
