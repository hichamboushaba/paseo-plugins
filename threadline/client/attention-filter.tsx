import type { PluginTheme } from "@getpaseo/plugin";
import { memo, useCallback, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { FontSizes } from "./metrics.js";
import type { AttentionCounts, AttentionFilter } from "./model/attention-filter.js";
import { HollowStatusRing, NeedsInputAlert } from "./status-indicator.js";

const IS_WEB = Platform.OS === "web";

export interface AttentionFilterBarProps {
  counts: AttentionCounts;
  activeFilter: AttentionFilter;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onChange: (next: AttentionFilter) => void;
}

const AttentionChip = memo(function AttentionChip({
  id,
  label,
  count,
  active,
  tintColor,
  icon,
  compact,
  theme,
  fontSizes,
  onPress,
}: {
  id: Exclude<AttentionFilter, null>;
  label: string;
  count: number;
  active: boolean;
  tintColor: string;
  icon: ReactNode;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (id: Exclude<AttentionFilter, null>) => void;
}) {
  const [hovered, setHovered] = useState(false);

  const handlePress = useCallback(() => {
    onPress(id);
  }, [onPress, id]);

  const chipFontSize = compact
    ? Math.round(12 * (fontSizes.base / 14))
    : Math.max(10, Math.min(11, fontSizes.xs));

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${count}`}
      accessibilityState={{ selected: active }}
      onPress={handlePress}
      onHoverIn={IS_WEB && !compact ? () => setHovered(true) : undefined}
      onHoverOut={IS_WEB && !compact ? () => setHovered(false) : undefined}
      style={[
        styles.chip,
        compact ? styles.chipCompact : styles.chipDesktop,
        {
          borderColor: active ? tintColor : theme.colors.border,
          backgroundColor: active
            ? "transparent"
            : hovered && !compact
              ? theme.colors.surface2
              : theme.colors.surface1,
        },
      ]}
    >
      {active ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: tintColor, opacity: 0.16 },
          ]}
        />
      ) : null}
      {icon}
      <Text
        numberOfLines={1}
        style={[
          styles.chipLabel,
          {
            color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
            fontSize: chipFontSize,
            lineHeight: chipFontSize + 2,
          },
        ]}
      >
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={[
          styles.chipCount,
          {
            color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
            fontSize: chipFontSize,
            lineHeight: chipFontSize + 2,
          },
        ]}
      >
        {String(count)}
      </Text>
    </Pressable>
  );
});

export const AttentionFilterBar = memo(function AttentionFilterBar({
  counts,
  activeFilter,
  compact,
  theme,
  fontSizes,
  onChange,
}: AttentionFilterBarProps) {
  const handleToggle = useCallback(
    (id: Exclude<AttentionFilter, null>) => {
      onChange(activeFilter === id ? null : id);
    },
    [onChange, activeFilter],
  );

  if (
    counts.needsYou === 0 &&
    counts.running === 0 &&
    counts.unread === 0 &&
    activeFilter === null
  ) {
    return null;
  }

  const markSize = compact ? 12 : 10;

  return (
    <View
      style={[
        styles.bar,
        {
          paddingHorizontal: compact ? 12 : 8,
        },
      ]}
    >
      {counts.needsYou > 0 || activeFilter === "needs_you" ? (
        <AttentionChip
          id="needs_you"
          label="Needs you"
          count={counts.needsYou}
          active={activeFilter === "needs_you"}
          tintColor={theme.colors.statusWarning}
          icon={<NeedsInputAlert theme={theme} size={markSize} />}
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onPress={handleToggle}
        />
      ) : null}
      {counts.running > 0 || activeFilter === "running" ? (
        <AttentionChip
          id="running"
          label="Running"
          count={counts.running}
          active={activeFilter === "running"}
          tintColor={theme.colors.statusSuccess}
          icon={<HollowStatusRing color={theme.colors.statusSuccess} size={markSize} />}
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onPress={handleToggle}
        />
      ) : null}
      {counts.unread > 0 || activeFilter === "unread" ? (
        <AttentionChip
          id="unread"
          label="Unread"
          count={counts.unread}
          active={activeFilter === "unread"}
          tintColor={theme.colors.accent}
          icon={
            <View
              style={[
                styles.unreadDot,
                { backgroundColor: theme.colors.accent },
              ]}
            />
          }
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onPress={handleToggle}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    paddingTop: 2,
    paddingBottom: 6,
  },
  chip: {
    position: "relative",
    overflow: "hidden",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    flexShrink: 0,
  },
  chipDesktop: {
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 11,
    gap: 4,
  },
  chipCompact: {
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    gap: 5,
  },
  chipLabel: {
    fontWeight: "500",
  },
  chipCount: {
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  unreadDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
});
