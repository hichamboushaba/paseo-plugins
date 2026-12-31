import { Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type Ref, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CommitSummary, DiffScope } from "../shared/contracts.js";
import { commitMeta, CommitPreview } from "./commit-message.js";
import { ContextOptions } from "./context-options.js";
import type { StatusTone } from "./models/thread-status.js";
import { IconButton, LineStats, StatusDot, useTouchTargets, useTruncated } from "./parts.js";
import { MenuItem, MenuSection, Popover } from "./popover.js";
import { palette, type PluginTheme } from "./theme.js";

export type ViewMode = "unified" | "split";

export interface TopBarProps {
  theme: PluginTheme;
  compact: boolean;
  width: number;
  fileCount: number;
  filesOpen: boolean;
  filtered: boolean;
  onToggleFiles(): void;
  scope: DiffScope;
  branch: string | null;
  baseBranch: string | null;
  baseLabel: string | null;
  commits: CommitSummary[];
  onScopeChange(scope: DiffScope): void;
  onScopeTitleCutChange(cut: boolean): void;
  additions: number;
  deletions: number;
  threadCount: number;
  attention: { label: string; tone: StatusTone } | null;
  threadsOpen: boolean;
  onToggleThreads(): void;
  allCollapsed: boolean;
  onToggleCollapseAll(): void;
  view: ViewMode;
  splitAvailable: boolean;
  onViewChange(view: ViewMode): void;
  agentIds: string[];
  mainAgentId: string | null;
  onContextChange(agentId: string | null): void;
  onOpenFind(): void;
  onRefresh(): void;
}

/** The width where the sidebar docks too, so the header and the body change layout together. */
const SINGLE_ROW_MIN_WIDTH = 880;
const PREVIEW_OPEN_DELAY_MS = 120;
/** Longer than opening, so crossing other rows on the way down to an open preview does not replace it. */
const PREVIEW_SWITCH_DELAY_MS = 250;

export function TopBar(props: TopBarProps) {
  const { theme, compact, width, fileCount, filesOpen, filtered, threadCount, attention, threadsOpen } = props;
  const p = palette(theme);
  const touch = useTouchTargets();
  const branchInfo = branchContext(props.branch, props.baseBranch, props.baseLabel, props.scope);
  const hasStats = props.additions > 0 || props.deletions > 0;
  const stacked = compact || (width > 0 && width < SINGLE_ROW_MIN_WIDTH);
  const branch = branchInfo === null ? null : <BranchLabel info={branchInfo} compact={compact} theme={theme} />;
  const stats = <LineStats additions={props.additions} deletions={props.deletions} theme={theme} />;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: p.border, backgroundColor: p.surface0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingHorizontal: 8,
          paddingTop: 4,
          paddingBottom: 3,
        }}
      >
        <BarButton
          icon="FolderTree"
          label={compact ? undefined : "Files"}
          count={fileCount}
          accessibilityLabel={filtered ? `Files, ${fileCount} shown, filtered by folder` : `Files, ${fileCount}`}
          active={filesOpen}
          onPress={props.onToggleFiles}
          theme={theme}
        >
          {filtered ? <Icon name="ListFilter" size={14} color={p.infoText} /> : null}
        </BarButton>
        <ScopeMenu {...props} maxWidth={stacked ? 360 : 240} />
        {stacked ? (
          <View style={{ flex: 1 }} />
        ) : (
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 4 }}
          >
            {branch}
            {stats}
          </View>
        )}
        <BarButton
          icon="MessagesSquare"
          label={compact ? undefined : "Threads"}
          count={threadCount}
          accessibilityLabel={`Threads, ${threadCount} open${attention === null ? "" : `, ${attention.label}`}`}
          active={threadsOpen}
          onPress={props.onToggleThreads}
          theme={theme}
        >
          {attention === null ? null : <StatusDot tone={attention.tone} theme={theme} />}
        </BarButton>
        <MoreMenu {...props} />
      </View>
      {stacked && (branch !== null || hasStats) ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            minHeight: 28,
            paddingBottom: 4,
            // Lines up with the Files icon on the left and the More icon on the right.
            paddingLeft: 19,
            paddingRight: touch ? 17 : 14,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row" }}>{branch}</View>
          {stats}
        </View>
      ) : null}
    </View>
  );
}

interface BranchInfo {
  branch: string;
  target: string | null;
}

function branchContext(
  branch: string | null,
  baseBranch: string | null,
  baseLabel: string | null,
  scope: DiffScope,
): BranchInfo | null {
  if (branch === null) return null;
  if (scope.kind === "commit") return { branch, target: baseLabel };
  if (baseBranch !== null && baseBranch !== branch) return { branch, target: baseBranch };
  if (baseLabel !== null && baseLabel !== branch) return { branch, target: baseLabel };
  return { branch, target: null };
}

function BranchLabel({ info, compact, theme }: { info: BranchInfo; compact: boolean; theme: PluginTheme }) {
  const p = palette(theme);
  return (
    <View style={{ flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
      <View style={{ flexShrink: 0 }}>
        <Icon name="GitBranch" size={14} color={p.foregroundMuted} />
      </View>
      <Text
        numberOfLines={1}
        ellipsizeMode="middle"
        style={{ flexShrink: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.sm }}
      >
        {info.branch}
      </Text>
      {info.target === null ? null : (
        <>
          <View style={{ flexShrink: 0 }}>
            <Icon name="ArrowRight" size={14} color={p.foregroundMuted} />
          </View>
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 0,
              maxWidth: compact ? 120 : 240,
              color: p.foregroundMuted,
              fontSize: p.fontSize.sm,
            }}
          >
            {info.target}
          </Text>
        </>
      )}
    </View>
  );
}

function BarButton({
  icon,
  label,
  count,
  accessibilityLabel,
  active,
  onPress,
  theme,
  children,
}: {
  icon: string;
  label?: string;
  count: number;
  accessibilityLabel: string;
  active: boolean;
  onPress(): void;
  theme: PluginTheme;
  children?: ReactNode;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ expanded: active }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: touch ? 44 : 28,
        minWidth: touch ? 44 : undefined,
        justifyContent: "center",
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? "transparent" : p.borderStrong,
        backgroundColor: active ? p.surface3 : "transparent",
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={14} color={active ? p.foreground : p.foregroundMuted} />
      <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500" }}>
        {label === undefined ? count : `${label} (${count})`}
      </Text>
      {children}
    </Pressable>
  );
}

function scopeTitle(scope: DiffScope, commits: CommitSummary[]): string {
  if (scope.kind === "uncommitted") return "Uncommitted";
  if (scope.kind === "base") return "All changes";
  return commits.find((commit) => commit.sha === scope.sha)?.subject ?? scope.sha.slice(0, 7);
}

function ScopeMenu({
  theme,
  compact,
  scope,
  branch,
  baseBranch,
  baseLabel,
  commits,
  onScopeChange,
  onScopeTitleCutChange,
  maxWidth,
}: TopBarProps & { maxWidth: number }) {
  const p = palette(theme);
  const [open, setOpen] = useState(false);
  const [previewSha, setPreviewSha] = useState<string | null>(null);
  const previewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const triggerRef = useRef<View | null>(null);
  const title = scopeTitle(scope, commits);
  const titleText = useTruncated(title);
  useLayoutEffect(() => onScopeTitleCutChange(titleText.truncated), [onScopeTitleCutChange, titleText.truncated]);
  const keepPreview = () => clearTimeout(previewTimer.current);
  const showPreviewSoon = (sha: string | null) => {
    clearTimeout(previewTimer.current);
    const delay = previewSha === null ? PREVIEW_OPEN_DELAY_MS : PREVIEW_SWITCH_DELAY_MS;
    previewTimer.current = setTimeout(() => setPreviewSha(sha), delay);
  };
  const clearPreview = useCallback(() => {
    clearTimeout(previewTimer.current);
    setPreviewSha(null);
  }, []);
  useEffect(() => () => clearTimeout(previewTimer.current), []);
  const close = useCallback(() => {
    setOpen(false);
    clearPreview();
  }, [clearPreview]);
  const pick = (next: DiffScope) => {
    close();
    onScopeChange(next);
  };
  const previewCommit = commits.find((commit) => commit.sha === previewSha);
  const targetBase = scope.kind === "base" ? (baseLabel ?? baseBranch) : baseBranch;
  const comparison = targetBase !== null ? `vs ${targetBase}` : null;
  const shrinkable = scope.kind === "commit";
  return (
    <>
      <Pressable
        ref={triggerRef as Ref<View>}
        accessibilityRole="button"
        accessibilityLabel={`Showing ${title}. Change what the diff shows`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          flexShrink: shrinkable ? 1 : 0,
          minWidth: shrinkable ? 0 : undefined,
          maxWidth: shrinkable ? maxWidth : undefined,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: compact ? 44 : 28,
          paddingHorizontal: 12,
          borderRadius: 999,
          backgroundColor: p.surface3,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text
          ref={titleText.ref}
          onLayout={titleText.onLayout}
          numberOfLines={1}
          style={{
            flexShrink: shrinkable ? 1 : 0,
            color: p.foreground,
            fontSize: p.fontSize.sm,
            fontWeight: "500",
          }}
        >
          {title}
        </Text>
        <View style={{ flexShrink: 0 }}>
          <Icon name="ChevronDown" size={14} color={p.foregroundMuted} />
        </View>
      </Pressable>
      <Popover
        title="Show changes"
        open={open}
        triggerRef={triggerRef}
        width={420}
        compact={compact}
        theme={theme}
        onClose={close}
        onPointerLeave={clearPreview}
        onFooterEnter={keepPreview}
        footer={
          commits.length === 0 ? undefined : previewCommit === undefined ? null : (
            <CommitPreview key={previewCommit.sha} commit={previewCommit} theme={theme} />
          )
        }
      >
        <MenuItem
          icon="GitBranch"
          label="All changes"
          hint={[branch ?? "This branch", comparison].filter(Boolean).join(" ")}
          selected={scope.kind === "base"}
          onPress={() => pick({ kind: "base" })}
          onHover={() => showPreviewSoon(null)}
          theme={theme}
        />
        <MenuItem
          icon="FilePen"
          label="Uncommitted"
          hint="Not committed yet"
          selected={scope.kind === "uncommitted"}
          onPress={() => pick({ kind: "uncommitted" })}
          onHover={() => showPreviewSoon(null)}
          theme={theme}
        />
        {commits.length === 0 ? null : <MenuSection label="Commits" theme={theme} />}
        {commits.map((commit) => (
          <MenuItem
            key={commit.sha}
            icon="GitCommitHorizontal"
            label={commit.subject}
            labelLines={2}
            hint={commitMeta(commit)}
            hintIcon={commit.body === "" ? undefined : "AlignLeft"}
            selected={scope.kind === "commit" && scope.sha === commit.sha}
            onPress={() => pick({ kind: "commit", sha: commit.sha })}
            onHover={(cut) => showPreviewSoon(cut || commit.body !== "" ? commit.sha : null)}
            highlighted={commit.sha === previewSha}
            theme={theme}
          />
        ))}
      </Popover>
    </>
  );
}

function MoreMenu({
  theme,
  compact,
  allCollapsed,
  onToggleCollapseAll,
  view,
  splitAvailable,
  onViewChange,
  agentIds,
  mainAgentId,
  onContextChange,
  onOpenFind,
  onRefresh,
}: TopBarProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<View | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const run = (action: () => void) => {
    setOpen(false);
    action();
  };
  return (
    <>
      <IconButton
        icon="Ellipsis"
        label="More options"
        active={open}
        buttonRef={triggerRef}
        onPress={() => setOpen(true)}
        theme={theme}
      />
      <Popover
        title="Diff options"
        open={open}
        triggerRef={triggerRef}
        align="right"
        compact={compact}
        theme={theme}
        onClose={close}
      >
        <MenuItem icon="Search" label="Find in diff" onPress={() => run(onOpenFind)} theme={theme} />
        <MenuItem
          icon={allCollapsed ? "ChevronsUpDown" : "ChevronsDownUp"}
          label={allCollapsed ? "Expand all files" : "Collapse all files"}
          onPress={() => run(onToggleCollapseAll)}
          theme={theme}
        />
        <MenuItem icon="RefreshCw" label="Refresh" onPress={() => run(onRefresh)} theme={theme} />
        {splitAvailable ? (
          <>
            <MenuSection label="Layout" theme={theme} />
            <MenuItem
              icon="Rows3"
              label="Unified"
              selected={view === "unified"}
              onPress={() => run(() => onViewChange("unified"))}
              theme={theme}
            />
            <MenuItem
              icon="Columns2"
              label="Split"
              selected={view === "split"}
              onPress={() => run(() => onViewChange("split"))}
              theme={theme}
            />
          </>
        ) : null}
        <MenuSection label="Context for new threads" theme={theme} />
        <ContextOptions
          agentIds={agentIds}
          mainAgentId={mainAgentId}
          onSelect={(agentId) => run(() => onContextChange(agentId))}
          theme={theme}
        />
      </Popover>
    </>
  );
}
