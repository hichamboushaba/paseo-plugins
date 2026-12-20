import { Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { ProfileDto, RoutingRuleDto, RoutingRuleKind } from "../shared/types.js";
import { errorMessage, parsePriority, validateRulePattern } from "./helpers.js";
import { Button, ColorDot, ErrorText, Muted, type PluginTheme, sizes } from "./parts.js";
import { useCreateRule, useUpdateRule } from "./state.js";

export interface RuleModalTarget {
  /** Null creates a rule. */
  rule: RoutingRuleDto | null;
  /** Changes each time the modal opens, so the form starts fresh. */
  key: number;
}

const KIND_OPTIONS: { value: RoutingRuleKind; label: string; hint: string; placeholder: string }[] = [
  {
    value: "path_prefix",
    label: "Folder path",
    hint: "Matches this folder and its subfolders.",
    placeholder: "~/DevProjects/Work",
  },
  {
    value: "git_remote",
    label: "Git remote",
    hint: "Matches the origin URL, such as github.com/acme/* or acme/.",
    placeholder: "github.com/acme/*",
  },
];

export function RuleModal({
  target,
  profiles,
  theme,
  onClose,
}: {
  target: RuleModalTarget | null;
  profiles: readonly ProfileDto[];
  theme: PluginTheme;
  onClose(): void;
}) {
  const title = target === null ? "" : target.rule === null ? "Add routing rule" : "Edit routing rule";
  return (
    <Modal
      title={title}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        {target === null ? null : (
          <RuleForm key={target.key} rule={target.rule} profiles={profiles} theme={theme} onClose={onClose} />
        )}
      </Modal.Content>
    </Modal>
  );
}

function RuleForm({
  rule,
  profiles,
  theme,
  onClose,
}: {
  rule: RoutingRuleDto | null;
  profiles: readonly ProfileDto[];
  theme: PluginTheme;
  onClose(): void;
}) {
  const createRule = useCreateRule();
  const updateRule = useUpdateRule();
  const [kind, setKind] = useState<RoutingRuleKind>(rule?.kind ?? "path_prefix");
  const [pattern, setPattern] = useState(rule?.pattern ?? "");
  const [profileId, setProfileId] = useState(rule?.profileId ?? profiles[0]?.id ?? "");
  const [priorityText, setPriorityText] = useState(String(rule?.priority ?? 0));
  const [error, setError] = useState<string | null>(null);

  const kindOption = KIND_OPTIONS.find((option) => option.value === kind) ?? KIND_OPTIONS[0]!;
  const patternError = validateRulePattern(kind, pattern);
  const priority = parsePriority(priorityText);
  const busy = createRule.isPending || updateRule.isPending;
  const canSave = !busy && priority !== null && patternError === null && profileId !== "";

  const save = async () => {
    if (!canSave || priority === null) return;
    setError(null);
    try {
      if (rule === null) {
        await createRule.mutateAsync({ kind, pattern: pattern.trim(), profileId, priority });
      } else {
        await updateRule.mutateAsync({ id: rule.id, kind, pattern: pattern.trim(), profileId, priority });
      }
      onClose();
    } catch (cause) {
      setError(errorMessage(cause, "Could not save rule."));
    }
  };

  const sz = sizes(theme);
  const inputStyle = {
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: theme.colors.foreground,
    fontSize: sz.base,
  };

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>Match by</Text>
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", gap: 8 }}>
          {KIND_OPTIONS.map((option) => (
            <Chip
              key={option.value}
              label={option.label}
              selected={kind === option.value}
              onPress={() => setKind(option.value)}
              theme={theme}
            />
          ))}
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>Pattern</Text>
        <TextInput
          value={pattern}
          onChangeText={setPattern}
          placeholder={kindOption.placeholder}
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={inputStyle}
        />
        <Muted theme={theme}>{kindOption.hint}</Muted>
        <ErrorText message={pattern === "" ? null : patternError} theme={theme} />
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>Profile</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {profiles.map((profile) => (
            <Chip
              key={profile.id}
              label={profile.name}
              color={profile.color}
              selected={profileId === profile.id}
              onPress={() => setProfileId(profile.id)}
              theme={theme}
            />
          ))}
        </View>
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>Priority</Text>
        <TextInput
          value={priorityText}
          onChangeText={setPriorityText}
          keyboardType="numbers-and-punctuation"
          style={inputStyle}
        />
        <Muted theme={theme}>Lower numbers are checked first.</Muted>
        <ErrorText message={priority === null ? "Enter a whole number between -1000 and 1000." : null} theme={theme} />
      </View>

      <ErrorText message={error} theme={theme} />

      <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
        <Button label="Cancel" theme={theme} onPress={onClose} disabled={busy} />
        <Button
          label={busy ? "Saving…" : rule === null ? "Add rule" : "Save rule"}
          theme={theme}
          variant="primary"
          onPress={save}
          disabled={!canSave}
        />
      </View>
    </View>
  );
}

function Chip({
  label,
  selected,
  color,
  onPress,
  theme,
}: {
  label: string;
  selected: boolean;
  color?: ProfileDto["color"];
  onPress(): void;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : "transparent",
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 6,
      }}
    >
      {color === undefined ? null : <ColorDot color={color} theme={theme} size={8} />}
      <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, fontWeight: selected ? "600" : "400" }}>
        {label}
      </Text>
    </Pressable>
  );
}
