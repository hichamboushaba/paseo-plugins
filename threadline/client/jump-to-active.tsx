// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { FontSizes } from "./metrics.js";

const IS_WEB = Platform.OS === "web";

export type JumpDirection = "above" | "below" | "hidden" | null;

export interface JumpToActivePillProps {
  direction: JumpDirection;
  theme: PluginTheme;
  fontSizes: FontSizes;
  compact: boolean;
  onPress: () => void;
}

export function JumpToActivePill({
  direction,
  theme,
  fontSizes,
  compact,
  onPress,
}: JumpToActivePillProps) {
  const [hovered, setHovered] = useState(false);

  if (direction === null) return null;

  const iconName =
    direction === "above"
      ? "ArrowUp"
      : direction === "below"
        ? "ArrowDown"
        : "LocateFixed";
  const color = hovered ? theme.colors.foreground : theme.colors.foregroundMuted;

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.container,
        { bottom: compact ? 64 : 10 },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Jump to current"
        onPress={onPress}
        onHoverIn={IS_WEB && !compact ? () => setHovered(true) : undefined}
        onHoverOut={IS_WEB && !compact ? () => setHovered(false) : undefined}
        style={({ pressed }) => [
          styles.pill,
          {
            paddingHorizontal: compact ? 12 : 10,
            paddingVertical: compact ? 7 : 4,
            borderColor:
              pressed || hovered ? theme.colors.foregroundMuted : theme.colors.border,
            backgroundColor: theme.colors.surface2,
          },
        ]}
      >
        <Icon name={iconName} size={compact ? 14 : fontSizes.sm} color={color} />
        <Text
          style={{
            color,
            fontSize: fontSizes.sm,
            fontWeight: "500",
          }}
        >
          Jump to current
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    left: 0,
    right: 0,
    alignItems: "center",
    zIndex: 2,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
});
