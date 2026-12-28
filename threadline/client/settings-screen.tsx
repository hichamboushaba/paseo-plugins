import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useCallback, useMemo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { GroupBy, LayoutDensity, LayoutSort } from "../shared/layout.js";
import { DisplayOptionsBody } from "./display-options.js";
import { getFontSizes, ROW_BORDER_RADIUS } from "./metrics.js";
import {
  resetDisplayOptions,
  setDensity,
  setDisplayOption,
  setGroupBy,
  setSort,
  type DisplayBooleanKey,
} from "./model/layout.js";
import { useLayout } from "./use-layout.js";

export function ThreadlineSettingsScreen(props: PluginSurfaceProps) {
  const themeKey = JSON.stringify(props.theme);
  const theme = useMemo(() => props.theme, [themeKey]);
  const fontSizes = useMemo(() => getFontSizes(theme), [theme]);
  const compact = props.layout.compact;

  const { layout, loading, error, edit, reload } = useLayout();

  const handleSelectGroupBy = useCallback(
    (nextGroupBy: GroupBy) => {
      edit((current) => setGroupBy(current, nextGroupBy));
    },
    [edit],
  );

  const handleSelectSort = useCallback(
    (nextSort: LayoutSort) => {
      edit((current) => setSort(current, nextSort));
    },
    [edit],
  );

  const handleSelectDensity = useCallback(
    (nextDensity: LayoutDensity) => {
      edit((current) => setDensity(current, nextDensity));
    },
    [edit],
  );

  const handleToggleOption = useCallback(
    (key: DisplayBooleanKey) => {
      edit((current) => setDisplayOption(current, key, !current[key]));
    },
    [edit],
  );

  const handleResetDisplay = useCallback(() => {
    edit(resetDisplayOptions);
  }, [edit]);

  return (
    <ScrollView
      style={[styles.scroll, { backgroundColor: theme.colors.surface0 }]}
      contentContainerStyle={styles.scrollContent}
    >
      <View style={styles.container}>
        <View style={styles.header}>
          <Text
            style={[
              styles.title,
              { color: theme.colors.foreground, fontSize: Math.round(fontSizes.base * 1.28) },
            ]}
          >
            Threadline
          </Text>
          <Text
            style={[
              styles.subtitle,
              { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm },
            ]}
          >
            Customize how projects, workspaces, threads, and pull requests appear. Changes sync
            with the sidebar Display menu on this host.
          </Text>
        </View>

        {error !== null ? (
          <View
            style={[
              styles.errorBanner,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
              },
            ]}
          >
            <Text
              style={[
                styles.errorText,
                { color: theme.colors.statusDanger, fontSize: fontSizes.xs },
              ]}
            >
              {error}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading layout"
              onPress={() => void reload()}
              style={[styles.retryButton, { borderColor: theme.colors.border }]}
            >
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: fontSizes.xs,
                  fontWeight: "500",
                }}
              >
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loadingWrap}>
            <Loading />
          </View>
        ) : (
          <DisplayOptionsBody
            layout={layout}
            theme={theme}
            fontSizes={fontSizes}
            compact={compact}
            variant="page"
            hostLabel={props.host.label}
            onSelectGroupBy={handleSelectGroupBy}
            onSelectSort={handleSelectSort}
            onSelectDensity={handleSelectDensity}
            onToggleOption={handleToggleOption}
            onResetDisplay={handleResetDisplay}
          />
        )}

        <View
          style={[
            styles.hintCard,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <Text
            style={[
              styles.hintTitle,
              { color: theme.colors.foreground, fontSize: fontSizes.sm },
            ]}
          >
            Keyboard shortcuts
          </Text>
          <Text
            style={[
              styles.hintBody,
              { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
            ]}
          >
            Customize sidebar navigation and focus shortcuts in Settings → Shortcuts.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingVertical: 24,
    alignItems: "center",
  },
  container: {
    width: "100%",
    maxWidth: 560,
    gap: 20,
  },
  header: {
    gap: 6,
  },
  title: {
    fontWeight: "600",
    letterSpacing: -0.2,
  },
  subtitle: {
    lineHeight: 18,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS + 2,
  },
  errorText: {
    flex: 1,
  },
  retryButton: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
  },
  loadingWrap: {
    paddingVertical: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  hintCard: {
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS + 2,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  hintTitle: {
    fontWeight: "500",
  },
  hintBody: {
    lineHeight: 17,
  },
});
