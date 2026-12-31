import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import {
  copyText,
  Loading,
  SettingsAction,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSwitch,
  Select,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { updateSettingsRpc } from "../shared/rpc.js";
import { errorMessage } from "./helpers.js";
import type { HostProps } from "./host.js";
import { Badge, CardRow, ErrorText, Muted, type PluginTheme, sizes } from "./parts.js";
import { useAccountProfilesState, useProfileMutation, useStateInvalidationSubscription } from "./state.js";

const REQUIRE_COMMAND = "paseo plugin require account-profiles";

export function DisplaySettingsScreen({ theme, layout, pluginHost }: PluginSurfaceProps & HostProps) {
  const state = useAccountProfilesState();
  useStateInvalidationSubscription(pluginHost);
  const updateSettings = useProfileMutation(updateSettingsRpc);
  const toast = useToast();

  if (state.isPending) return <Loading />;
  if (state.error !== null && state.data === undefined) {
    return (
      <SettingsCard>
        <CardRow>
          <ErrorText message={errorMessage(state.error, "Could not load display settings.")} theme={theme} />
        </CardRow>
      </SettingsCard>
    );
  }

  const settings = state.data?.settings;
  const host = state.data?.host ?? null;
  const sz = sizes(theme);

  const copyRequireCommand = async () => {
    try {
      await copyText(REQUIRE_COMMAND);
      toast.show("Copied require command.");
    } catch (cause) {
      toast.error(errorMessage(cause, "Could not copy command."));
    }
  };

  return (
    <View style={{ gap: layout.compact ? 16 : 20 }}>
      <SettingsSection
        title="Profile indicator"
        info="Where running chats show their profile."
      >
        <SettingsCard>
          <SettingsRow
            label="Placement"
            hint="Above can be grouped with other plugins' pills. Inside stays next to the model."
          >
            <Select
              title="Profile indicator placement"
              icon="Users"
              value={settings?.composerProfilePlacement ?? "above"}
              options={[
                { value: "above", label: "Above the composer" },
                { value: "inside", label: "Inside the composer" },
              ]}
              disabled={settings === undefined}
              onValueChange={({ value }) =>
                updateSettings.mutate(
                  { composerProfilePlacement: value === "inside" ? "inside" : "above" },
                  {
                    onError: (cause) => toast.error(errorMessage(cause, "Could not save setting.")),
                  },
                )
              }
            />
          </SettingsRow>
          <SettingsSwitch
            label="Show the default profile"
            hint="When off, the pill and sidebar badge hide the default profile unless its setup failed."
            value={settings?.showDefaultPill ?? false}
            disabled={settings === undefined}
            onValueChange={(value) =>
              updateSettings.mutate(
                { showDefaultPill: value },
                {
                  onError: (cause) => toast.error(errorMessage(cause, "Could not save setting.")),
                },
              )
            }
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Usage sidebar">
        <SettingsCard>
          <CardRow vertical={12} gap={6}>
            <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, lineHeight: 20 }}>
              Paseo&apos;s own cards cover your existing CLI logins. Every other signed-in profile gets its own cards.
            </Text>
            <Muted theme={theme}>Antigravity updates only when you press Refresh.</Muted>
          </CardRow>
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Diagnostics" info="Folders and CLIs found on the daemon host.">
        {host === null ? (
          <SettingsCard>
            <CardRow>
              <Muted theme={theme}>Available once Account Profiles has started.</Muted>
            </CardRow>
          </SettingsCard>
        ) : (
          <SettingsCard>
            <SettingsRow label="Home folder">
              <Text selectable style={{ color: theme.colors.foreground, fontSize: sz.sm }}>
                {host.homeDir}
              </Text>
            </SettingsRow>
            <SettingsRow
              label="Wrapper folder"
              hint="Used to start isolated Antigravity chats."
            >
              <Text selectable style={{ color: theme.colors.foreground, fontSize: sz.sm }}>
                {host.shimBinDir}
              </Text>
            </SettingsRow>
            <SettingsRow label="Claude Code CLI" hint="claude on PATH">
              <CliBadge found={host.cliAvailability.claude} theme={theme} />
            </SettingsRow>
            <SettingsRow label="Codex CLI" hint="codex on PATH">
              <CliBadge found={host.cliAvailability.codex} theme={theme} />
            </SettingsRow>
            <SettingsRow label="Antigravity CLI" hint="agy on PATH">
              <CliBadge found={host.cliAvailability.antigravity} theme={theme} />
            </SettingsRow>
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsSection
        title="Strict mode"
        info="Keeps chats from opening on the wrong account if this plugin stops."
      >
        <SettingsCard>
          <SettingsAction
            label="Require Account Profiles"
            hint={`Run "${REQUIRE_COMMAND}" on the daemon host. If the plugin crashes, the daemon then stops too.`}
            actionLabel="Copy command"
            onPress={copyRequireCommand}
          />
        </SettingsCard>
      </SettingsSection>
    </View>
  );
}

function CliBadge({ found, theme }: { found: boolean; theme: PluginTheme }) {
  return found ? (
    <Badge label="Found" theme={theme} tone="success" />
  ) : (
    <Badge label="Missing" theme={theme} tone="warning" />
  );
}
