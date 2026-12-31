import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { CommitSummary, DiffScope } from "../shared/contracts.js";
import { PillButton, SegmentedPill, StatusBadge } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";

export type ViewMode = "unified" | "split";

const SCOPE_OPTIONS = [
  { value: "uncommitted", label: "Uncommitted" },
  { value: "base", label: "Branch" },
  { value: "commit", label: "Commits" },
];

const VIEW_OPTIONS = [
  { value: "unified", label: "Unified" },
  { value: "split", label: "Split" },
];

export function TopBar({
  theme,
  branch,
  scope,
  commits,
  onScopeChange,
  contextLabel,
  onCycleContext,
  view,
  splitAvailable,
  onViewChange,
  refreshing,
  onRefresh,
  threadCount,
  jumperOpen = false,
  onToggleJumper,
  threadsButton,
}: {
  theme: PluginTheme;
  branch: string | null;
  scope: DiffScope;
  commits: CommitSummary[];
  onScopeChange(scope: DiffScope): void;
  contextLabel: string;
  onCycleContext(): void;
  view: ViewMode;
  splitAvailable: boolean;
  onViewChange(view: ViewMode): void;
  refreshing: boolean;
  onRefresh(): void;
  threadCount?: number;
  jumperOpen?: boolean;
  onToggleJumper?(): void;
  threadsButton?: ReactNode;
}) {
  const p = palette(theme);
  const selectScope = (value: string) => {
    if (value === scope.kind) return;
    if (value === "commit") {
      const first = commits[0];
      if (first !== undefined) onScopeChange({ kind: "commit", sha: first.sha });
      return;
    }
    onScopeChange(value === "base" ? { kind: "base" } : { kind: "uncommitted" });
  };
  const selectView = (value: string) => onViewChange(value === "split" ? "split" : "unified");

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <StatusBadge tone="accent" mono icon="GitBranch" label={branch ?? "Detached HEAD"} theme={theme} />
      <SegmentedPill options={SCOPE_OPTIONS} value={scope.kind} onChange={selectScope} theme={theme} />
      <PillButton
        tone="ghost"
        size="sm"
        icon="Bot"
        label={`Context: ${contextLabel}`}
        onPress={onCycleContext}
        theme={theme}
      />
      {splitAvailable ? (
        <SegmentedPill options={VIEW_OPTIONS} value={view} onChange={selectView} theme={theme} />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Refresh"
        onPress={onRefresh}
        style={{ padding: 4, opacity: refreshing ? 0.5 : 1 }}
      >
        <Icon name="RefreshCw" size={14} color={p.foregroundMuted} />
      </Pressable>
      {onToggleJumper === undefined ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Threads (${threadCount ?? 0})`}
          accessibilityState={{ expanded: jumperOpen }}
          onPress={onToggleJumper}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: jumperOpen ? p.selectBorder : p.border,
            backgroundColor: jumperOpen ? p.selectBg : p.surface2,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Icon
            name="MessageSquare"
            size={12}
            color={jumperOpen ? p.accent : p.foregroundMuted}
          />
          <Text
            style={{
              color: jumperOpen ? p.foreground : p.foregroundMuted,
              fontSize: p.fontSize.xs,
              fontWeight: "500",
            }}
          >
            {`Threads (${threadCount ?? 0})`}
          </Text>
        </Pressable>
      )}
      {threadsButton}
    </View>
  );
}

export function CommitStrip({
  commits,
  selectedSha,
  onSelect,
  theme,
}: {
  commits: CommitSummary[];
  selectedSha: string | null;
  onSelect(sha: string): void;
  theme: PluginTheme;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      {commits.map((commit) => (
        <CommitChip
          key={commit.sha}
          commit={commit}
          selected={commit.sha === selectedSha}
          onSelect={onSelect}
          theme={theme}
        />
      ))}
    </ScrollView>
  );
}

function CommitChip({
  commit,
  selected,
  onSelect,
  theme,
}: {
  commit: CommitSummary;
  selected: boolean;
  onSelect(sha: string): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const press = () => onSelect(commit.sha);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={press}
      style={{
        maxWidth: 260,
        gap: 2,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        borderWidth: selected ? 1 : 0,
        borderColor: p.selectBorder,
        backgroundColor: selected ? p.selectBg : p.surface2,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Text style={{ fontFamily: p.mono, fontSize: p.fontSize.xs, color: p.accent }}>
          {commit.sha.slice(0, 7)}
        </Text>
        <Text numberOfLines={1} style={{ flexShrink: 1, color: p.foreground, fontSize: p.fontSize.xs }}>
          {commit.subject}
        </Text>
      </View>
      <Text numberOfLines={1} style={{ color: p.foregroundMuted, fontSize: p.fontSize.xs }}>
        {`${commit.author} · ${commit.date}`}
      </Text>
    </Pressable>
  );
}
