import type { SettingsState } from "@getpaseo/plugin/client";
import { Icon, Modal, ProviderIcon, ScrollView, SettingsCard, TextInput } from "@getpaseo/plugin/client/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ProviderRule, rulesSettings } from "../shared/rules.js";
import { Button, ErrorRow, RadioRow, type PluginTheme, sizes } from "./parts.js";
import {
  type DraftMode,
  dialogRepos,
  draftToRule,
  matchRepos,
  type ProviderRow,
  repoHost,
  repoPath,
  ruleRepos,
  withProviderRule,
} from "./provider-rules.js";

/** A list row with 16px side padding, used by repository rows and the add row. */
function listRowStyle(theme: PluginTheme, compact: boolean, pressed: boolean) {
  return {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 12,
    minHeight: compact ? 44 : 40,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: pressed ? theme.colors.surface2 : "transparent",
  };
}

export function ProviderDialog({
  provider,
  rule,
  settings,
  projectRepos,
  theme,
  compact,
  onClose,
}: {
  provider: ProviderRow;
  rule: ProviderRule | undefined;
  settings: SettingsState<typeof rulesSettings.schema>;
  projectRepos: UseQueryResult<string[]>;
  theme: PluginTheme;
  compact: boolean;
  onClose(): void;
}) {
  const [mode, setMode] = useState<DraftMode>(rule?.mode ?? "all");
  const [selectedWhenOpened] = useState(() => ruleRepos(rule));
  const [selected, setSelected] = useState(selectedWhenOpened);
  const [added, setAdded] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);

  const sz = sizes(theme);
  const muted = theme.colors.foregroundMuted;
  const everywhere = mode === "all";
  const listed = dialogRepos(added, selectedWhenOpened, projectRepos.data ?? []);
  const { rows, addable } = matchRepos(listed, query);
  const ready = settings.status === "ready";
  const nothingSelected = selected.length === 0;

  const allowed = (repo: string) => mode === "all" || (mode === "only") === selected.includes(repo);

  const toggle = (repo: string) =>
    setSelected((current) =>
      current.includes(repo) ? current.filter((item) => item !== repo) : [...current, repo],
    );

  const addRepo = (repo: string) => {
    setAdded([...added, repo]);
    setSelected([...selected, repo]);
    setQuery("");
  };

  const save = async () => {
    if (settings.status !== "ready") return;
    setSaveFailed(false);
    const next = withProviderRule(settings.values, provider.id, draftToRule(mode, selected));
    const saved = await settings.save(next, settings.revision);
    if (saved) onClose();
    else setSaveFailed(true);
  };

  const reload = async () => {
    setSaveFailed(false);
    await settings.reload();
  };

  const labelStyle = { color: muted, fontSize: sz.sm };

  return (
    <Modal
      title={provider.name}
      icon={<ProviderIcon provider={provider.id} size={16} color={theme.colors.foreground} />}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
        <ScrollView
          style={{ flex: 1, minHeight: 0 }}
          contentContainerStyle={{ padding: 24, gap: 16 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={{ gap: 8 }}>
            <Text style={labelStyle}>Allowed in</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel="Allowed in">
              <SettingsCard>
                <RadioRow
                  title="All repositories"
                  checked={mode === "all"}
                  compact={compact}
                  theme={theme}
                  onPress={() => setMode("all")}
                />
                <RadioRow
                  title="Only selected repositories"
                  hint={
                    mode === "only" && nothingSelected
                      ? "No repositories selected. This provider is blocked everywhere."
                      : "Blocked everywhere else."
                  }
                  hintTone={mode === "only" && nothingSelected ? "warning" : "muted"}
                  checked={mode === "only"}
                  compact={compact}
                  theme={theme}
                  onPress={() => setMode("only")}
                />
                <RadioRow
                  title="All except selected repositories"
                  hint={
                    mode === "except" && nothingSelected
                      ? "No repositories selected. This provider is allowed everywhere."
                      : "Allowed everywhere else."
                  }
                  checked={mode === "except"}
                  compact={compact}
                  theme={theme}
                  onPress={() => setMode("except")}
                />
              </SettingsCard>
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={labelStyle}>Repositories</Text>
              {everywhere ? null : <Text style={{ color: muted, fontSize: sz.sm }}>{selected.length} selected</Text>}
            </View>
            <View style={{ opacity: everywhere ? 0.5 : 1 }}>
              <SettingsCard>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    minHeight: compact ? 44 : 40,
                    paddingHorizontal: 16,
                  }}
                >
                  <Icon name="Search" size={16} color={muted} />
                  <TextInput
                    value={query}
                    onChangeText={setQuery}
                    editable={!everywhere}
                    placeholder="Search, or paste a URL to add a repository"
                    placeholderTextColor={muted}
                    accessibilityLabel="Search repositories"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: sz.base, paddingVertical: 8 }}
                  />
                </View>

                {projectRepos.isPending ? (
                  <Text style={{ color: muted, fontSize: sz.sm, paddingHorizontal: 16, paddingVertical: 12 }}>
                    Loading repositories…
                  </Text>
                ) : null}

                {projectRepos.isError ? (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 12,
                      paddingHorizontal: 16,
                      paddingVertical: 12,
                    }}
                  >
                    <Text style={{ flex: 1, color: muted, fontSize: sz.sm, lineHeight: 18 }}>
                      Could not load your project repositories. You can still add one by its URL.
                    </Text>
                    <Button label="Retry" compact={compact} theme={theme} onPress={() => projectRepos.refetch()} />
                  </View>
                ) : null}

                {rows.map((repo) => (
                  <Pressable
                    key={repo}
                    accessibilityRole="checkbox"
                    accessibilityLabel={repo}
                    accessibilityState={{ checked: selected.includes(repo), disabled: everywhere }}
                    disabled={everywhere}
                    onPress={() => toggle(repo)}
                    style={({ pressed }) => listRowStyle(theme, compact, pressed)}
                  >
                    <Checkbox checked={selected.includes(repo)} theme={theme} />
                    <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: sz.base }}>
                      {repoPath(repo)} <Text style={{ color: muted, fontSize: sz.sm }}>{repoHost(repo)}</Text>
                    </Text>
                    <Text style={{ color: allowed(repo) ? muted : theme.colors.statusDanger, fontSize: sz.sm }}>
                      {allowed(repo) ? "Allowed" : "Blocked"}
                    </Text>
                  </Pressable>
                ))}

                {addable === null ? null : (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Add ${addable}`}
                    disabled={everywhere}
                    onPress={() => addRepo(addable)}
                    style={({ pressed }) => listRowStyle(theme, compact, pressed)}
                  >
                    <Icon name="Plus" size={16} color={theme.colors.foreground} />
                    <Text style={{ flex: 1, color: theme.colors.foreground, fontSize: sz.base }}>Add {addable}</Text>
                  </Pressable>
                )}

                {rows.length === 0 && addable === null && query.trim() !== "" ? (
                  <Text style={{ color: muted, fontSize: sz.sm, lineHeight: 18, paddingHorizontal: 16, paddingVertical: 12 }}>
                    No repositories match. To add one, paste its URL.
                  </Text>
                ) : null}

                <View
                  accessible
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    minHeight: compact ? 44 : 40,
                    paddingLeft: 44,
                    paddingRight: 16,
                    paddingVertical: 8,
                  }}
                >
                  <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: sz.base }}>
                    Any other repository <Text style={{ color: muted, fontSize: sz.sm }}>also folders with no Git remote</Text>
                  </Text>
                  <Text style={{ color: mode === "only" ? theme.colors.statusDanger : muted, fontSize: sz.sm }}>
                    {mode === "only" ? "Blocked" : "Allowed"}
                  </Text>
                </View>
              </SettingsCard>
            </View>
          </View>
        </ScrollView>

        <View
          style={{
            gap: 8,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            paddingHorizontal: 24,
            paddingVertical: 12,
          }}
        >
          {saveFailed && settings.saveError !== null ? (
            <ErrorRow
              message={`Could not save: ${settings.saveError}`}
              onReload={reload}
              compact={compact}
              theme={theme}
            />
          ) : null}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <Button label="Cancel" compact={compact} fill={compact} theme={theme} onPress={onClose} />
            <Button
              label="Save"
              variant="primary"
              compact={compact}
              fill={compact}
              theme={theme}
              disabled={!ready || settings.saving}
              onPress={save}
            />
          </View>
        </View>
      </Modal.Content>
    </Modal>
  );
}

function Checkbox({ checked, theme }: { checked: boolean; theme: PluginTheme }) {
  return (
    <View
      accessible={false}
      style={{
        width: 16,
        height: 16,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: checked ? theme.colors.accent : theme.colors.foregroundMuted,
        backgroundColor: checked ? theme.colors.accent : "transparent",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {checked ? <Icon name="Check" size={12} color={theme.colors.accentForeground} /> : null}
    </View>
  );
}
