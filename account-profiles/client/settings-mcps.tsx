import { type PluginSurfaceProps, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, Loading, Modal, ProviderIcon, SettingsCard, SettingsSection, SettingsSwitch, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text, View, Pressable } from "react-native";
import type { ManagedProviderId } from "../shared/providers.js";
import { allowMcpCredentialServerRpc, copyAntigravityMcpTokenRpc, getMcpLoginCommandRpc, openMcpLoginTerminalRpc, syncMcpRpc, updateSettingsRpc } from "../shared/rpc.js";
import type { McpServerStatus } from "../shared/types.js";
import { errorMessage } from "./helpers.js";
import type { HostProps } from "./host.js";
import { Badge, Button, CardRow, ColorDot, ErrorText, HeaderActions, Muted, sizes } from "./parts.js";
import { useAccountProfilesState, useMcpStatus, useProfileMutation, useRefreshMcpStatus, useStateInvalidationSubscription } from "./state.js";

const providers: ManagedProviderId[] = ["claude", "codex", "antigravity"];
const providerNames: Record<ManagedProviderId, string> = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" };

export function McpsSettingsScreen({ theme, layout, navigation, pluginHost }: PluginSurfaceProps & HostProps) {
  const state = useAccountProfilesState();
  const paseo = usePaseo();
  const openTerminal = useRpc(openMcpLoginTerminalRpc);
  const getLoginCommand = useRpc(getMcpLoginCommandRpc);
  const copyToken = useRpc(copyAntigravityMcpTokenRpc);
  useStateInvalidationSubscription(pluginHost);
  const status = useMcpStatus();
  const refresh = useRefreshMcpStatus();
  const update = useProfileMutation(updateSettingsRpc);
  const sync = useRpc(syncMcpRpc);
  const toast = useToast();
  const setAllowance = useProfileMutation(allowMcpCredentialServerRpc);
  const [pendingShare, setPendingShare] = useState<{ profileId: string; profileName: string; providerId: "claude" | "codex"; serverName: string; reasons: string[] } | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  if (state.isPending) return <Loading />;
  if (state.error && state.data === undefined) return <SettingsCard><CardRow><ErrorText theme={theme} message={errorMessage(state.error, "Could not load profiles.")} /></CardRow></SettingsCard>;
  const settings = state.data?.settings;
  const profiles = [...(state.data?.profiles ?? [])].sort((a, b) => Number(a.usesHostDefaults) - Number(b.usesHostDefaults));
  const sz = sizes(theme);
  const syncNow = async () => {
    setSyncing(true);
    try {
      const result = await sync(null);
      await refresh.mutateAsync(false);
      toast.show(`Synced ${result.syncedProfiles.length} isolated profile${result.syncedProfiles.length === 1 ? "" : "s"}.`);
    } catch (cause) {
      toast.error(errorMessage(cause, "Could not sync MCP servers."));
    } finally {
      setSyncing(false);
    }
  };
  const openLogin = async (profileId: string, providerId: ManagedProviderId, serverName: string) => {
    setBusy(`${profileId}:${providerId}:${serverName}`);
    try {
      const page = await paseo.workspaces.list({ page: { limit: 1 } });
      const workspace = page.entries[0];
      if (!workspace) { toast.show("No workspace found. Copy the command and run it in a terminal."); return; }
      await openTerminal({ profileId, providerId, serverName, workspaceId: workspace.id });
      toast.show(providerId === "antigravity" ? `Opened Antigravity terminal. Type /mcp, select ${serverName}, then press Refresh.` : "Sign-in terminal opened. Refresh MCP status after signing in.");
      navigation?.openWorkspace({ workspaceId: workspace.id });
    } catch (cause) { toast.error(errorMessage(cause, "Could not open MCP sign-in terminal.")); }
    finally { setBusy(null); }
  };
  const copyCommand = async (profileId: string, providerId: ManagedProviderId, serverName: string) => {
    try { const result = await getLoginCommand({ profileId, providerId, serverName }); await copyText(result.commandPreview); toast.show("Copied MCP sign-in command."); }
    catch (cause) { toast.error(errorMessage(cause, "Could not copy MCP sign-in command.")); }
  };
  const runShare = async () => {
    if (pendingShare === null) return;
    setShareError(null);
    try {
      await setAllowance.mutateAsync({ profileId: pendingShare.profileId, providerId: pendingShare.providerId, serverName: pendingShare.serverName, allowed: true });
      const { serverName, profileName } = pendingShare;
      setPendingShare(null);
      toast.show(`Now sharing ${serverName} with ${profileName}.`);
      await refresh.mutateAsync(false);
    } catch (cause) { setShareError(errorMessage(cause, "Could not share this server.")); }
  };
  const stopSharing = async (profileId: string, profileName: string, providerId: "claude" | "codex", serverName: string) => {
    try {
      await setAllowance.mutateAsync({ profileId, providerId, serverName, allowed: false });
      toast.show(`Stopped sharing ${serverName} with ${profileName}.`);
      await refresh.mutateAsync(false);
    } catch (cause) { toast.error(errorMessage(cause, "Could not stop sharing this server.")); }
  };
  const copySignIn = async (sourceProfileId: string, targetProfileId: string, serverName: string, sourceName: string) => {
    try { await copyToken({ sourceProfileId, targetProfileId, serverName }); toast.show(`Copied ${serverName} sign-in from ${sourceName}. Concurrent token refreshes may require signing in again.`); await refresh.mutateAsync(false); }
    catch (cause) { toast.error(errorMessage(cause, "Could not copy Antigravity MCP sign-in.")); }
  };
  const content = status.data?.byProfile ?? {};
  const profileNames = Object.fromEntries(profiles.map((profile) => [profile.id, profile.name]));
  return (<>
  <View style={{ gap: layout.compact ? 14 : 18 }}>
    <SettingsSection title="Sharing" info="Share host MCP definitions with isolated profiles and sync changes on demand." trailing={<HeaderActions><Button label={syncing ? "Syncing…" : "Sync now"} icon="RefreshCw" size="sm" theme={theme} disabled={syncing || refresh.isPending} onPress={syncNow} /></HeaderActions>}>
      <SettingsCard>
        <SettingsSwitch label="Share MCP servers with isolated profiles" hint="Copies servers from ~/.claude.json and ~/.codex/config.toml when a chat starts. Servers with a key or password in their settings are left out unless you share them below. Turning this off removes copied servers; ones you added to a profile stay." value={settings?.shareMcpServers ?? true} disabled={!settings} onValueChange={(value) => update.mutate({ shareMcpServers: value }, { onError: (e) => toast.error(errorMessage(e, "Could not save setting.")) })} />
        <SettingsSwitch label="Share MCP sign-ins (Codex only)" hint="Uses the OS keyring or Keychain instead of per-profile file storage. Concurrent refreshes can require signing in again; existing file-mode tokens need one more sign-in." value={settings?.shareCodexMcpSignIns ?? false} disabled={!settings} onValueChange={(value) => update.mutate({ shareCodexMcpSignIns: value }, { onError: (e) => toast.error(errorMessage(e, "Could not save setting.")) })} />
        <CardRow><Muted theme={theme}>Servers that read a key from an environment variable are copied and use that key in every profile.</Muted></CardRow>
      </SettingsCard>
    </SettingsSection>
    <SettingsSection title="Servers & sign-ins" trailing={<HeaderActions><Button label={refresh.isPending ? "Refreshing…" : "Refresh"} icon="RefreshCw" size="sm" theme={theme} disabled={refresh.isPending || syncing} onPress={() => refresh.mutate(false, { onError: (e) => toast.error(errorMessage(e, "Could not refresh MCP status.")) })} /></HeaderActions>}>
      {status.isPending ? <SettingsCard><CardRow><Loading /></CardRow></SettingsCard> : profiles.map((profile) => {
        const providerStatus = content[profile.id];
        const all = providers.flatMap((provider) => providerStatus?.[provider]?.servers.map((server) => ({ provider, server })) ?? []);
        const needs = all.filter(({ server }) => server.status === "needs_auth").length;
        const errors = all.filter(({ server }) => server.status === "error").length;
        const summary = needs ? <Badge label={`${needs} need sign-in`} tone="warning" theme={theme} /> : errors ? <Badge label={`${errors} failed`} tone="danger" theme={theme} /> : <Badge label="All ready" tone="success" theme={theme} />;
        return <SettingsCard key={profile.id}><CardRow vertical={12} gap={12}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}><ColorDot color={profile.color} theme={theme} /><Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>{profile.name}</Text>{profile.usesHostDefaults ? <Badge label="Existing CLI logins" theme={theme} /> : null}{summary}</View>
          {providers.map((provider) => {
            const providerData = providerStatus?.[provider];
            const servers = providerData?.servers ?? [];
            const actionable = servers.filter((server) => server.status === "needs_auth" || server.status === "error");
            const ready = servers.filter((server) => !actionable.includes(server));
            const key = `${profile.id}:${provider}`;
            const isOpen = expanded[key] ?? false;
            return <View key={provider} style={{ gap: 8, paddingTop: 4 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}><ProviderIcon provider={provider} size={15} color={theme.colors.foreground} /><Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>{providerNames[provider]}</Text>{providerData?.status === "not_installed" ? <Badge label="Not installed" theme={theme} /> : null}{providerData?.status === "error" ? <Badge label="Status unavailable" tone="danger" theme={theme} /> : null}</View>
              {provider === "antigravity" ? <Muted theme={theme}>Every profile shares one Antigravity MCP config (~/.gemini/config), including any keys in it. Sign-ins stay per profile: sign in with agy (type /mcp), or copy one from another profile.</Muted> : null}
              {(provider === "claude" || provider === "codex") ? (providerData?.credentialServers ?? []).map((cred) => (
                <View key={cred.name} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", paddingLeft: 22 }}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap" }}><Text style={{ color: theme.colors.foreground, fontSize: sz.sm }}>{cred.name}</Text><Badge label={cred.allowed ? "Shared with key" : "Not shared"} tone={cred.allowed ? "warning" : undefined} theme={theme} /></View>
                    <Muted theme={theme}>{cred.allowed ? `Uses the key in ${cred.reasons.join(", ")}.` : `Has a key in ${cred.reasons.join(", ")}.`}</Muted>
                  </View>
                  {cred.allowed
                    ? <Button label="Stop sharing" variant="secondary" size="sm" theme={theme} disabled={setAllowance.isPending} onPress={() => void stopSharing(profile.id, profile.name, provider, cred.name)} />
                    : <Button label={`Share with ${profile.name}`} variant="secondary" size="sm" theme={theme} onPress={() => { setShareError(null); setPendingShare({ profileId: profile.id, profileName: profile.name, providerId: provider, serverName: cred.name, reasons: cred.reasons }); }} />}
                </View>
              )) : null}
              {actionable.map((server) => <ServerRow key={server.name} profileId={profile.id} provider={provider} server={server} theme={theme} profileNames={profileNames} busy={busy === `${profile.id}:${provider}:${server.name}`} forceActions onCopy={copyCommand} onLogin={openLogin} onCopyToken={copySignIn} />)}
              {ready.length ? <Pressable onPress={() => setExpanded((old) => ({ ...old, [key]: !isOpen }))} style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 4 }}><Icon name={isOpen ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foregroundMuted} /><Muted theme={theme}>{`${ready.length} ready / local`}</Muted></Pressable> : null}
              {isOpen ? ready.map((server) => <ServerRow key={server.name} profileId={profile.id} provider={provider} server={server} theme={theme} profileNames={profileNames} busy={busy === `${profile.id}:${provider}:${server.name}`} onCopy={copyCommand} onLogin={openLogin} onCopyToken={copySignIn} />) : null}
              {!servers.length && providerData?.status === "ok" ? <Muted theme={theme}>No MCP servers configured.</Muted> : null}
            </View>;
          })}
        </CardRow></SettingsCard>;
      })}
    </SettingsSection>
  </View>
  <Modal
    title={pendingShare === null ? "" : `Share ${pendingShare.serverName} with ${pendingShare.profileName}?`}
    open={pendingShare !== null}
    onOpenChange={(open) => {
      if (!open && !setAllowance.isPending) setPendingShare(null);
    }}
  >
    <Modal.Content>
      {pendingShare === null ? null : (
        <View style={{ gap: 14 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, lineHeight: 20 }}>
            {`Copies ${pendingShare.serverName} into ${pendingShare.profileName}, including the key in ${pendingShare.reasons.join(", ")}. ${pendingShare.profileName}'s ${providerNames[pendingShare.providerId]} chats will then use that key, which comes from ${pendingShare.providerId === "claude" ? "~/.claude.json" : "~/.codex/config.toml"}.`}
          </Text>
          <ErrorText message={shareError} theme={theme} />
          <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
            <Button label="Cancel" theme={theme} onPress={() => setPendingShare(null)} disabled={setAllowance.isPending} />
            <Button label={setAllowance.isPending ? "Sharing…" : "Share with key"} theme={theme} variant="primary" onPress={() => void runShare()} disabled={setAllowance.isPending} />
          </View>
        </View>
      )}
    </Modal.Content>
  </Modal>
  </>);
}

function statusLabel(status: McpServerStatus["status"]): string { return status === "needs_auth" ? "Needs sign-in" : status === "error" ? "Failed" : status === "connected" ? "Connected" : status === "signed_in" ? "Signed in" : status === "header_auth" ? "API key / header" : status === "local" ? "Local" : "Unknown"; }
function ServerRow({ profileId, provider, server, theme, busy, forceActions = false, profileNames, onCopy, onLogin, onCopyToken }: { profileId: string; provider: ManagedProviderId; server: McpServerStatus; theme: PluginSurfaceProps["theme"]; busy: boolean; forceActions?: boolean; profileNames: Record<string, string>; onCopy(profileId: string, provider: ManagedProviderId, name: string): Promise<void>; onLogin(profileId: string, provider: ManagedProviderId, name: string): Promise<void>; onCopyToken(sourceId: string, targetId: string, name: string, sourceName: string): Promise<void> }) {
  const sz = sizes(theme);
  const actionable = server.status === "needs_auth" || server.status === "error";
  const canLogin = server.canLogin && (forceActions || provider === "antigravity" || provider === "claude" || provider === "codex");
  return <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", paddingLeft: 22 }}>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 7, flexWrap: "wrap", flex: 1 }}><Text style={{ color: theme.colors.foreground, fontSize: sz.sm }}>{server.name}</Text><Muted theme={theme}>{server.transport.toUpperCase()}</Muted><Badge label={statusLabel(server.status)} tone={server.status === "error" ? "danger" : server.status === "needs_auth" ? "warning" : server.status === "connected" || server.status === "signed_in" ? "success" : "muted"} theme={theme} /></View>
    {canLogin ? <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}><Button label="Copy command" variant="subtle" size="sm" theme={theme} icon="Copy" onPress={() => onCopy(profileId, provider, server.name)} /><Button label={actionable ? "Sign in" : "Sign in again"} variant="secondary" size="sm" theme={theme} disabled={busy} onPress={() => onLogin(profileId, provider, server.name)} />{provider === "antigravity" ? server.copyFromProfileIds.map((id) => <Button key={id} label={`Copy from ${profileNames[id] ?? id}`} variant={server.status === "needs_auth" ? "secondary" : "subtle"} size="sm" theme={theme} onPress={() => onCopyToken(id, profileId, server.name, profileNames[id] ?? id)} />) : null}</View> : null}
  </View>;
}
