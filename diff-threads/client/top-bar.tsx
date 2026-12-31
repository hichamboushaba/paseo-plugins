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
  compact = false,
  fileCount = 0,
  filesOpen = false,
  onToggleFiles,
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
  compact?: boolean;
  fileCount?: number;
  filesOpen?: boolean;
  onToggleFiles?(): void;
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

  const filesPill =
    fileCount > 0 && onToggleFiles !== undefined ? (
      <TopBarTogglePill
        icon="ListTree"
        label={`Files (${fileCount})`}
        active={filesOpen}
        onPress={onToggleFiles}
        theme={theme}
      />
    ) : null;

  const branchBadge = (
    <StatusBadge
      tone="accent"
      mono
      icon="GitBranch"
      label={branch ?? "Detached HEAD"}
      maxWidth={compact ? 150 : 180}
      theme={theme}
    />
  );

  const scopeControl = (
    <SegmentedPill options={SCOPE_OPTIONS} value={scope.kind} onChange={selectScope} theme={theme} />
  );

  const contextPill = (
    <PillButton
      tone="ghost"
      size="sm"
      icon="Bot"
      label={`Context: ${contextLabel}`}
      maxWidth={compact ? 180 : 200}
      onPress={onCycleContext}
      theme={theme}
    />
  );

  const viewControl = splitAvailable ? (
    <SegmentedPill options={VIEW_OPTIONS} value={view} onChange={selectView} theme={theme} />
  ) : null;

  const refreshButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Refresh"
      onPress={onRefresh}
      style={{ padding: 4, opacity: refreshing ? 0.5 : 1 }}
    >
      <Icon name="RefreshCw" size={14} color={p.foregroundMuted} />
    </Pressable>
  );

  const threadsPill =
    onToggleJumper === undefined ? null : (
      <TopBarTogglePill
        icon="MessageSquare"
        label={`Threads (${threadCount ?? 0})`}
        active={jumperOpen}
        onPress={onToggleJumper}
        theme={theme}
      />
    );

  if (compact) {
    return (
      <View style={{ gap: 6, minWidth: 0 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, minWidth: 0 }}>
          {filesPill}
          {scopeControl}
          {threadsPill}
          {refreshButton}
          {threadsButton}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, minWidth: 0 }}>
          {branchBadge}
          {contextPill}
          {viewControl}
        </View>
      </View>
    );
  }

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, minWidth: 0 }}>
      {filesPill}
      {branchBadge}
      {scopeControl}
      {contextPill}
      {viewControl}
      {refreshButton}
      {threadsPill}
      {threadsButton}
    </View>
  );
}

function TopBarTogglePill({
  icon,
  label,
  active,
  onPress,
  theme,
}: {
  icon: string;
  label: string;
  active: boolean;
  onPress(): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minWidth: 0,
        maxWidth: 160,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? p.selectBorder : p.border,
        backgroundColor: active ? p.selectBg : p.surface2,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      <Icon name={icon} size={12} color={active ? p.accent : p.foregroundMuted} />
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          color: active ? p.foreground : p.foregroundMuted,
          fontSize: p.fontSize.xs,
          fontWeight: "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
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
