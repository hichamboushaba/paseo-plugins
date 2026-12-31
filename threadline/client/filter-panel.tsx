import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, ProjectIcon } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { FontSizes } from "./metrics.js";
import type { FilterOptions, SidebarFilter } from "./model/filter.js";
import { extraColors } from "./theme.js";

const IS_WEB = Platform.OS === "web";

function ClearButton({
  compact,
  disabled = false,
  theme,
  fontSizes,
  onPress,
}: {
  compact: boolean;
  disabled?: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Clear filter"
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={compact ? 6 : 2}
      onPress={(event) => {
        event.stopPropagation?.();
        onPress();
      }}
      onHoverIn={IS_WEB && !compact ? () => setHovered(true) : undefined}
      onHoverOut={IS_WEB && !compact ? () => setHovered(false) : undefined}
      style={[styles.clearButton, { opacity: disabled ? 0.45 : 1 }]}
    >
      <Text
        style={{
          color: hovered && !disabled ? theme.colors.foreground : theme.colors.foregroundMuted,
          fontSize: compact ? fontSizes.sm : fontSizes.xs,
          fontWeight: "500",
        }}
      >
        Clear
      </Text>
    </Pressable>
  );
}

export function FilterBar({
  label,
  compact,
  theme,
  fontSizes,
  onPress,
  onClear,
}: {
  label: string;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (x?: number, y?: number) => void;
  onClear: () => void;
}) {
  return (
    <View style={[styles.barWrapper, { paddingHorizontal: compact ? 12 : 8 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Filtered by ${label}. Change filter`}
        onPress={(event) => onPress(event.nativeEvent?.pageX, event.nativeEvent?.pageY)}
        style={[
          styles.bar,
          {
            height: compact ? 40 : 28,
            borderRadius: compact ? 10 : 6,
            backgroundColor: theme.colors.surface2,
          },
        ]}
      >
        <Icon name="ListFilter" size={compact ? 15 : 13} color={theme.colors.foregroundMuted} />
        <Text
          numberOfLines={1}
          style={[
            styles.barLabel,
            {
              color: theme.colors.foreground,
              fontSize: compact ? Math.round(14 * (fontSizes.base / 14)) : fontSizes.sm,
            },
          ]}
        >
          {label}
        </Text>
        <ClearButton compact={compact} theme={theme} fontSizes={fontSizes} onPress={onClear} />
      </Pressable>
    </View>
  );
}

function FilterOptionRow({
  label,
  selected,
  icon,
  note,
  compact,
  theme,
  fontSizes,
  onToggle,
}: {
  label: string;
  selected: boolean;
  icon: ReactNode;
  note?: string;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={note ? `${label}, ${note}` : label}
      accessibilityState={{ checked: selected }}
      aria-checked={selected}
      onPress={onToggle}
      style={[styles.option, { minHeight: compact ? 44 : 32 }]}
    >
      <View
        style={[
          styles.checkBox,
          {
            borderColor: selected ? theme.colors.accent : extraColors(theme).foregroundFaint,
            backgroundColor: selected ? theme.colors.accent : "transparent",
          },
        ]}
      >
        {selected ? <Icon name="Check" size={11} color={theme.colors.accentForeground} /> : null}
      </View>
      <View style={styles.optionIcon}>{icon}</View>
      <Text
        numberOfLines={1}
        style={[styles.optionLabel, { color: theme.colors.foreground, fontSize: fontSizes.base }]}
      >
        {label}
      </Text>
      {note ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes.xs }}>{note}</Text>
      ) : null}
    </Pressable>
  );
}

export function FilterPanelBody({
  options,
  active,
  compact,
  theme,
  fontSizes,
  onToggle,
  onClear,
}: {
  options: FilterOptions;
  active: boolean;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onToggle: (
    dimension: keyof SidebarFilter,
    option: { values: readonly string[]; selected: boolean },
  ) => void;
  onClear: () => void;
}) {
  const sectionLabelStyle = [
    styles.sectionLabel,
    { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
  ];
  const iconSize = compact ? 18 : 16;
  return (
    <View>
      <View style={styles.panelHeader}>
        {/* The compact sheet already has its own title. */}
        <Text
          style={{ color: theme.colors.foreground, fontSize: fontSizes.md, fontWeight: "500" }}
        >
          {compact ? "" : "Filter"}
        </Text>
        <ClearButton
          compact={compact}
          disabled={!active}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onClear}
        />
      </View>
      {options.hosts.length > 0 ? (
        <>
          <Text style={sectionLabelStyle}>Hosts</Text>
          {options.hosts.map((option) => (
            <FilterOptionRow
              key={option.key}
              label={option.label}
              selected={option.selected}
              icon={
                <Icon name="Server" size={iconSize - 3} color={theme.colors.foregroundMuted} />
              }
              note={option.online ? undefined : "Offline"}
              compact={compact}
              theme={theme}
              fontSizes={fontSizes}
              onToggle={() => onToggle("hosts", option)}
            />
          ))}
          <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
        </>
      ) : null}
      <Text style={sectionLabelStyle}>Projects</Text>
      {options.projects.map((option) => (
        <FilterOptionRow
          key={option.key}
          label={option.label}
          selected={option.selected}
          icon={
            option.iconRef !== null ? (
              <ProjectIcon project={option.iconRef} size={iconSize} displayName={option.label} />
            ) : (
              <Icon
                name="MessageSquare"
                size={iconSize - 3}
                color={theme.colors.foregroundMuted}
              />
            )
          }
          compact={compact}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggle("projects", option)}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  clearButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    flexShrink: 0,
  },
  barWrapper: {
    paddingTop: 2,
    paddingBottom: 6,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingLeft: 9,
  },
  barLabel: {
    flex: 1,
    minWidth: 0,
    fontWeight: "500",
  },
  panelHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 10,
    paddingRight: 2,
    paddingBottom: 4,
  },
  sectionLabel: {
    fontWeight: "500",
    paddingHorizontal: 10,
    paddingVertical: 2,
  },
  divider: {
    height: 1,
    marginVertical: 6,
    marginHorizontal: 8,
  },
  option: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
  },
  checkBox: {
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  optionIcon: {
    width: 18,
    alignItems: "center",
    flexShrink: 0,
  },
  optionLabel: {
    flex: 1,
    minWidth: 0,
  },
});
