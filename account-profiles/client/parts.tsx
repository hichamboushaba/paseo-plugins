import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import type { ProfileColor } from "../shared/providers.js";
import { type AuthTone, profileColorHex } from "./helpers.js";
import { extraColors, softTint } from "./theme.js";

export type PluginTheme = PluginHostProps["theme"];

export function sizes(theme: PluginTheme) {
  return {
    xs: Math.max(11, (theme.fontSize?.sm ?? 12) - 1),
    sm: theme.fontSize?.sm ?? 12,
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
  const color =
    primary || danger ? theme.colors.accentForeground : subtle ? theme.colors.foregroundMuted : theme.colors.foreground;
  const backgroundColor = primary
    ? theme.colors.accent
    : danger
      ? extraColors(theme).destructive
      : variant === "secondary"
        ? extraColors(theme).surface3
        : "transparent";
  const compact = size === "sm";
  const paddingHorizontal = compact ? 12 : 16;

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
        justifyContent: "center",
        gap: 6,
        paddingHorizontal,
        ...(icon === undefined ? null : { paddingLeft: paddingHorizontal - 2 }),
        minHeight: compact ? 28 : 32,
        borderRadius: 999,
        backgroundColor,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      {icon === undefined ? null : <Icon name={icon} size={14} color={color} />}
      <Text style={{ color, fontSize: compact ? sz.sm : sz.base, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Buttons at the end of a SettingsSection header. Paseo gives that slot no height, and on phones it squeezes content
 * without a height of its own, which hides the labels.
 */
export function HeaderActions({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 28 }}>{children}</View>;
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
        height: 20,
        justifyContent: "center",
        paddingHorizontal: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: tone === "muted" ? theme.colors.border : "transparent",
        backgroundColor: tone === "muted" ? theme.colors.surface2 : softTint(theme, color),
      }}
    >
      <Text style={{ color, fontSize: sizes(theme).sm, fontWeight: "400" }}>{label}</Text>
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

export function WarningBanner({
  lines,
  theme,
  title,
  action,
  style,
}: {
  lines: readonly string[];
  theme: PluginTheme;
  title?: string;
  action?: ReactNode;
  style?: ViewStyle;
}) {
  if (lines.length === 0 && !title) return null;
  const sz = sizes(theme);
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        borderWidth: 1,
        borderColor: `${theme.colors.statusWarning}80`,
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
        flexWrap: "wrap",
        ...style,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12, flexGrow: 1, flexShrink: 1, flexBasis: 240 }}>
        <View style={{ paddingTop: 3 }}>
          <Icon name="AlertTriangle" size={14} color={theme.colors.statusWarning} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          {title ? (
            <Text style={{ color: theme.colors.statusWarning, fontSize: sz.sm, lineHeight: 20, fontWeight: "500" }}>
              {title}
            </Text>
          ) : null}
          {lines.map((line, index) => (
            <Text
              key={index}
              selectable
              style={{
                color: title ? theme.colors.foregroundMuted : theme.colors.foreground,
                fontSize: sz.sm,
                lineHeight: 20,
              }}
            >
              {line}
            </Text>
          ))}
        </View>
      </View>
      {action}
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
    borderColor: extraColors(theme).borderStrong,
    backgroundColor: theme.colors.surface2,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 32,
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
