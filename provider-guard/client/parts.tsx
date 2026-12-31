import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { extraColors, type PluginTheme, sizes } from "./theme.js";

export function Button({
  label,
  onPress,
  theme,
  compact,
  variant = "secondary",
  small = false,
  disabled = false,
  fill = false,
}: {
  label: string;
  onPress: () => unknown;
  theme: PluginTheme;
  compact: boolean;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  small?: boolean;
  disabled?: boolean;
  fill?: boolean;
}) {
  const extra = extraColors(theme);
  const sz = sizes(theme);
  // Touch targets stay 44px, so `small` only applies with a pointer.
  const short = small && !compact;
  const background = {
    primary: theme.colors.accent,
    secondary: extra.surface3,
    ghost: "transparent",
    danger: extra.destructive,
  }[variant];
  const color = {
    primary: theme.colors.accentForeground,
    secondary: theme.colors.foreground,
    ghost: theme.colors.foregroundMuted,
    danger: theme.colors.accentForeground,
  }[variant];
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
        minHeight: compact ? 44 : short ? 28 : 32,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: short ? 12 : 16,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: "transparent",
        backgroundColor: background,
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ color, fontSize: short ? sz.sm : sz.base, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

export function RadioRow({
  title,
  hint,
  hintTone = "muted",
  checked,
  disabled = false,
  tight = false,
  theme,
  onPress,
}: {
  title: string;
  hint?: string;
  hintTone?: "muted" | "warning";
  checked: boolean;
  disabled?: boolean;
  tight?: boolean;
  theme: PluginTheme;
  onPress: () => void;
}) {
  const sz = sizes(theme);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={hint === undefined ? title : `${title}. ${hint}`}
      aria-checked={checked}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 12,
        minHeight: tight ? 44 : 52,
        paddingHorizontal: 16,
        paddingVertical: tight ? 12 : 16,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <View
        accessible={false}
        style={{
          // Centred on the title's first line at every text size.
          marginTop: (sz.baseLine - 16) / 2,
          width: 16,
          height: 16,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: checked ? theme.colors.accent : extraColors(theme).foregroundFaint,
          backgroundColor: checked ? theme.colors.accent : "transparent",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked ? (
          <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accentForeground }} />
        ) : null}
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.baseLine }}>{title}</Text>
        {hint === undefined ? null : (
          <Text
            style={{
              color: hintTone === "warning" ? theme.colors.statusWarning : theme.colors.foregroundMuted,
              fontSize: sz.sm,
              lineHeight: sz.smLine,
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
  const text = { fontSize: sz.sm, lineHeight: sz.baseLine };
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: compact ? "column" : "row",
        alignItems: compact ? "flex-start" : "center",
        gap: 12,
        marginBottom: 24,
        borderWidth: 1,
        // Paseo's status colours are six-digit hex, so this is the colour at 50%.
        borderColor: `${color}80`,
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
    >
      <View
        style={{
          flex: compact ? undefined : 1,
          alignSelf: compact ? "stretch" : undefined,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 12,
        }}
      >
        <View accessible={false} style={{ paddingTop: (sz.baseLine - 14) / 2 }}>
          <Icon name="OctagonAlert" size={14} color={color} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ ...text, color, fontWeight: "500" }}>{title}</Text>
          {detail === undefined ? null : (
            <Text selectable style={{ ...text, color: theme.colors.foregroundMuted }}>
              {detail}
            </Text>
          )}
        </View>
      </View>
      {/* On phones the button starts under the text, past the icon and its gap. */}
      <View style={compact ? { marginLeft: 26 } : { marginVertical: -4, marginRight: -4 }}>{action}</View>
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
  const sz = sizes(theme);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <Text
        selectable
        style={{ flex: 1, minWidth: 0, color: theme.colors.statusDanger, fontSize: sz.sm, lineHeight: sz.baseLine }}
      >
        {message}
      </Text>
      <Button label="Reload" small compact={compact} theme={theme} onPress={onReload} />
    </View>
  );
}

export function DialogFooter({
  error,
  compact,
  theme,
  children,
}: {
  error: ReactNode;
  compact: boolean;
  theme: PluginTheme;
  children: ReactNode;
}) {
  return (
    <View
      style={{
        gap: 8,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        paddingHorizontal: 24,
        paddingTop: 12,
        paddingBottom: compact ? 24 : 12,
      }}
    >
      {error}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>{children}</View>
    </View>
  );
}
