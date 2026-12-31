// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import type { FontSizes } from "./metrics.js";
import { extraColors } from "./theme.js";

const IS_WEB = Platform.OS === "web";

export interface SearchBoxProps {
  value: string;
  onChange: (value: string) => void;
  theme: PluginTheme;
  fontSizes: FontSizes;
  compact: boolean;
  focusToken?: number;
}

export function SearchBox({
  value,
  onChange,
  theme,
  fontSizes,
  compact,
  focusToken = 0,
}: SearchBoxProps) {
  const [clearHovered, setClearHovered] = useState(false);
  const inputRef = useRef<{ focus?: () => void } | null>(null);

  const setInputRef = useCallback((node: unknown) => {
    inputRef.current = node as { focus?: () => void } | null;
  }, []);

  useEffect(() => {
    if (focusToken <= 0) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus?.();
    }, 0);
    return () => clearTimeout(timer);
  }, [focusToken]);

  return (
    <View
      style={[
        styles.wrapper,
        {
          paddingHorizontal: compact ? 12 : 8,
          backgroundColor: theme.colors.surface0,
        },
      ]}
    >
      <View
        style={[
          styles.field,
          {
            height: compact ? 44 : 32,
            borderRadius: 8,
            borderColor: extraColors(theme).borderStrong,
            backgroundColor: theme.colors.surface2,
          },
        ]}
      >
        <Icon name="Search" size={compact ? 15 : 14} color={theme.colors.foregroundMuted} />
        <TextInput
          ref={setInputRef}
          value={value}
          onChangeText={onChange}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Escape") {
              onChange("");
            }
          }}
          placeholder="Search threads, branches, projects"
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel="Search threads, branches, projects"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={[
            styles.input,
            {
              color: theme.colors.foreground,
              fontSize: fontSizes.base,
            },
            IS_WEB ? styles.webInput : undefined,
          ]}
        />
        {value.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={compact ? 6 : 2}
            onPress={() => {
              setClearHovered(false);
              onChange("");
            }}
            onHoverIn={IS_WEB && !compact ? () => setClearHovered(true) : undefined}
            onHoverOut={IS_WEB && !compact ? () => setClearHovered(false) : undefined}
            style={({ pressed }) => [
              styles.clearButton,
              compact ? styles.clearButtonCompact : undefined,
              pressed || clearHovered
                ? { backgroundColor: extraColors(theme).surface3 }
                : undefined,
            ]}
          >
            <Icon
              name="X"
              size={compact ? 15 : 14}
              color={clearHovered ? theme.colors.foreground : theme.colors.foregroundMuted}
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    paddingVertical: 6,
  },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 12,
    paddingRight: 4,
    borderWidth: 1,
  },
  input: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
    borderWidth: 0,
    backgroundColor: "transparent",
  },
  webInput: {
    outlineWidth: 0,
    outlineStyle: "none" as "solid",
  },
  clearButton: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  clearButtonCompact: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
});
