import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { groupIssuesByState, type StateGroup } from "./helpers.js";
import { type IssueCollectionProps, LoadMore } from "./list-view.js";
import { IssueCard, type PluginTheme, sizes, StateDot } from "./ui.js";

const COLUMN_WIDTH = 296;

function ColumnTitle({ theme, group }: { theme: PluginTheme; group: StateGroup }) {
  const sz = sizes(theme);
  return (
    <>
      <StateDot color={group.state.color} type={group.state.type} />
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}
      >
        {group.state.name}
      </Text>
      <View style={{ borderRadius: 999, paddingHorizontal: 7, paddingVertical: 1, backgroundColor: theme.colors.surface2, borderWidth: 1, borderColor: theme.colors.border }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontVariant: ["tabular-nums"] }}>
          {group.count}
        </Text>
      </View>
    </>
  );
}

export function IssueBoardView({
  theme,
  compact,
  issues,
  selectedId,
  onSelect,
  ...paging
}: IssueCollectionProps & { compact: boolean }) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const groups = groupIssuesByState(issues);
  const footer = <LoadMore theme={theme} loadedCount={issues.length} {...paging} />;

  const cards = (group: StateGroup) =>
    group.issues.map((issue) => (
      <IssueCard
        key={issue.id}
        theme={theme}
        issue={issue}
        showState={false}
        selected={issue.id === selectedId}
        onPress={() => onSelect(issue.id)}
      />
    ));

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  if (compact) {
    return (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12, padding: 16, paddingTop: 8 }}>
        {groups.map((group) => {
          const open = !collapsed.has(group.key);
          return (
            <View key={group.key} style={{ gap: 8 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${group.state.name}, ${group.count}`}
                accessibilityState={{ expanded: open }}
                onPress={() => toggle(group.key)}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 }}
              >
                <ColumnTitle theme={theme} group={group} />
                <View style={{ flex: 1 }} />
                <Icon
                  name={open ? "ChevronDown" : "ChevronRight"}
                  size={16}
                  color={theme.colors.foregroundMuted}
                />
              </Pressable>
              {open ? cards(group) : null}
            </View>
          );
        })}
        {footer}
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView
        horizontal
        style={{ flex: 1, minHeight: 0 }}
        contentContainerStyle={{ gap: 12, height: "100%", paddingHorizontal: 16, paddingTop: 14 }}
      >
        {groups.map((group) => (
          <View key={group.key} style={{ width: COLUMN_WIDTH, height: "100%", minHeight: 0 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4, paddingBottom: 10 }}>
              <ColumnTitle theme={theme} group={group} />
            </View>
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ gap: 8, paddingBottom: 24 }}
            >
              {cards(group)}
            </ScrollView>
          </View>
        ))}
      </ScrollView>
      {footer}
    </View>
  );
}
