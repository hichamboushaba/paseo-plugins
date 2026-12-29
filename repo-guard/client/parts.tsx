import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

export type PluginTheme = PluginHostProps["theme"];

export function sizes(theme: PluginTheme) {
  return {
    sm: theme.fontSize?.sm ?? 13,
    base: theme.fontSize?.base ?? 14,
  };
}

export function Button({
  label,
  onPress,
  theme,
  compact,
  variant = "secondary",
  disabled = false,
  fill = false,
}: {
  label: string;
  onPress: () => unknown;
  theme: PluginTheme;
  compact: boolean;
  variant?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  fill?: boolean;
}) {
  const primary = variant === "primary";
  const danger = variant === "danger";
  const color = primary
    ? theme.colors.accentForeground
    : danger
      ? theme.colors.statusDanger
      : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        void onPress();
      }}
      style={({ pressed }) => ({
        flex: fill ? 1 : undefined,
        alignSelf: "flex-start",
        minHeight: compact ? 44 : 32,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 16,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: danger ? theme.colors.statusDanger : "transparent",
        backgroundColor: primary ? theme.colors.accent : danger ? "transparent" : theme.colors.surface2,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ color, fontSize: sizes(theme).base, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

export function RadioRow({
  title,
  hint,
  hintTone = "muted",
  checked,
  disabled = false,
  compact,
  paddingVertical = 12,
  theme,
  onPress,
}: {
  title: string;
  hint?: string;
  hintTone?: "muted" | "warning";
  checked: boolean;
  disabled?: boolean;
  compact: boolean;
  paddingVertical?: number;
  theme: PluginTheme;
  onPress: () => void;
}) {
  const sz = sizes(theme);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={hint === undefined ? title : `${title}. ${hint}`}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        minHeight: compact ? 44 : 40,
        paddingHorizontal: 16,
        paddingVertical,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <View
        accessible={false}
        style={{
          marginTop: 1,
          width: 16,
          height: 16,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: checked ? theme.colors.accent : theme.colors.foregroundMuted,
          backgroundColor: checked ? theme.colors.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? (
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accentForeground }} />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.base }}>{title}</Text>
        {hint === undefined ? null : (
          <Text
            style={{
              color: hintTone === "warning" ? theme.colors.statusWarning : theme.colors.foregroundMuted,
              fontSize: sz.sm,
              lineHeight: 18,
            }}
          >
            {hint}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

export function Banner({
  title,
  detail,
  action,
  compact,
  theme,
}: {
  title: string;
  detail?: string;
  action: ReactNode;
  compact: boolean;
  theme: PluginTheme;
}) {
  const color = theme.colors.statusDanger;
  const sz = sizes(theme);
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: compact ? "column" : "row",
        alignItems: compact ? "stretch" : "center",
        gap: 12,
        marginBottom: 16,
        borderWidth: 1,
        borderColor: color,
        backgroundColor: theme.colors.surface1,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 12,
      }}
    >
      <View style={{ flex: compact ? undefined : 1, minWidth: 0, flexDirection: "row", alignItems: "flex-start", gap: 10 }}>
        <View accessible={false} style={{ paddingTop: 2 }}>
          <Icon name="AlertTriangle" size={16} color={color} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "600" }}>{title}</Text>
          {detail === undefined ? null : (
            <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: 18 }}>
              {detail}
            </Text>
          )}
        </View>
      </View>
      <View style={{ alignSelf: compact ? "flex-start" : "center" }}>{action}</View>
    </View>
  );
}

export function ErrorRow({
  message,
  onReload,
  compact,
  theme,
}: {
  message: string;
  onReload: () => unknown;
  compact: boolean;
  theme: PluginTheme;
}) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text
        selectable
        style={{ flex: 1, minWidth: 0, color: theme.colors.statusDanger, fontSize: sizes(theme).sm, lineHeight: 18 }}
      >
        {message}
      </Text>
      <Button label="Reload" compact={compact} theme={theme} onPress={onReload} />
    </View>
  );
}
