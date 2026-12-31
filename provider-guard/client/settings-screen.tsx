import { type PluginSurfaceProps, usePaseo, useRpc, useSettings } from "@getpaseo/plugin/client";
import { Icon, Modal, ProviderIcon, SettingsCard, SettingsSection } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { listReposRpc } from "../shared/rpc.js";
import { type Rules, rulesSettings } from "../shared/rules.js";
import { Banner, Button, DialogFooter, ErrorRow, RadioRow } from "./parts.js";
import { ProviderDialog } from "./provider-dialog.js";
import { type ProviderRow, providerRows, type SummarySegment, ruleSummary } from "./provider-rules.js";
import { type PluginTheme, sizes } from "./theme.js";

const APPLIES_OPTIONS: { value: Rules["appliesTo"]; title: string; hint: string }[] = [
  {
    value: "agent-started",
    title: "Agents started by other agents",
    hint: "Detached agents are not limited, because Paseo cannot tell who started them.",
  },
  {
    value: "every-new-agent",
    title: "Every new agent, including mine",
    hint: "Detached agents too. Agents that already exist can still be reopened.",
  },
];

export function ProviderGuardSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(rulesSettings);
  const paseo = usePaseo();
  const listRepos = useRpc(listReposRpc);
  const [editing, setEditing] = useState<ProviderRow | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetFailed, setResetFailed] = useState(false);
  const [appliesFailed, setAppliesFailed] = useState(false);

  const providers = useQuery({
    queryKey: ["provider-guard", "providers"],
    queryFn: () => paseo.providers.snapshot(),
    refetchInterval: (query) =>
      query.state.data?.entries.some((entry) => entry.status === "loading") ? 1000 : false,
  });
  const projectRepos = useQuery({
    queryKey: ["provider-guard", "repos"],
    queryFn: async () => (await listRepos({})).repos,
  });

  const sz = sizes(theme);
  const compact = layout.compact;
  const muted = theme.colors.foregroundMuted;
  const savedRules: Rules["providers"] = settings.status === "ready" ? settings.values.providers : {};
  const entries = providers.data?.entries ?? [];
  const rows = providerRows(entries, savedRules);
  const loading = settings.status === "loading" || providers.isPending;

  const setAppliesTo = async (appliesTo: Rules["appliesTo"]) => {
    if (settings.status !== "ready") return;
    setAppliesFailed(false);
    const saved = await settings.save({ ...settings.values, appliesTo }, settings.revision);
    if (!saved) setAppliesFailed(true);
  };

  const resetRules = async () => {
    const reset = await settings.reset();
    if (reset) setResetOpen(false);
    else setResetFailed(true);
  };

  const reloadRules = async () => {
    setAppliesFailed(false);
    setResetFailed(false);
    await settings.reload();
  };

  // A SettingsSection adds 24px below itself, so the gap only makes up the rest of the design's space.
  return (
    <View style={{ gap: compact ? 8 : 12 }}>
      {settings.status === "error" ? (
        <Banner
          title="The rules could not be loaded"
          detail={settings.error}
          action={<Button label="Retry" small compact={compact} theme={theme} onPress={() => settings.reload()} />}
          compact={compact}
          theme={theme}
        />
      ) : null}

      {settings.status === "invalid" ? (
        <Banner
          title="The saved rules cannot be read"
          detail="Until this is fixed, agents cannot start other agents on this host. Reset the rules to remove all limits."
          action={
            <Button
              label="Reset rules"
              small
              compact={compact}
              theme={theme}
              onPress={() => {
                setResetFailed(false);
                setResetOpen(true);
              }}
            />
          }
          compact={compact}
          theme={theme}
        />
      ) : null}

      {settings.status === "error" ? null : (
        <SettingsSection
          title="Providers"
          info="An agent that tries to start a blocked provider is told to use a different one. Agents that already exist can still be reopened."
        >
          {settings.status === "ready" && Object.keys(savedRules).length === 0 ? (
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: sz.base,
                lineHeight: sz.baseLine,
                marginHorizontal: 4,
              }}
            >
              No limits yet. Every provider is allowed in all repositories. Choose one to change that.
            </Text>
          ) : null}
          <SettingsCard>
            {loading ? <Text style={{ color: muted, fontSize: sz.sm, padding: 16 }}>Loading…</Text> : null}
            {loading || !providers.isError ? null : (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 16 }}>
                <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: sz.base }}>
                  Could not load the providers.
                </Text>
                <Button label="Retry" small compact={compact} theme={theme} onPress={() => providers.refetch()} />
              </View>
            )}
            {loading
              ? null
              : rows.map((row) => (
                  <ProviderRowButton
                    key={row.id}
                    row={row}
                    disabled={settings.status !== "ready"}
                    segments={
                      settings.status === "ready"
                        ? ruleSummary(savedRules[row.id], projectRepos.data ?? [])
                        : [{ text: "Cannot be read", tone: "muted" }]
                    }
                    theme={theme}
                    onPress={() => setEditing(row)}
                  />
                ))}
          </SettingsCard>
        </SettingsSection>
      )}

      {settings.status === "ready" || settings.status === "invalid" ? (
        <SettingsSection title="Applies to">
          <View accessibilityRole="radiogroup" accessibilityLabel="Applies to">
            <SettingsCard>
              {APPLIES_OPTIONS.map((option) => (
                <RadioRow
                  key={option.value}
                  title={option.title}
                  hint={option.hint}
                  checked={settings.status === "ready" && settings.values.appliesTo === option.value}
                  disabled={settings.status !== "ready" || settings.saving}
                  theme={theme}
                  onPress={() => {
                    void setAppliesTo(option.value);
                  }}
                />
              ))}
            </SettingsCard>
          </View>
          {appliesFailed && settings.saveError !== null ? (
            <ErrorRow
              message={`Could not save: ${settings.saveError}`}
              onReload={reloadRules}
              compact={compact}
              theme={theme}
            />
          ) : null}
        </SettingsSection>
      ) : null}

      {editing === null ? null : (
        <ProviderDialog
          provider={editing}
          rule={savedRules[editing.id]}
          settings={settings}
          projectRepos={projectRepos}
          theme={theme}
          compact={compact}
          onClose={() => setEditing(null)}
        />
      )}

      <Modal
        title="Reset rules?"
        open={resetOpen}
        onOpenChange={(open) => {
          if (!open) setResetOpen(false);
        }}
      >
        <Modal.Content contentContainerStyle={{ flexGrow: 1, padding: 0, gap: 0 }}>
          <View style={{ flexGrow: 1, padding: 24 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.baseLine }}>
              This removes all limits. Every provider will be allowed in all repositories.
            </Text>
          </View>
          <DialogFooter
            compact={compact}
            theme={theme}
            error={
              resetFailed && settings.saveError !== null ? (
                <ErrorRow message={settings.saveError} onReload={reloadRules} compact={compact} theme={theme} />
              ) : null
            }
          >
            <Button
              label="Cancel"
              variant="ghost"
              compact={compact}
              fill={compact}
              theme={theme}
              onPress={() => setResetOpen(false)}
            />
            <Button
              label="Reset rules"
              variant="danger"
              compact={compact}
              fill={compact}
              theme={theme}
              disabled={settings.saving}
              onPress={resetRules}
            />
          </DialogFooter>
        </Modal.Content>
      </Modal>
    </View>
  );
}

function ProviderRowButton({
  row,
  disabled,
  segments,
  theme,
  onPress,
}: {
  row: ProviderRow;
  disabled: boolean;
  segments: SummarySegment[];
  theme: PluginTheme;
  onPress(): void;
}) {
  const sz = sizes(theme);
  const summary = segments.map((segment) => segment.text).join("");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${row.name}. ${summary}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 52,
        padding: 16,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <ProviderIcon provider={row.id} size={20} color={theme.colors.foreground} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.baseLine }}>{row.name}</Text>
        <Text style={{ fontSize: sz.sm, lineHeight: sz.smLine }}>
          {segments.map((segment, index) => (
            <Text
              key={index}
              style={{
                color:
                  segment.tone === "name"
                    ? theme.colors.foreground
                    : segment.tone === "blocked"
                      ? theme.colors.statusDanger
                      : theme.colors.foregroundMuted,
              }}
            >
              {segment.text}
            </Text>
          ))}
        </Text>
      </View>
      <Icon name="ChevronRight" size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}
