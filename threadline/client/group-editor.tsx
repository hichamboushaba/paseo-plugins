// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GROUP_COLORS, type GroupColor } from "../shared/layout.js";
import {
  groupColorValue,
  isLucideGroupIcon,
  LUCIDE_GROUP_ICONS,
} from "./group-appearance.js";
import { ROW_BORDER_RADIUS, type FontSizes } from "./metrics.js";

const SWATCH_SIZE = 22;
const ICON_CELL_SIZE = 32;

export interface GroupEditorValue {
  name: string;
  color: GroupColor | null;
  icon: string | null;
}

export interface GroupEditorBodyProps {
  initialName: string;
  initialColor: GroupColor | null;
  initialIcon: string | null;
  submitLabel: string;
  cancelLabel: string;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onSubmit: (value: GroupEditorValue) => void;
  onCancel: () => void;
}

export function GroupEditorBody({
  initialName,
  initialColor,
  initialIcon,
  submitLabel,
  cancelLabel,
  theme,
  fontSizes,
  onSubmit,
  onCancel,
}: GroupEditorBodyProps) {
  const [name, setName] = useState(initialName);
  const [color, setColor] = useState<GroupColor | null>(initialColor);
  const [icon, setIcon] = useState<string | null>(initialIcon);
  const [emoji, setEmoji] = useState(
    initialIcon !== null && !isLucideGroupIcon(initialIcon) ? initialIcon : "",
  );

  const trimmedName = name.trim();
  const canSubmit = trimmedName.length > 0;
  const accentColor = groupColorValue(color, theme);
  const hasEmoji = icon !== null && !isLucideGroupIcon(icon);

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit({ name: trimmedName, color, icon });
  };

  return (
    <View style={styles.body}>
      <View style={styles.section}>
        <Text
          style={[
            styles.label,
            { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
          ]}
        >
          Name
        </Text>
        <TextInput
          autoFocus
          selectTextOnFocus
          value={name}
          onChangeText={setName}
          onSubmitEditing={handleSubmit}
          placeholder="Group name"
          placeholderTextColor={theme.colors.foregroundMuted}
          maxLength={80}
          returnKeyType="done"
          accessibilityLabel="Group name"
          style={[
            styles.input,
            {
              color: theme.colors.foreground,
              backgroundColor: theme.colors.surface0,
              borderColor: theme.colors.border,
              fontSize: fontSizes.md,
            },
          ]}
        />
      </View>

      <View style={styles.section}>
        <Text
          style={[
            styles.label,
            { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
          ]}
        >
          Color
        </Text>
        <View style={styles.swatchRow}>
          {GROUP_COLORS.map((choice) => {
            const selected = color === choice;
            const swatchColor = groupColorValue(choice, theme);
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityLabel={`Color ${choice}`}
                accessibilityState={{ selected }}
                onPress={() => setColor(choice)}
                style={[
                  styles.swatchRing,
                  {
                    borderColor: selected ? swatchColor : "transparent",
                  },
                ]}
              >
                <View
                  style={[
                    styles.swatchFill,
                    { backgroundColor: swatchColor },
                  ]}
                />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.section}>
        <Text
          style={[
            styles.label,
            { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
          ]}
        >
          Icon / Emoji
        </Text>
        <View style={styles.iconTopRow}>
          <Pressable
            accessibilityRole="radio"
            accessibilityLabel="No icon"
            accessibilityState={{ selected: icon === null }}
            onPress={() => {
              setEmoji("");
              setIcon(null);
            }}
            style={[
              styles.nonePill,
              {
                borderColor:
                  icon === null ? theme.colors.foregroundMuted : theme.colors.border,
                backgroundColor:
                  icon === null ? theme.colors.surface2 : theme.colors.surface0,
              },
            ]}
          >
            <Icon name="Ban" size={13} color={theme.colors.foregroundMuted} />
            <Text style={{ color: theme.colors.foreground, fontSize: fontSizes.sm }}>
              None
            </Text>
          </Pressable>
          <TextInput
            value={emoji}
            onChangeText={(text) => {
              setEmoji(text);
              const trimmed = text.trim();
              if (trimmed.length > 0) {
                setIcon(trimmed);
              } else {
                setIcon((current) =>
                  current !== null && !isLucideGroupIcon(current) ? null : current,
                );
              }
            }}
            placeholder="🚀"
            placeholderTextColor={theme.colors.foregroundMuted}
            maxLength={16}
            accessibilityLabel="Emoji icon"
            style={[
              styles.emojiInput,
              {
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                borderColor: hasEmoji ? accentColor : theme.colors.border,
                fontSize: fontSizes.base,
              },
            ]}
          />
        </View>
        <View style={styles.iconGrid}>
          {LUCIDE_GROUP_ICONS.map((iconName) => {
            const selected = icon === iconName;
            return (
              <Pressable
                key={iconName}
                accessibilityRole="radio"
                accessibilityLabel={`Icon ${iconName}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  setEmoji("");
                  setIcon(iconName);
                }}
                style={({ pressed }) => [
                  styles.iconCell,
                  {
                    borderColor: selected ? accentColor : "transparent",
                    backgroundColor:
                      selected || pressed ? theme.colors.surface2 : "transparent",
                  },
                ]}
              >
                <Icon name={iconName} size={16} color={accentColor} />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.button, { borderColor: theme.colors.border }]}
        >
          <Text
            style={[
              styles.buttonText,
              { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm },
            ]}
          >
            {cancelLabel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={[
            styles.button,
            {
              backgroundColor: theme.colors.accent,
              borderColor: theme.colors.accent,
              opacity: canSubmit ? 1 : 0.45,
            },
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              {
                color: theme.colors.accentForeground,
                fontSize: fontSizes.sm,
                fontWeight: "600",
              },
            ]}
          >
            {submitLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 14,
  },
  section: {
    gap: 6,
  },
  label: {
    fontWeight: "600",
    letterSpacing: 0.4,
    textTransform: "uppercase",
  },
  input: {
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  swatchRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  swatchRing: {
    width: SWATCH_SIZE + 6,
    height: SWATCH_SIZE + 6,
    borderRadius: (SWATCH_SIZE + 6) / 2,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  swatchFill: {
    width: SWATCH_SIZE,
    height: SWATCH_SIZE,
    borderRadius: SWATCH_SIZE / 2,
  },
  iconTopRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  nonePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
  },
  emojiInput: {
    width: 60,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
    textAlign: "center",
  },
  iconGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  iconCell: {
    width: ICON_CELL_SIZE,
    height: ICON_CELL_SIZE,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
  },
  buttonText: {
    textAlign: "center",
  },
});
