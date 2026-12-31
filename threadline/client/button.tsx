import type { PluginTheme } from "@getpaseo/plugin";
import { Platform, Pressable, Text } from "react-native";
import type { FontSizes } from "./metrics.js";
import { extraColors } from "./theme.js";

export function Button({
  label,
  onPress,
  theme,
  fontSizes,
  variant = "secondary",
  disabled = false,
  touch = Platform.OS !== "web",
}: {
  label: string;
  onPress: () => void;
  theme: PluginTheme;
  fontSizes: FontSizes;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  disabled?: boolean;
  touch?: boolean;
}) {
  const extra = extraColors(theme);
  const backgroundColor = {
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
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: touch ? 44 : 32,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: 16,
        borderRadius: 999,
        backgroundColor,
        opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
      })}
    >
      <Text style={{ color, fontSize: fontSizes.base, fontWeight: "500", textAlign: "center" }}>{label}</Text>
    </Pressable>
  );
}
