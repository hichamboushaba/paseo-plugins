import type { PluginTheme } from "@getpaseo/plugin";
import { Pressable, View } from "react-native";
import { extraColors } from "./theme.js";

export function Toggle({
  label,
  hint,
  value,
  disabled,
  onValueChange,
  theme,
}: {
  label: string;
  hint: string | undefined;
  value: boolean;
  disabled: boolean;
  onValueChange(value: boolean): void;
  theme: PluginTheme;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      hitSlop={12}
      onPress={() => onValueChange(!value)}
      style={{
        width: 34,
        height: 20,
        padding: 2,
        borderRadius: 10,
        alignItems: value ? "flex-end" : "flex-start",
        backgroundColor: value ? theme.colors.accent : extraColors(theme).surface3,
      }}
    >
      <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: "#ffffff" }} />
    </Pressable>
  );
}
