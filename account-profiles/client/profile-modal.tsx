import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import { PROFILE_COLORS, type ProfileColor } from "../shared/providers.js";
import { createProfileRpc, updateProfileRpc } from "../shared/rpc.js";
import type { ProfileDto } from "../shared/types.js";
import {
  describeHostLoginsChange,
  errorMessage,
  foldersChanged,
  normalizeOverride,
  PROFILE_COLOR_LABELS,
  slugifyProfileName,
  validateProfileId,
  validateProfileName,
} from "./helpers.js";
import { Button, ColorDot, ErrorText, fieldStyle, Muted, type PluginTheme, sizes } from "./parts.js";
import { extraColors } from "./theme.js";
import { useAccountProfilesState, useProfileMutation } from "./state.js";

export interface ProfileModalTarget {
  /** Null creates a profile. */
  profile: ProfileDto | null;
  /** Changes each time the modal opens, so the form starts fresh. */
  key: number;
}

export function ProfileModal({
  target,
  theme,
  onClose,
}: {
  target: ProfileModalTarget | null;
  theme: PluginTheme;
  onClose(): void;
}) {
  const title = target === null ? "" : target.profile === null ? "New profile" : `Edit ${target.profile.name}`;
  return (
    <Modal
      title={title}
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content>
        {target === null ? null : <ProfileForm key={target.key} profile={target.profile} theme={theme} onClose={onClose} />}
      </Modal.Content>
    </Modal>
  );
}

function ProfileForm({ profile, theme, onClose }: { profile: ProfileDto | null; theme: PluginTheme; onClose(): void }) {
  const accountState = useAccountProfilesState();
  const createProfile = useProfileMutation(createProfileRpc);
  const updateProfile = useProfileMutation(updateProfileRpc);
  const [name, setName] = useState(profile?.name ?? "");
  const [idEdited, setIdEdited] = useState(false);
  const [typedId, setTypedId] = useState(profile?.id ?? "");
  const [color, setColor] = useState<ProfileColor>(profile?.color ?? "blue");
  const [isDefault, setIsDefault] = useState(profile?.isDefault ?? false);
  const [usesHostDefaults, setUsesHostDefaults] = useState(profile?.usesHostDefaults ?? false);
  const [claudeDir, setClaudeDir] = useState(profile?.claudeDirOverride ?? "");
  const [codexDir, setCodexDir] = useState(profile?.codexDirOverride ?? "");
  const [agyDir, setAgyDir] = useState(profile?.agyDirOverride ?? "");
  const [showOverrides, setShowOverrides] = useState(
    [profile?.claudeDirOverride, profile?.codexDirOverride, profile?.agyDirOverride].some(
      (value) => typeof value === "string" && value !== "",
    ),
  );
  const [error, setError] = useState<string | null>(null);

  const id = profile !== null ? profile.id : idEdited ? typedId : slugifyProfileName(name);
  const nameError = validateProfileName(name);
  const idError = profile === null ? validateProfileId(id) : null;
  const folders = {
    usesHostDefaults,
    claudeDirOverride: normalizeOverride(claudeDir),
    codexDirOverride: normalizeOverride(codexDir),
    agyDirOverride: normalizeOverride(agyDir),
  };
  const pathsChanging = profile !== null && foldersChanged(profile, folders);
  const currentOwner = (accountState.data?.profiles ?? []).find((candidate) => candidate.usesHostDefaults) ?? null;
  const hostLoginsChanging = usesHostDefaults !== (profile?.usesHostDefaults ?? false);
  const hostChange = hostLoginsChanging
    ? describeHostLoginsChange(
        currentOwner,
        usesHostDefaults
          ? (profile ?? {
              id,
              name: name.trim() || "this profile",
              pinnedAgentCount: 0,
              claudeDirOverride: normalizeOverride(claudeDir),
              codexDirOverride: normalizeOverride(codexDir),
              agyDirOverride: normalizeOverride(agyDir),
            })
          : null,
      )
    : null;
  const folderWarning =
    pathsChanging && profile !== null && profile.pinnedAgentCount > 0 ? pinnedWarning(profile.pinnedAgentCount) : null;
  const warningText = [hostChange?.lines.join("\n"), folderWarning].filter(Boolean).join("\n") || null;
  const busy = createProfile.isPending || updateProfile.isPending;
  const canSave = !busy && nameError === null && idError === null;

  const save = async () => {
    if (!canSave) return;
    setError(null);
    try {
      if (profile === null) {
        await createProfile.mutateAsync({ id, name: name.trim(), color, isDefault, ...folders });
      } else {
        await updateProfile.mutateAsync({ id: profile.id, name: name.trim(), color, isDefault, ...folders });
      }
      onClose();
    } catch (cause) {
      setError(errorMessage(cause, "Could not save profile."));
    }
  };

  const sz = sizes(theme);
  const inputStyle = fieldStyle(theme);

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>Name</Text>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Work"
          placeholderTextColor={theme.colors.foregroundMuted}
          maxLength={48}
          style={inputStyle}
        />
        <ErrorText message={name === "" ? null : nameError} theme={theme} />
      </View>

      <View style={{ gap: 6 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>ID</Text>
        <TextInput
          value={id}
          editable={profile === null}
          onChangeText={(text) => {
            setIdEdited(true);
            setTypedId(text);
          }}
          placeholder="work"
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={{ ...inputStyle, opacity: profile === null ? 1 : 0.6 }}
        />
        <Muted theme={theme}>
          {profile === null
            ? "Lowercase letters, numbers, and dashes. Cannot be changed later."
            : "Cannot be changed."}
        </Muted>
        <ErrorText message={profile === null && id !== "" ? idError : null} theme={theme} />
      </View>

      <View style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>Color</Text>
        <View accessibilityRole="radiogroup" style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
          {PROFILE_COLORS.map((option) => {
            const selected = color === option;
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={PROFILE_COLOR_LABELS[option]}
                accessibilityState={{ checked: selected }}
                onPress={() => setColor(option)}
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 16,
                  borderWidth: selected ? 2 : 1,
                  borderColor: selected ? theme.colors.accent : theme.colors.border,
                  backgroundColor: selected ? theme.colors.surface2 : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <ColorDot color={option} theme={theme} size={14} />
              </Pressable>
            );
          })}
        </View>
      </View>

      <SwitchRow
        label="Default profile"
        hint="Used when no assignment, rule, or composer choice applies."
        value={isDefault}
        disabled={profile?.isDefault === true}
        onValueChange={setIsDefault}
        theme={theme}
      />

      <SwitchRow
        label="Use existing CLI logins"
        hint="Uses ~/.claude, ~/.codex, and ~/.gemini. One profile at a time."
        value={usesHostDefaults}
        onValueChange={setUsesHostDefaults}
        theme={theme}
      />

      <View
        style={{
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          borderRadius: 8,
          padding: 12,
          gap: 12,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showOverrides }}
          onPress={() => setShowOverrides((open) => !open)}
          style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
        >
          <Icon
            name={showOverrides ? "ChevronDown" : "ChevronRight"}
            size={14}
            color={theme.colors.foregroundMuted}
          />
          <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
            Custom folders (advanced)
          </Text>
        </Pressable>
        {showOverrides ? (
          <View style={{ gap: 10 }}>
            <OverrideField
              label="Claude Code folder (CLAUDE_CONFIG_DIR)"
              value={claudeDir}
              onChangeText={setClaudeDir}
              theme={theme}
            />
            <OverrideField
              label="Codex folder (CODEX_HOME)"
              value={codexDir}
              onChangeText={setCodexDir}
              theme={theme}
            />
            <OverrideField
              label="Antigravity data folder"
              value={agyDir}
              onChangeText={setAgyDir}
              theme={theme}
            />
          </View>
        ) : null}
      </View>

      {warningText !== null ? (
        <View
          style={{
            borderWidth: 1,
            borderColor: theme.colors.statusWarning,
            borderRadius: 8,
            padding: 10,
          }}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, lineHeight: 19 }}>
            {warningText}
          </Text>
        </View>
      ) : null}

      <ErrorText message={error} theme={theme} />

      <View style={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
        <Button label="Cancel" theme={theme} onPress={onClose} disabled={busy} />
        <Button
          label={busy ? "Saving…" : profile === null ? "Create profile" : "Save changes"}
          theme={theme}
          variant="primary"
          onPress={save}
          disabled={!canSave}
        />
      </View>
    </View>
  );
}

function SwitchRow({
  label,
  hint,
  value,
  disabled = false,
  onValueChange,
  theme,
}: {
  label: string;
  hint: string;
  value: boolean;
  disabled?: boolean;
  onValueChange(value: boolean): void;
  theme: PluginTheme;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, fontWeight: "500" }}>{label}</Text>
        <Muted theme={theme}>{hint}</Muted>
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ false: extraColors(theme).surface3, true: theme.colors.accent }}
      />
    </View>
  );
}

function pinnedWarning(count: number): string {
  return count === 1
    ? "1 chat uses this profile. Its history stays in the old folders, so it may not continue."
    : `${count} chats use this profile. Their history stays in the old folders, so they may not continue.`;
}

function OverrideField({
  label,
  value,
  onChangeText,
  theme,
}: {
  label: string;
  value: string;
  onChangeText(text: string): void;
  theme: PluginTheme;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes(theme).sm }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder="Leave blank for the default folder"
        placeholderTextColor={theme.colors.foregroundMuted}
        autoCapitalize="none"
        autoCorrect={false}
        style={fieldStyle(theme)}
      />
    </View>
  );
}
