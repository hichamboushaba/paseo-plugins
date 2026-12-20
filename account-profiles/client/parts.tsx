import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { ProfileColor } from "../shared/providers.js";
import { type AuthTone, profileColorHex } from "./helpers.js";

export type PluginTheme = PluginHostProps["theme"];

export function sizes(theme: PluginTheme) {
  return {
    xs: Math.max(11, (theme.fontSize?.sm ?? 13) - 1),
    sm: theme.fontSize?.sm ?? 13,
    base: theme.fontSize?.base ?? 14,
    lg: theme.fontSize?.lg ?? 16,
  };
}

interface ButtonProps {
  label: string;
  onPress(): void | Promise<void>;
  theme: PluginTheme;
  variant?: "primary" | "secondary" | "subtle" | "danger";
  size?: "sm" | "md";
  icon?: string;
  disabled?: boolean;
  accessibilityLabel?: string;
}

export function Button({
  label,
  onPress,
  theme,
  variant = "secondary",
  size = "md",
  icon,
  disabled = false,
  accessibilityLabel,
}: ButtonProps) {
  const sz = sizes(theme);
  const primary = variant === "primary";
  const danger = variant === "danger";
  const subtle = variant === "subtle";
  const color = primary
    ? theme.colors.accentForeground
    : danger
      ? theme.colors.statusDanger
      : subtle
        ? theme.colors.foregroundMuted
        : theme.colors.foreground;
  const borderColor = primary
    ? "transparent"
    : danger
      ? theme.colors.statusDanger
      : theme.colors.border;
  const backgroundColor = primary
    ? theme.colors.accent
    : variant === "secondary"
      ? theme.colors.surface2
      : "transparent";
  const compact = size === "sm";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        void onPress();
      }}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: compact ? 10 : 12,
        paddingVertical: compact ? 5 : 7,
        borderRadius: compact ? 6 : 7,
        borderWidth: 1,
        borderColor,
        backgroundColor,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      {icon === undefined ? null : <Icon name={icon} size={compact ? 13 : 14} color={color} />}
      <Text style={{ color, fontSize: compact ? sz.xs : sz.sm, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Buttons at the end of a SettingsSection header. Paseo gives that slot no height, and on phones it squeezes content
 * without a height of its own, which hides the labels.
 */
export function HeaderActions({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 30 }}>{children}</View>;
}

function toneColor(theme: PluginTheme, tone: AuthTone): string {
  switch (tone) {
    case "success":
      return theme.colors.statusSuccess;
    case "warning":
      return theme.colors.statusWarning;
    case "danger":
      return theme.colors.statusDanger;
    case "muted":
      return theme.colors.foregroundMuted;
  }
}

export function Badge({
  label,
  theme,
  tone = "muted",
}: {
  label: string;
  theme: PluginTheme;
  tone?: AuthTone;
}) {
  const color = toneColor(theme, tone);
  return (
    <View
      style={{
        alignSelf: "flex-start",
        borderWidth: 1,
        borderColor: tone === "muted" ? theme.colors.border : color,
        backgroundColor: theme.colors.surface2,
        borderRadius: 999,
        paddingHorizontal: 7,
        paddingVertical: 2,
      }}
    >
      <Text style={{ color, fontSize: sizes(theme).xs, fontWeight: "500" }}>{label}</Text>
    </View>
  );
}

/** Matches the inner horizontal and vertical padding of Paseo's native SettingsRow / SettingsSelect inside SettingsCard. */
export function CardRow({
  children,
  vertical = 12,
  gap = 8,
}: {
  children: ReactNode;
  vertical?: number;
  gap?: number;
}) {
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: vertical, gap }}>
      {children}
    </View>
  );
}

export function WarningBanner({ lines, theme }: { lines: readonly string[]; theme: PluginTheme }) {
  if (lines.length === 0) return null;
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        borderWidth: 1,
        borderColor: theme.colors.statusWarning,
        backgroundColor: theme.colors.surface1,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 12,
      }}
    >
      <View style={{ paddingTop: 2 }}>
        <Icon name="AlertTriangle" size={16} color={theme.colors.statusWarning} />
      </View>
      <View style={{ flex: 1, gap: 6 }}>
        {lines.map((line, index) => (
          <Text key={index} style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm, lineHeight: 19 }}>
            {line}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** Warns that a profile's sign-in now shows another account. Pass `onAccept` where the user can accept the change. */
export function AccountChangeLine({ from, theme, onAccept }: { from: string; theme: PluginTheme; onAccept?: () => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <Text style={{ flexShrink: 1, color: theme.colors.statusWarning, fontSize: sizes(theme).xs, lineHeight: 17 }}>
        {`Changed from ${from}. Existing chats now use this account.`}
      </Text>
      {onAccept === undefined ? null : <Button label="OK" size="sm" theme={theme} onPress={onAccept} />}
    </View>
  );
}

export function ColorDot({ color, theme, size = 10 }: { color: ProfileColor; theme: PluginTheme; size?: number }) {
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: profileColorHex(color, theme),
      }}
    />
  );
}

export function Muted({ children, theme }: { children: string; theme: PluginTheme }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes(theme).sm, lineHeight: 18 }}>
      {children}
    </Text>
  );
}

export function fieldStyle(theme: PluginTheme) {
  return {
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: theme.colors.foreground,
    fontSize: sizes(theme).base,
  };
}

export function ErrorText({ message, theme }: { message: string | null | undefined; theme: PluginTheme }) {
  if (!message) return null;
  return (
    <Text style={{ color: theme.colors.statusDanger, fontSize: sizes(theme).sm, lineHeight: 18 }}>
      {message}
    </Text>
  );
}
