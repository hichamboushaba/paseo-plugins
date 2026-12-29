import type { PluginTheme } from "@getpaseo/plugin";
import type { ProjectRef } from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, ProviderIcon, TextInput } from "@getpaseo/plugin/client/ui";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeSyntheticEvent,
  type TextInputKeyPressEventData,
} from "react-native";
import type { GroupColor, LayoutDensity } from "../shared/layout.js";
import { groupColorValue, isLucideGroupIcon } from "./group-appearance.js";
import {
  CHEVRON_SLOT_WIDTH,
  dividerHeight,
  emptyFoldHeight,
  groupHeadingHeight,
  guideLineLeft,
  headingHeight,
  hostHeadingHeight,
  ICON_SLOT_WIDTH,
  prLineHeight,
  projectHeadingHeight,
  ROW_BORDER_RADIUS,
  ROW_GAP,
  ROW_HORIZONTAL_MARGIN,
  ROW_PADDING_RIGHT,
  rowBaseHeight,
  rowPaddingLeft,
  type FontSizes,
} from "./metrics.js";
import { splitBranchForMiddleTruncation } from "./model/branch.js";
import { isDraggableRow } from "./model/drop.js";
import { attachRowHover } from "./web.js";
import { formatRelativeTime } from "./model/time.js";
import type { PullRequest, Row, StatusBucket, ThreadState } from "./model/types.js";
import {
  diffStatColors,
  HollowStatusRing,
  isLightTheme,
  mergedPrColor,
  NeedsInputAlert,
  providerBrandColor,
  StateMark,
  subordinateInkColor,
} from "./status-indicator.js";

export type DropPosition = "before" | "after" | "inside" | null;

const IS_WEB = Platform.OS === "web";

function useInlineRename(
  isEditing: boolean,
  initialValue: string,
  rowKey: string,
  onEditCommit?: (rowKey: string, title: string) => void,
  onEditCancel?: () => void,
) {
  const [draft, setDraft] = useState(initialValue);
  const prevEditingRef = useRef(false);
  const finishedRef = useRef(false);
  const editStartedAtRef = useRef(0);
  const inputRef = useRef<{ focus?: () => void } | null>(null);

  useEffect(() => {
    if (isEditing && !prevEditingRef.current) {
      setDraft(initialValue);
      finishedRef.current = false;
      editStartedAtRef.current = Date.now();
      const timer = setTimeout(() => {
        inputRef.current?.focus?.();
      }, 0);
      prevEditingRef.current = true;
      return () => clearTimeout(timer);
    }
    prevEditingRef.current = isEditing;
  }, [isEditing, initialValue]);

  const handleSubmit = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onEditCommit?.(rowKey, draft);
  }, [onEditCommit, rowKey, draft]);

  const handleCancel = useCallback(() => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onEditCancel?.();
  }, [onEditCancel]);

  const handleBlur = useCallback(() => {
    if (Date.now() - editStartedAtRef.current < 150) return;
    handleSubmit();
  }, [handleSubmit]);

  const handleKeyPress = useCallback(
    (event: NativeSyntheticEvent<TextInputKeyPressEventData>) => {
      if (event.nativeEvent.key === "Escape") {
        handleCancel();
      }
    },
    [handleCancel],
  );

  const setInputRef = useCallback((node: unknown) => {
    inputRef.current = node as { focus?: () => void } | null;
  }, []);

  return { draft, setDraft, setInputRef, handleSubmit, handleBlur, handleKeyPress };
}

const CountChip = memo(function CountChip({
  count,
  theme,
}: {
  count: number;
  theme: PluginTheme;
}) {
  return (
    <View style={[styles.countChip, { backgroundColor: theme.colors.surface2 }]}>
      <Text style={[styles.countChipText, { color: theme.colors.foregroundMuted }]}>
        {count}
      </Text>
    </View>
  );
});

const GroupMark = memo(function GroupMark({
  icon,
  color,
}: {
  icon: string;
  color: string;
}) {
  return (
    <View style={styles.groupBadge}>
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: color, opacity: 0.16 },
        ]}
      />
      {isLucideGroupIcon(icon) ? (
        <Icon name={icon} size={11} color={color} />
      ) : (
        <Text style={styles.groupEmoji}>{icon}</Text>
      )}
    </View>
  );
});

const IndentGuides = memo(function IndentGuides({
  depth,
  color,
  widths,
}: {
  depth: number;
  widths: number[];
  color: string;
}) {
  if (depth <= 0) return null;
  const guides: ReactNode[] = [];
  for (let level = 0; level < depth; level += 1) {
    guides.push(
      <View
        key={level}
        pointerEvents="none"
        style={[
          styles.guideLine,
          { left: guideLineLeft(level, widths[level]), backgroundColor: color },
        ]}
      />,
    );
  }
  return <>{guides}</>;
});

const DropOverlay = memo(function DropOverlay({
  position,
  color,
}: {
  position: DropPosition;
  color: string;
}) {
  if (position === "before") {
    return (
      <View
        pointerEvents="none"
        style={[styles.dropBar, styles.dropBarBefore, { backgroundColor: color }]}
      />
    );
  }
  if (position === "after") {
    return (
      <View
        pointerEvents="none"
        style={[styles.dropBar, styles.dropBarAfter, { backgroundColor: color }]}
      />
    );
  }
  if (position === "inside") {
    return (
      <View
        pointerEvents="none"
        style={[styles.dropInsideBorder, { borderColor: color }]}
      >
        <View
          style={[styles.dropInsideFill, { backgroundColor: color }]}
        />
      </View>
    );
  }
  return null;
});

const Chevron = memo(function Chevron({
  collapsed,
  color,
  visible = true,
}: {
  collapsed: boolean;
  color: string;
  visible?: boolean;
}) {
  if (!visible) {
    return <View style={styles.chevronSlot} />;
  }
  return (
    <View
      style={[
        styles.chevronSlot,
        collapsed ? undefined : styles.chevronExpanded,
      ]}
    >
      <Icon name="ChevronRight" size={12} color={color} />
    </View>
  );
});

const OfflineBadge = memo(function OfflineBadge({
  theme,
  fontSizes,
}: {
  theme: PluginTheme;
  fontSizes: FontSizes;
}) {
  return (
    <View
      style={[
        styles.offlineBadge,
        {
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: Math.max(10, fontSizes.xs - 1),
          lineHeight: fontSizes.xs + 1,
        }}
      >
        offline
      </Text>
    </View>
  );
});

const ActionIconButton = memo(function ActionIconButton({
  iconName,
  label,
  color,
  hoverBg,
  compact,
  onPress,
}: {
  iconName: string;
  label: string;
  color: string;
  hoverBg: string;
  compact: boolean;
  onPress: (x?: number, y?: number) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const handlePress = useCallback(
    (event?: {
      stopPropagation?: () => void;
      nativeEvent?: { pageX?: number; pageY?: number };
    }) => {
      event?.stopPropagation?.();
      onPress(event?.nativeEvent?.pageX, event?.nativeEvent?.pageY);
    },
    [onPress],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={compact ? 6 : 2}
      onPress={handlePress}
      onHoverIn={IS_WEB && !compact ? () => setHovered(true) : undefined}
      onHoverOut={IS_WEB && !compact ? () => setHovered(false) : undefined}
      style={[
        styles.actionButton,
        compact ? styles.actionButtonCompact : undefined,
        hovered ? { backgroundColor: hoverBg } : undefined,
      ]}
    >
      <Icon name={iconName} size={compact ? 15 : 13} color={color} />
    </Pressable>
  );
});

function formatDiffCount(count: number): string {
  if (count < 1000) return String(count);
  const thousands = count / 1000;
  return `${thousands < 10 ? thousands.toFixed(1).replace(/\.0$/, "") : Math.round(thousands)}k`;
}

function formatSubagentLabel(
  total: number,
  running: number,
  needsInput: number,
  failed: number,
  waiting: number,
  childrenVisible: boolean,
): string {
  const parts: string[] = [`${total} ${total === 1 ? "subagent" : "subagents"}`];
  if (needsInput > 0) parts.push(`${needsInput} needs input`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (running > 0) parts.push(`${running} running`);
  if (waiting > 0) parts.push(`${waiting} waiting`);
  return `${parts.join(", ")}. ${childrenVisible ? "Fold" : "Unfold"}`;
}

const SubagentCapsule = memo(function SubagentCapsule({
  rowKey,
  total,
  running,
  needsInput,
  failed,
  waiting,
  childrenVisible,
  compact,
  theme,
  fontSizes,
  onToggle,
}: {
  rowKey: string;
  total: number;
  running: number;
  needsInput: number;
  failed: number;
  waiting: number;
  childrenVisible: boolean;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onToggle?: (rowKey: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const interactive = Boolean(onToggle);

  const handlePress = useCallback(
    (event?: { stopPropagation?: () => void }) => {
      event?.stopPropagation?.();
      onToggle?.(rowKey);
    },
    [onToggle, rowKey],
  );

  const markSize = compact ? 12 : 10;
  const failedIconSize = compact ? 12 : 11;
  const chevronSize = compact ? 14 : 11;
  const capsuleFontSize = compact
    ? Math.round(13 * (fontSizes.base / 14))
    : Math.max(10, Math.min(11, fontSizes.xs));
  const textStyle = [
    styles.subagentCapsuleText,
    { fontSize: capsuleFontSize, lineHeight: capsuleFontSize + 2 },
  ];

  let borderColor: string | null = null;
  let overlayColor: string | null = null;
  let overlayOpacity = 0;
  let textColor = theme.colors.foregroundMuted;
  let chevronColor = theme.colors.foregroundMuted;
  let solidBg: string | undefined;
  let content: ReactNode;

  if (needsInput > 0) {
    overlayColor = theme.colors.statusWarning;
    overlayOpacity = 0.17;
    textColor = theme.colors.statusWarning;
    chevronColor = theme.colors.statusWarning;
    content = (
      <>
        <NeedsInputAlert theme={theme} size={markSize} />
        <Text numberOfLines={1} style={[...textStyle, { color: textColor }]}>
          {String(needsInput)}
        </Text>
        {failed > 0 ? (
          <>
            <View style={styles.capsulePairGap}>
              <Icon name="CircleX" size={failedIconSize} color={theme.colors.statusDanger} />
            </View>
            <Text numberOfLines={1} style={[...textStyle, { color: theme.colors.statusDanger }]}>
              {String(failed)}
            </Text>
          </>
        ) : null}
        {running > 0 ? (
          <>
            <View style={styles.capsulePairGap}>
              <HollowStatusRing color={theme.colors.statusSuccess} size={markSize} />
            </View>
            <Text numberOfLines={1} style={[...textStyle, { color: theme.colors.foreground }]}>
              {String(running)}
            </Text>
          </>
        ) : null}
      </>
    );
  } else if (failed > 0) {
    overlayColor = theme.colors.statusDanger;
    overlayOpacity = 0.17;
    textColor = theme.colors.statusDanger;
    chevronColor = theme.colors.statusDanger;
    content = (
      <>
        <Icon name="CircleX" size={failedIconSize} color={theme.colors.statusDanger} />
        <Text numberOfLines={1} style={[...textStyle, { color: textColor }]}>
          {String(failed)}
        </Text>
        {running > 0 ? (
          <>
            <View style={styles.capsulePairGap}>
              <HollowStatusRing color={theme.colors.statusSuccess} size={markSize} />
            </View>
            <Text numberOfLines={1} style={[...textStyle, { color: theme.colors.foreground }]}>
              {String(running)}
            </Text>
          </>
        ) : null}
      </>
    );
  } else if (running > 0) {
    overlayColor = theme.colors.statusSuccess;
    overlayOpacity = 0.17;
    textColor = theme.colors.statusSuccess;
    chevronColor = theme.colors.statusSuccess;
    content = (
      <>
        <HollowStatusRing color={theme.colors.statusSuccess} size={markSize} />
        <Text numberOfLines={1} style={[...textStyle, { color: textColor }]}>
          {String(running)}
        </Text>
        {waiting > 0 ? (
          <>
            <View style={styles.capsulePairGap}>
              <Icon name="CircleDashed" size={markSize} color={theme.colors.foregroundMuted} />
            </View>
            <Text numberOfLines={1} style={[...textStyle, { color: theme.colors.foreground }]}>
              {String(waiting)}
            </Text>
          </>
        ) : null}
      </>
    );
  } else if (waiting > 0) {
    overlayColor = theme.colors.statusWarning;
    overlayOpacity = 0.1;
    content = (
      <>
        <Icon name="CircleDashed" size={markSize} color={theme.colors.foregroundMuted} />
        <Text numberOfLines={1} style={[...textStyle, { color: textColor }]}>
          {String(waiting)}
        </Text>
      </>
    );
  } else if (childrenVisible) {
    borderColor = theme.colors.border;
    content = (
      <Text numberOfLines={1} style={[...textStyle, { color: textColor }]}>
        {String(total)}
      </Text>
    );
  } else {
    solidBg = theme.colors.surface2;
    content = (
      <Text numberOfLines={1} style={[...textStyle, { color: textColor }]}>
        {String(total)}
      </Text>
    );
  }

  const label = formatSubagentLabel(
    total,
    running,
    needsInput,
    failed,
    waiting,
    childrenVisible,
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !interactive }}
      disabled={!interactive}
      hitSlop={
        compact
          ? { top: 7, bottom: 7, left: 6, right: 6 }
          : { top: 3, bottom: 3, left: 2, right: 2 }
      }
      onPress={interactive ? handlePress : undefined}
      onHoverIn={IS_WEB && !compact && interactive ? () => setHovered(true) : undefined}
      onHoverOut={IS_WEB && !compact && interactive ? () => setHovered(false) : undefined}
      style={[
        styles.subagentCapsule,
        compact ? styles.subagentCapsuleCompact : undefined,
        borderColor !== null
          ? { borderWidth: 1, borderColor, backgroundColor: "transparent" }
          : { borderWidth: 0 },
        solidBg !== undefined ? { backgroundColor: solidBg } : undefined,
        hovered && interactive ? styles.subagentCapsuleHovered : undefined,
      ]}
    >
      {overlayColor !== null ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: overlayColor, opacity: overlayOpacity },
          ]}
        />
      ) : null}
      {childrenVisible && overlayColor !== null ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: compact ? 13 : 9,
              borderWidth: 1,
              borderColor: overlayColor,
              opacity: 0.34,
            },
          ]}
        />
      ) : null}
      {content}
      <View style={styles.capsuleChevron}>
        <Icon
          name={childrenVisible ? "ChevronDown" : "ChevronRight"}
          size={chevronSize}
          color={chevronColor}
        />
      </View>
    </Pressable>
  );
});

const SecondaryLine = memo(function SecondaryLine({
  projectName,
  branchName,
  worktree,
  prNumber,
  prUrl,
  prState,
  prChecks,
  prFailedChecks,
  prReviewDecision,
  prHasConflicts,
  showPrChecks,
  showPrReview,
  showPrConflicts,
  diffAdditions,
  diffDeletions,
  indentLeft,
  compact,
  theme,
  fontSizes,
  onOpenPullRequest,
}: {
  projectName: string | null;
  branchName: string | null;
  worktree: boolean;
  prNumber: number | null;
  prUrl: string | null;
  prState: PullRequest["state"] | null;
  prChecks: PullRequest["checks"] | null;
  prFailedChecks: number;
  prReviewDecision: PullRequest["reviewDecision"];
  prHasConflicts: boolean;
  showPrChecks: boolean;
  showPrReview: boolean;
  showPrConflicts: boolean;
  diffAdditions: number;
  diffDeletions: number;
  indentLeft: number;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onOpenPullRequest?: (url: string) => void;
}) {
  const handlePress = useCallback(
    (event?: { stopPropagation?: () => void }) => {
      event?.stopPropagation?.();
      if (prUrl !== null) onOpenPullRequest?.(prUrl);
    },
    [onOpenPullRequest, prUrl],
  );

  const hasProject = projectName !== null && projectName.length > 0;
  const hasBranch = branchName !== null && branchName.length > 0;
  const hasPr = prNumber !== null && prUrl !== null && prState !== null;
  const hasDiff = diffAdditions > 0 || diffDeletions > 0;
  if (!hasProject && !hasBranch && !hasPr && !hasDiff) return null;

  const height = prLineHeight(compact, fontSizes);
  const secFontSize = compact
    ? Math.round(12 * (fontSizes.base / 14))
    : fontSizes.xs;
  const textStyle = {
    fontSize: secFontSize,
    lineHeight: secFontSize + 2,
  };
  const mutedTextStyle = {
    color: theme.colors.foregroundMuted,
    ...textStyle,
  };

  let stateIcon = "GitPullRequest";
  let stateColor = theme.colors.statusSuccess;
  if (prState === "merged") {
    stateIcon = "GitMerge";
    stateColor = mergedPrColor(theme);
  } else if (prState === "draft") {
    stateIcon = "GitPullRequestDraft";
    stateColor = theme.colors.foregroundMuted;
  } else if (prState === "closed") {
    stateIcon = "GitPullRequestClosed";
    stateColor = theme.colors.statusDanger;
  }

  const prLabel = prState === "merged" ? `#${prNumber} Merged` : `#${prNumber}`;
  const segments: { key: string; shrink: "none" | "low" | "high" | "first"; node: ReactNode }[] = [];

  if (hasProject) {
    segments.push({
      key: "project",
      shrink: "low",
      node: (
        <Text numberOfLines={1} style={[mutedTextStyle, styles.secondaryShrink]}>
          {projectName}
        </Text>
      ),
    });
  }

  if (hasBranch && branchName !== null) {
    const split = splitBranchForMiddleTruncation(branchName, 12);
    segments.push({
      key: "branch",
      shrink: hasProject ? "first" : "high",
      node: (
        <View style={[styles.branchSegment, styles.secondaryShrink]}>
          <View style={styles.secondaryFixed}>
            <Icon
              name={worktree ? "FolderGit2" : "GitBranch"}
              size={worktree ? secFontSize + 1 : secFontSize}
              color={theme.colors.foregroundMuted}
            />
          </View>
          {split === null ? (
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[mutedTextStyle, styles.secondaryShrink]}
            >
              {branchName}
            </Text>
          ) : (
            <View style={styles.branchMiddleWrap}>
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[mutedTextStyle, styles.secondaryShrink]}
              >
                {split.head}
              </Text>
              <Text numberOfLines={1} style={[mutedTextStyle, styles.secondaryFixed]}>
                {split.tail}
              </Text>
            </View>
          )}
        </View>
      ),
    });
  }

  if (hasPr) {
    const hasPrBadge = prState === "open" || prState === "merged";
    let checksNode: ReactNode = null;
    if (showPrChecks) {
      if (prChecks === "passed") {
        checksNode = (
          <View accessibilityLabel="Checks passed" style={styles.secondaryFixed}>
            <Icon name="CircleCheck" size={secFontSize} color={theme.colors.statusSuccess} />
          </View>
        );
      } else if (prChecks === "running") {
        checksNode = (
          <View accessibilityLabel="Checks running" style={styles.secondaryFixed}>
            <Icon name="CircleDashed" size={secFontSize} color={theme.colors.statusWarning} />
          </View>
        );
      } else if (prChecks === "failed") {
        const failText = prFailedChecks > 0 ? `${prFailedChecks} failed` : "failed";
        checksNode = (
          <View
            accessibilityLabel={`Checks ${failText}`}
            style={[styles.secondaryInline, styles.secondaryFixed]}
          >
            <Icon name="CircleX" size={secFontSize} color={theme.colors.statusDanger} />
            <Text numberOfLines={1} style={{ color: theme.colors.statusDanger, ...textStyle }}>
              {failText}
            </Text>
          </View>
        );
      }
    }

    let reviewOrConflict: { text: string; color: string } | null = null;
    if (prState === "open" || prState === "draft") {
      if (prHasConflicts && showPrConflicts) {
        reviewOrConflict = { text: "Conflicts", color: theme.colors.statusDanger };
      } else if (showPrReview && prReviewDecision === "changes_requested") {
        reviewOrConflict = {
          text: "Changes requested",
          color: theme.colors.statusWarning,
        };
      } else if (showPrReview && prReviewDecision === "approved") {
        reviewOrConflict = { text: "Approved", color: theme.colors.statusSuccess };
      }
    }

    segments.push({
      key: "pr",
      shrink: reviewOrConflict !== null ? "low" : "none",
      node: (
        <View
          style={[
            styles.secondaryGroup,
            reviewOrConflict !== null ? styles.secondaryShrink : styles.secondaryFixed,
          ]}
        >
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open pull request #${prNumber}`}
            hitSlop={4}
            onPress={handlePress}
            style={({ pressed }) => [
              styles.secondaryInline,
              styles.secondaryFixed,
              hasPrBadge
                ? [styles.prBadge, compact ? styles.prBadgeCompact : undefined]
                : undefined,
              pressed ? styles.secondaryPressed : undefined,
            ]}
          >
            {hasPrBadge ? (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: stateColor, opacity: 0.11 },
                ]}
              />
            ) : null}
            <Icon name={stateIcon} size={secFontSize} color={stateColor} />
            <Text
              numberOfLines={1}
              style={{
                color: stateColor,
                fontWeight: "500",
                ...textStyle,
              }}
            >
              {prLabel}
            </Text>
          </Pressable>
          {checksNode}
          {reviewOrConflict !== null ? (
            <View style={styles.secondaryShrink}>
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{
                  color: reviewOrConflict.color,
                  fontWeight: "500",
                  ...textStyle,
                }}
              >
                {reviewOrConflict.text}
              </Text>
            </View>
          ) : null}
        </View>
      ),
    });
  }

  if (hasDiff) {
    const diffColors = diffStatColors(theme);
    const diffFontSize = compact ? 11.5 : 10.5;
    const diffTextStyle = {
      fontSize: diffFontSize,
      lineHeight: diffFontSize + 2,
      opacity: 0.82,
      fontVariant: ["tabular-nums"] as ("tabular-nums")[],
    };
    segments.push({
      key: "diff",
      shrink: "none",
      node: (
        <View style={[styles.secondaryDiff, styles.secondaryFixed]}>
          {diffAdditions > 0 ? (
            <Text numberOfLines={1} style={{ color: diffColors.add, ...diffTextStyle }}>
              +{formatDiffCount(diffAdditions)}
            </Text>
          ) : null}
          {diffDeletions > 0 ? (
            <Text numberOfLines={1} style={{ color: diffColors.del, ...diffTextStyle }}>
              −{formatDiffCount(diffDeletions)}
            </Text>
          ) : null}
        </View>
      ),
    });
  }

  return (
    <View style={[styles.secondaryLine, { height, paddingLeft: indentLeft }]}>
      {segments.map((segment) => (
        <View
          key={segment.key}
          style={[
            styles.secondarySegment,
            segment.shrink === "first"
              ? styles.secondaryShrinkFirst
              : segment.shrink === "high"
                ? styles.secondaryShrinkHigh
                : segment.shrink === "low"
                  ? styles.secondaryShrink
                  : styles.secondaryFixed,
          ]}
        >
          {segment.node}
        </View>
      ))}
    </View>
  );
});

interface RowFrameProps {
  rowKey: string;
  draggable: boolean;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  height: number;
  selected: boolean;
  selectedInside?: boolean;
  compact: boolean;
  dropPosition: DropPosition;
  theme: PluginTheme;
  accessibilityLabel: string;
  onPress?: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
  hovered: boolean;
  onHoverChange?: (hovered: boolean) => void;
  children: ReactNode;
}

const RowFrame = memo(function RowFrame({
  rowKey,
  draggable,
  depth,
  showIndentGuides,
  indentGuideWidths,
  height,
  selected,
  selectedInside = false,
  compact,
  dropPosition,
  theme,
  accessibilityLabel,
  onPress,
  onLongPress,
  onRegisterRow,
  hovered,
  onHoverChange,
  children,
}: RowFrameProps) {
  const outerNodeRef = useRef<unknown>(null);
  const onHoverChangeRef = useRef(onHoverChange);
  onHoverChangeRef.current = onHoverChange;
  const hoverEnabled = IS_WEB && !compact && Boolean(onHoverChange);

  const registerRef = useCallback(
    (node: unknown) => {
      outerNodeRef.current = node;
      onRegisterRow?.(node, rowKey, draggable);
    },
    [onRegisterRow, rowKey, draggable],
  );

  useEffect(() => {
    if (!hoverEnabled || !outerNodeRef.current) return;
    const detach = attachRowHover(outerNodeRef.current, (next) => {
      onHoverChangeRef.current?.(next);
    });
    return () => {
      detach();
      onHoverChangeRef.current?.(false);
    };
  }, [hoverEnabled, rowKey]);

  const handlePress = useCallback(() => {
    onPress?.(rowKey);
  }, [onPress, rowKey]);

  const handleLongPress = useCallback(
    (event?: { nativeEvent?: { pageX?: number; pageY?: number } }) => {
      onLongPress?.(rowKey, event?.nativeEvent?.pageX, event?.nativeEvent?.pageY);
    },
    [onLongPress, rowKey],
  );

  const bgColor = selected
    ? theme.colors.surface2
    : selectedInside || hovered
      ? theme.colors.surface1
      : "transparent";

  return (
    <View
      ref={registerRef}
      style={[
        styles.rowOuter,
        {
          height,
          backgroundColor: bgColor,
        },
      ]}
    >
      {showIndentGuides ? <IndentGuides depth={depth} widths={indentGuideWidths} color={theme.colors.surface2} /> : null}
      {selectedInside ? (
        <View
          pointerEvents="none"
          style={[styles.selectedInsideBar, { backgroundColor: theme.colors.statusSuccess }]}
        />
      ) : null}
      <Pressable
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityLabel={accessibilityLabel}
        onPress={onPress ? handlePress : undefined}
        // CRITICAL: never pass onLongPress on web; React Native Web swallows clicks after held press.
        onLongPress={IS_WEB || !onLongPress ? undefined : handleLongPress}
        style={[
          styles.rowPressable,
          {
            paddingLeft: rowPaddingLeft(depth),
            paddingRight: ROW_PADDING_RIGHT,
          },
        ]}
      >
        {children}
      </Pressable>
      <DropOverlay position={dropPosition} color={theme.colors.accent} />
    </View>
  );
});

const PinnedRowView = memo(function PinnedRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  collapsed,
  state,
  selected,
  count,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  count: number;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = headingHeight(compact, density);
  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={`Pinned, ${count} threads`}
      onPress={onPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        <View style={styles.iconSlot}>
          <Icon name="Pin" size={12} color={theme.colors.foregroundMuted} />
        </View>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.headingLabelInline,
            styles.headingText,
            {
              color: theme.colors.foregroundMuted,
              fontSize: compact ? Math.round(13 * (fontSizes.base / 14)) : fontSizes.sm,
            },
          ]}
        >
          Pinned
        </Text>
        {showHeadingCounts && count > 0 ? <CountChip count={count} theme={theme} /> : null}
        <View style={styles.headingSpacer} />
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {collapsed ? <StateMark state={state} theme={theme} /> : null}
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} />
        </View>
      </View>
    </RowFrame>
  );
});

const NoProjectRowView = memo(function NoProjectRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  collapsed,
  state,
  selected,
  count,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  count: number;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = headingHeight(compact, density);
  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={`No project, ${count} ${count === 1 ? "chat" : "chats"}`}
      onPress={onPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        <View style={styles.iconSlot}>
          <Icon name="MessageSquare" size={12} color={theme.colors.foregroundMuted} />
        </View>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.headingLabelInline,
            styles.headingText,
            {
              color: theme.colors.foregroundMuted,
              fontSize: compact ? Math.round(13 * (fontSizes.base / 14)) : fontSizes.sm,
            },
          ]}
        >
          No project
        </Text>
        {showHeadingCounts && count > 0 ? <CountChip count={count} theme={theme} /> : null}
        <View style={styles.headingSpacer} />
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {collapsed ? <StateMark state={state} theme={theme} /> : null}
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} />
        </View>
      </View>
    </RowFrame>
  );
});

const BUCKET_STATES: Record<StatusBucket, ThreadState> = {
  needs_you: "needs_input",
  running: "running",
  waiting: "waiting",
  unread: "unread",
  idle: "none",
};

const StatusSectionRowView = memo(function StatusSectionRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  bucket,
  label,
  collapsed,
  selected,
  count,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  bucket: StatusBucket;
  label: string;
  collapsed: boolean;
  selected: boolean;
  count: number;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = headingHeight(compact, density);
  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={`${label}, ${count} ${count === 1 ? "thread" : "threads"}`}
      onPress={onPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        {bucket === "idle" ? (
          <View style={styles.iconSlot}>
            <View style={[styles.idleRing, { borderColor: theme.colors.foregroundMuted }]} />
          </View>
        ) : (
          <StateMark state={BUCKET_STATES[bucket]} theme={theme} />
        )}
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.headingLabelInline,
            styles.headingText,
            {
              color: theme.colors.foregroundMuted,
              fontSize: compact ? Math.round(13 * (fontSizes.base / 14)) : fontSizes.sm,
            },
          ]}
        >
          {label}
        </Text>
        {showHeadingCounts && count > 0 ? <CountChip count={count} theme={theme} /> : null}
        <View style={styles.headingSpacer} />
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} />
        </View>
      </View>
    </RowFrame>
  );
});

const GroupRowView = memo(function GroupRowView({
  rowKey,
  draggable,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  name,
  color,
  icon,
  count,
  collapsed,
  state,
  selected,
  compact,
  density,
  dropPosition,
  isEditing,
  theme,
  fontSizes,
  onPress,
  onLongPress,
  onOpenMenu,
  onEditCommit,
  onEditCancel,
  onRegisterRow,
}: {
  rowKey: string;
  draggable: boolean;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  name: string;
  color: GroupColor | null;
  icon: string | null;
  count: number;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  isEditing: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onEditCommit?: (rowKey: string, title: string) => void;
  onEditCancel?: () => void;
  onUnhideProject?: (hiddenKeys: readonly string[]) => void;
  onUnhideAllProjects?: () => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const { draft: draftName, setDraft: setDraftName, setInputRef, handleSubmit, handleBlur, handleKeyPress } =
    useInlineRename(isEditing, name, rowKey, onEditCommit, onEditCancel);

  const height = groupHeadingHeight(compact, density);
  const tintColor = color && color !== "gray" ? groupColorValue(color, theme) : theme.colors.foregroundMuted;
  const groupFontSize = compact ? Math.round(12.5 * (fontSizes.base / 14)) : 11.5;
  const showMenuBtn = !isEditing && Boolean(onOpenMenu) && IS_WEB && (compact || hovered);
  const showTrailingMeta = !isEditing && (!hovered || compact || !IS_WEB);
  const handleMenu = useCallback(
    (x?: number, y?: number) => {
      onOpenMenu?.(rowKey, x, y);
    },
    [onOpenMenu, rowKey],
  );

  const handlePress = useCallback(
    (key: string) => {
      if (isEditing) return;
      onPress(key);
    },
    [isEditing, onPress],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={draggable && !isEditing}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={`Group ${name}`}
      onPress={handlePress}
      onLongPress={isEditing ? undefined : onLongPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        {!isEditing && icon !== null && icon.length > 0 ? (
          <GroupMark icon={icon} color={tintColor} />
        ) : null}
        {isEditing ? (
          <TextInput
            ref={setInputRef}
            autoFocus
            value={draftName}
            onChangeText={setDraftName}
            onSubmitEditing={handleSubmit}
            onBlur={handleBlur}
            onKeyPress={handleKeyPress}
            returnKeyType="done"
            selectTextOnFocus
            accessibilityLabel="Group name"
            style={[
              styles.renameInput,
              {
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                borderColor: theme.colors.accent,
                fontSize: fontSizes.sm,
              },
            ]}
          />
        ) : (
          <>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.headingLabelInline,
                styles.groupHeadingText,
                {
                  color: tintColor,
                  fontSize: groupFontSize,
                },
              ]}
            >
              {name}
            </Text>
            {showHeadingCounts && count > 0 ? <CountChip count={count} theme={theme} /> : null}
            <View style={styles.headingSpacer} />
          </>
        )}
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {showTrailingMeta && collapsed ? (
            <StateMark state={state} theme={theme} />
          ) : null}
          {showMenuBtn ? (
            <ActionIconButton
              iconName="MoreHorizontal"
              label={`Actions for ${name}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleMenu}
            />
          ) : null}
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} visible={!isEditing} />
        </View>
      </View>
    </RowFrame>
  );
});

const ProjectRowView = memo(function ProjectRowView({
  rowKey,
  draggable,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  name,
  pendingName,
  removing,
  partiallyRemoving = false,
  iconRef,
  showProjectIcons,
  count,
  offline,
  collapsed,
  state,
  selected,
  compact,
  density,
  dropPosition,
  isEditing,
  theme,
  fontSizes,
  onPress,
  onLongPress,
  onNewThread,
  onOpenMenu,
  onEditCommit,
  onEditCancel,
  onRegisterRow,
}: {
  rowKey: string;
  draggable: boolean;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  name: string;
  pendingName: string | null;
  removing: boolean;
  partiallyRemoving?: boolean;
  iconRef: ProjectRef;
  showProjectIcons: boolean;
  count: number;
  offline: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  isEditing: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onNewThread?: (rowKey: string) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onEditCommit?: (rowKey: string, title: string) => void;
  onEditCancel?: () => void;
  onUnhideProject?: (hiddenKeys: readonly string[]) => void;
  onUnhideAllProjects?: () => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const displayName = pendingName ?? name;
  const { draft: draftName, setDraft: setDraftName, setInputRef, handleSubmit, handleBlur, handleKeyPress } =
    useInlineRename(isEditing, displayName, rowKey, onEditCommit, onEditCancel);
  const height = projectHeadingHeight(compact, density);
  const showRemovingLabel = removing || (partiallyRemoving && collapsed);
  const showAdd = !isEditing && !removing && Boolean(onNewThread) && IS_WEB && !compact && hovered;
  const showMenuBtn = !isEditing && !removing && Boolean(onOpenMenu) && IS_WEB && (compact || hovered);
  const showTrailingMeta = !isEditing && !removing && (!hovered || compact || !IS_WEB);
  const handleAdd = useCallback(() => {
    onNewThread?.(rowKey);
  }, [onNewThread, rowKey]);
  const handleMenu = useCallback(
    (x?: number, y?: number) => {
      onOpenMenu?.(rowKey, x, y);
    },
    [onOpenMenu, rowKey],
  );
  const handlePress = useCallback(
    (key: string) => {
      if (isEditing || removing) return;
      onPress(key);
    },
    [isEditing, removing, onPress],
  );

  const titleFontSize = compact ? Math.round(15.5 * (fontSizes.base / 14)) : fontSizes.md;

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={draggable && !isEditing && !removing}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={
        removing
          ? `Removing project ${displayName}`
          : offline
            ? `Project ${displayName} (offline)`
            : `Project ${displayName}`
      }
      onPress={handlePress}
      onLongPress={isEditing || removing ? undefined : onLongPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        {showProjectIcons ? (
          <View style={compact ? styles.projectIconSlotCompact : styles.projectIconSlotDesktop}>
            <ProjectIcon project={iconRef} size={compact ? 22 : 18} displayName={displayName} />
          </View>
        ) : null}
        {isEditing ? (
          <TextInput
            ref={setInputRef}
            autoFocus
            value={draftName}
            onChangeText={setDraftName}
            onSubmitEditing={handleSubmit}
            onBlur={handleBlur}
            onKeyPress={handleKeyPress}
            returnKeyType="done"
            selectTextOnFocus
            accessibilityLabel="Project name"
            style={[
              styles.renameInput,
              {
                color: theme.colors.foreground,
                backgroundColor: theme.colors.surface0,
                borderColor: theme.colors.accent,
                fontSize: titleFontSize,
              },
            ]}
          />
        ) : (
          <>
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.headingLabelInline,
                {
                  color: offline || removing ? theme.colors.foregroundMuted : theme.colors.foreground,
                  fontSize: titleFontSize,
                  fontWeight: "600",
                },
              ]}
            >
              {displayName}
            </Text>
            {showHeadingCounts && collapsed && !showRemovingLabel && count > 0 ? (
              <CountChip count={count} theme={theme} />
            ) : null}
            {!removing && offline ? <OfflineBadge theme={theme} fontSizes={fontSizes} /> : null}
            <View style={styles.headingSpacer} />
          </>
        )}
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {showTrailingMeta && collapsed ? <StateMark state={state} theme={theme} /> : null}
          {showRemovingLabel ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: fontSizes.xs,
                flexShrink: 0,
              }}
            >
              Removing…
            </Text>
          ) : null}
          {showAdd ? (
            <ActionIconButton
              iconName="Plus"
              label={`New thread in ${displayName}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleAdd}
            />
          ) : null}
          {showMenuBtn ? (
            <ActionIconButton
              iconName="MoreHorizontal"
              label={`Actions for ${displayName}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleMenu}
            />
          ) : null}
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} visible={!isEditing} />
        </View>
      </View>
    </RowFrame>
  );
});

const HostSectionRowView = memo(function HostSectionRowView({
  rowKey,
  draggable,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  label,
  online,
  count,
  collapsed,
  state,
  selected,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onLongPress,
  onOpenMenu,
  onRegisterRow,
}: {
  rowKey: string;
  draggable: boolean;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  label: string;
  online: boolean;
  count: number;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = projectHeadingHeight(compact, density);
  const showMenuBtn = Boolean(onOpenMenu) && IS_WEB && compact;
  const handleMenu = useCallback(
    (x?: number, y?: number) => {
      onOpenMenu?.(rowKey, x, y);
    },
    [onOpenMenu, rowKey],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={draggable}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={online ? `Host ${label}` : `Host ${label} (offline)`}
      onPress={onPress}
      onLongPress={onLongPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        <View
          style={[
            compact ? styles.projectIconSlotCompact : styles.projectIconSlotDesktop,
            {
              borderRadius: compact ? 6 : 5,
              backgroundColor: theme.colors.surface2,
              opacity: online ? 1 : 0.65,
            },
          ]}
        >
          <Icon name="Server" size={compact ? 13 : 11} color={theme.colors.foregroundMuted} />
        </View>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.headingLabelInline,
            {
              color: online ? theme.colors.foreground : subordinateInkColor(theme),
              fontSize: compact ? Math.round(15.5 * (fontSizes.base / 14)) : fontSizes.md,
              fontWeight: online ? "600" : "500",
            },
          ]}
        >
          {label}
        </Text>
        {showHeadingCounts && count > 0 ? <CountChip count={count} theme={theme} /> : null}
        <View style={styles.headingSpacer} />
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {collapsed ? <StateMark state={state} theme={theme} /> : null}
          {online ? (
            <View accessibilityLabel="Online" style={styles.iconSlot}>
              <View style={[styles.onlineDot, { backgroundColor: theme.colors.statusSuccess }]} />
            </View>
          ) : (
            <OfflineBadge theme={theme} fontSizes={fontSizes} />
          )}
          {showMenuBtn ? (
            <ActionIconButton
              iconName="MoreHorizontal"
              label={`Actions for host ${label}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleMenu}
            />
          ) : null}
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} />
        </View>
      </View>
    </RowFrame>
  );
});

const HostRowView = memo(function HostRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  label,
  online,
  removing,
  collapsed,
  state,
  selected,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onLongPress,
  onNewThread,
  onOpenMenu,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  label: string;
  online: boolean;
  removing: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onNewThread?: (rowKey: string) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = hostHeadingHeight(compact, density);
  const subInk = subordinateInkColor(theme);
  const hostFontSize = compact ? Math.round(12 * (fontSizes.base / 14)) : 11;
  const showAdd = !removing && Boolean(onNewThread) && IS_WEB && !compact && hovered;
  const showMenuBtn = !removing && Boolean(onOpenMenu) && IS_WEB && (compact || hovered);
  const handleAdd = useCallback(() => {
    onNewThread?.(rowKey);
  }, [onNewThread, rowKey]);
  const handleMenu = useCallback(
    (x?: number, y?: number) => {
      onOpenMenu?.(rowKey, x, y);
    },
    [onOpenMenu, rowKey],
  );
  const handlePress = useCallback(
    (key: string) => {
      if (removing) return;
      onPress(key);
    },
    [removing, onPress],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={
        removing
          ? `Removing host ${label}`
          : online
            ? `Host ${label}`
            : `Host ${label} (offline)`
      }
      onPress={handlePress}
      onLongPress={removing ? undefined : onLongPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        <View style={styles.iconSlot}>
          <Icon name="Server" size={compact ? 12 : 11} color={subInk} />
        </View>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.titleText,
            {
              color: subInk,
              fontSize: hostFontSize,
              fontWeight: "500",
            },
          ]}
        >
          {label}
        </Text>
        {!removing && !online ? <OfflineBadge theme={theme} fontSizes={fontSizes} /> : null}
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {removing ? (
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: fontSizes.xs,
                flexShrink: 0,
              }}
            >
              Removing…
            </Text>
          ) : null}
          {!removing && collapsed && (!hovered || compact) ? (
            <StateMark state={state} theme={theme} />
          ) : null}
          {showAdd ? (
            <ActionIconButton
              iconName="Plus"
              label={`New thread on ${label}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleAdd}
            />
          ) : null}
          {showMenuBtn ? (
            <ActionIconButton
              iconName="MoreHorizontal"
              label={`Actions for host ${label}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleMenu}
            />
          ) : null}
          <Chevron collapsed={collapsed} color={subInk} />
        </View>
      </View>
    </RowFrame>
  );
});

const WorkspaceRowView = memo(function WorkspaceRowView({
  rowKey,
  draggable,
  depth,
  showIndentGuides,
  indentGuideWidths,
  name,
  worktree,
  empty,
  collapsed,
  state,
  selected,
  branchName,
  prNumber,
  prUrl,
  prState,
  prChecks,
  prFailedChecks,
  prReviewDecision,
  prHasConflicts,
  showPrChecks,
  showPrReview,
  showPrConflicts,
  diffAdditions,
  diffDeletions,
  compact,
  density,
  dropPosition,
  isEditing,
  theme,
  fontSizes,
  onPress,
  onLongPress,
  onNewThread,
  onOpenMenu,
  onOpenPullRequest,
  onEditCommit,
  onEditCancel,
  onRegisterRow,
}: {
  rowKey: string;
  draggable: boolean;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  name: string;
  worktree: boolean;
  empty: boolean;
  collapsed: boolean;
  state: ThreadState;
  selected: boolean;
  branchName: string | null;
  prNumber: number | null;
  prUrl: string | null;
  prState: PullRequest["state"] | null;
  prChecks: PullRequest["checks"] | null;
  prFailedChecks: number;
  prReviewDecision: PullRequest["reviewDecision"];
  prHasConflicts: boolean;
  showPrChecks: boolean;
  showPrReview: boolean;
  showPrConflicts: boolean;
  diffAdditions: number;
  diffDeletions: number;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  isEditing: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onNewThread?: (rowKey: string) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onOpenPullRequest?: (url: string) => void;
  onEditCommit?: (rowKey: string, title: string) => void;
  onEditCancel?: () => void;
  onUnhideProject?: (hiddenKeys: readonly string[]) => void;
  onUnhideAllProjects?: () => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const { draft: draftName, setDraft: setDraftName, setInputRef, handleSubmit, handleBlur, handleKeyPress } =
    useInlineRename(isEditing, name, rowKey, onEditCommit, onEditCancel);
  const baseHeight = rowBaseHeight(compact, density);
  const titleFontSize = compact ? Math.round(15 * (fontSizes.base / 14)) : fontSizes.md;
  const rowGap = compact ? 8 : ROW_GAP;
  const hasBranch = branchName !== null && branchName.length > 0;
  const hasPr = prNumber !== null && prUrl !== null && prState !== null;
  const hasDiff = diffAdditions > 0 || diffDeletions > 0;
  const hasSecondary = hasBranch || hasPr || hasDiff;
  const height = hasSecondary ? baseHeight + prLineHeight(compact, fontSizes) : baseHeight;
  const mainLineHeight = hasSecondary
    ? compact
      ? Math.max(28, titleFontSize + 10)
      : Math.max(18, titleFontSize + 5)
    : baseHeight;
  const showAdd = !isEditing && Boolean(onNewThread) && IS_WEB && !compact && hovered;
  const showMenuBtn = !isEditing && Boolean(onOpenMenu) && IS_WEB && (compact || hovered);
  const handleAdd = useCallback(() => {
    onNewThread?.(rowKey);
  }, [onNewThread, rowKey]);
  const handleMenu = useCallback(
    (x?: number, y?: number) => {
      onOpenMenu?.(rowKey, x, y);
    },
    [onOpenMenu, rowKey],
  );
  const handlePress = useCallback(
    (key: string) => {
      if (isEditing) return;
      onPress(key);
    },
    [isEditing, onPress],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={draggable && !isEditing}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={worktree ? `Workspace ${name}, worktree` : `Workspace ${name}`}
      onPress={handlePress}
      onLongPress={isEditing ? undefined : onLongPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={styles.contentColumn}>
        <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined, { height: mainLineHeight }]}>
          <View style={styles.iconSlot}>
            <Icon
              name="Folder"
              size={compact ? 14 : 13}
              color={theme.colors.foregroundMuted}
            />
          </View>
          {isEditing ? (
            <TextInput
              ref={setInputRef}
              autoFocus
              value={draftName}
              onChangeText={setDraftName}
              onSubmitEditing={handleSubmit}
              onBlur={handleBlur}
              onKeyPress={handleKeyPress}
              returnKeyType="done"
              selectTextOnFocus
              accessibilityLabel="Workspace name"
              style={[
                styles.renameInput,
                {
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface0,
                  borderColor: theme.colors.accent,
                  fontSize: titleFontSize,
                },
              ]}
            />
          ) : (
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.titleText,
                {
                  color: empty ? theme.colors.foregroundMuted : theme.colors.foreground,
                  fontSize: titleFontSize,
                  fontWeight: selected ? "500" : "400",
                },
              ]}
            >
              {name}
            </Text>
          )}
          <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
            {!isEditing && collapsed && (!hovered || compact) ? (
              <StateMark state={state} theme={theme} />
            ) : null}
            {showAdd ? (
              <ActionIconButton
                iconName="Plus"
                label={`New thread in ${name}`}
                color={theme.colors.foregroundMuted}
                hoverBg={theme.colors.surface2}
                compact={compact}
                onPress={handleAdd}
              />
            ) : null}
            {showMenuBtn ? (
              <ActionIconButton
                iconName="MoreHorizontal"
                label={`Actions for ${name}`}
                color={theme.colors.foregroundMuted}
                hoverBg={theme.colors.surface2}
                compact={compact}
                onPress={handleMenu}
              />
            ) : null}
            <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} visible={!isEditing && !empty} />
          </View>
        </View>
        {hasSecondary ? (
          <SecondaryLine
            projectName={null}
            branchName={branchName}
            worktree={worktree}
            prNumber={prNumber}
            prUrl={prUrl}
            prState={prState}
            prChecks={prChecks}
            prFailedChecks={prFailedChecks}
            prReviewDecision={prReviewDecision}
            prHasConflicts={prHasConflicts}
            showPrChecks={showPrChecks}
            showPrReview={showPrReview}
            showPrConflicts={showPrConflicts}
            diffAdditions={diffAdditions}
            diffDeletions={diffDeletions}
            indentLeft={ICON_SLOT_WIDTH + rowGap}
            compact={compact}
            theme={theme}
            fontSizes={fontSizes}
            onOpenPullRequest={onOpenPullRequest}
          />
        ) : null}
      </View>
    </RowFrame>
  );
});

const ThreadRowView = memo(function ThreadRowView({
  rowKey,
  draggable,
  depth,
  showIndentGuides,
  indentGuideWidths,
  hostId,
  provider,
  colorProviderIcons,
  title,
  pendingTitle,
  projectName,
  branchName,
  worktree,
  state,
  selected,
  selectedInside,
  subagentTotal,
  subagentRunning,
  subagentNeedsInput,
  subagentFailed,
  subagentWaiting,
  subagentChildrenVisible,
  prNumber,
  prUrl,
  prState,
  prChecks,
  prFailedChecks,
  prReviewDecision,
  prHasConflicts,
  showPrChecks,
  showPrReview,
  showPrConflicts,
  diffAdditions,
  diffDeletions,
  showActivityTime,
  lastActivityAt,
  minuteNow,
  compact,
  density,
  dropPosition,
  dimmed,
  isEditing,
  theme,
  fontSizes,
  onPress,
  onLongPress,
  onQuickArchive,
  onOpenMenu,
  onOpenPullRequest,
  onToggleThreadFold,
  onEditCommit,
  onEditCancel,
  onRegisterRow,
}: {
  rowKey: string;
  draggable: boolean;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  hostId: string;
  provider: string;
  colorProviderIcons: boolean;
  title: string;
  pendingTitle: string | null;
  projectName: string | null;
  branchName: string | null;
  worktree: boolean;
  state: ThreadState;
  selected: boolean;
  selectedInside: boolean;
  subagentTotal: number | null;
  subagentRunning: number;
  subagentNeedsInput: number;
  subagentFailed: number;
  subagentWaiting: number;
  subagentChildrenVisible: boolean;
  prNumber: number | null;
  prUrl: string | null;
  prState: PullRequest["state"] | null;
  prChecks: PullRequest["checks"] | null;
  prFailedChecks: number;
  prReviewDecision: PullRequest["reviewDecision"];
  prHasConflicts: boolean;
  showPrChecks: boolean;
  showPrReview: boolean;
  showPrConflicts: boolean;
  diffAdditions: number;
  diffDeletions: number;
  showActivityTime: boolean;
  lastActivityAt: number;
  minuteNow: number;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  dimmed: boolean;
  isEditing: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onQuickArchive?: (rowKey: string) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onOpenPullRequest?: (url: string) => void;
  onToggleThreadFold?: (rowKey: string) => void;
  onEditCommit?: (rowKey: string, title: string) => void;
  onEditCancel?: () => void;
  onUnhideProject?: (hiddenKeys: readonly string[]) => void;
  onUnhideAllProjects?: () => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const displayTitle = pendingTitle ?? title;
  const { draft: draftTitle, setDraft: setDraftTitle, setInputRef, handleSubmit, handleBlur, handleKeyPress } =
    useInlineRename(isEditing, displayTitle, rowKey, onEditCommit, onEditCancel);
  const baseHeight = rowBaseHeight(compact, density);
  const titleFontSize = compact ? Math.round(15 * (fontSizes.base / 14)) : fontSizes.md;
  const rowGap = compact ? 8 : ROW_GAP;
  const hasProject = projectName !== null && projectName.length > 0;
  const hasBranch = branchName !== null && branchName.length > 0;
  const hasPr = prNumber !== null && prUrl !== null && prState !== null;
  const hasDiff = diffAdditions > 0 || diffDeletions > 0;
  const hasSecondary = hasProject || hasBranch || hasPr || hasDiff;
  const height = hasSecondary ? baseHeight + prLineHeight(compact, fontSizes) : baseHeight;
  const mainLineHeight = hasSecondary
    ? compact
      ? Math.max(28, titleFontSize + 10)
      : Math.max(18, titleFontSize + 5)
    : baseHeight;

  const isUnread = state === "unread";
  const isUrgent = state === "needs_input" || state === "failed";
  const hasActiveSubagents =
    subagentTotal !== null &&
    (subagentNeedsInput > 0 || subagentFailed > 0 || subagentRunning > 0 || subagentWaiting > 0);
  const isProminent =
    isUnread || isUrgent || selected || selectedInside || state === "running" || hasActiveSubagents;
  const textColor = isProminent ? theme.colors.foreground : theme.colors.foregroundMuted;
  const iconColor = colorProviderIcons
    ? (providerBrandColor(provider, theme) ?? textColor)
    : textColor;
  const iconOpacity = colorProviderIcons ? (isProminent ? 1 : 0.65) : 1;
  const fontWeight = isUnread ? "600" : isUrgent || selected || selectedInside ? "500" : "400";

  const showQuickArchive =
    !isEditing && Boolean(onQuickArchive) && IS_WEB && !compact && hovered;
  const showMenuBtn =
    !isEditing && Boolean(onOpenMenu) && IS_WEB && (compact || hovered);
  const showTrailingMeta = !isEditing && (!hovered || compact || !IS_WEB);
  const activityLabel =
    showTrailingMeta &&
    showActivityTime &&
    state !== "running" &&
    state !== "needs_input" &&
    state !== "waiting" &&
    state !== "unread" &&
    state !== "failed" &&
    !hasActiveSubagents &&
    lastActivityAt > 0
      ? formatRelativeTime(lastActivityAt, minuteNow)
      : null;

  const handleArchive = useCallback(() => {
    onQuickArchive?.(rowKey);
  }, [onQuickArchive, rowKey]);

  const handleMenu = useCallback(
    (x?: number, y?: number) => {
      onOpenMenu?.(rowKey, x, y);
    },
    [onOpenMenu, rowKey],
  );

  const handlePress = useCallback(
    (key: string) => {
      if (isEditing) return;
      onPress(key);
    },
    [isEditing, onPress],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={draggable && !isEditing}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      selectedInside={selectedInside}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={
        worktree ? `Open thread ${displayTitle}, worktree` : `Open thread ${displayTitle}`
      }
      onPress={handlePress}
      onLongPress={isEditing ? undefined : onLongPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.contentColumn, dimmed ? styles.dimmed : undefined]}>
        <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined, { height: mainLineHeight }]}>
          <View style={[styles.iconSlot, { opacity: iconOpacity }]}>
            <ProviderIcon
              hostId={hostId}
              provider={provider}
              size={compact ? 16 : 14}
              color={iconColor}
            />
          </View>
          {isEditing ? (
            <TextInput
              ref={setInputRef}
              autoFocus
              value={draftTitle}
              onChangeText={setDraftTitle}
              onSubmitEditing={handleSubmit}
              onBlur={handleBlur}
              onKeyPress={handleKeyPress}
              returnKeyType="done"
              selectTextOnFocus
              accessibilityLabel="Thread title"
              style={[
                styles.renameInput,
                {
                  color: theme.colors.foreground,
                  backgroundColor: theme.colors.surface0,
                  borderColor: theme.colors.accent,
                  fontSize: titleFontSize,
                },
              ]}
            />
          ) : (
            <Text
              numberOfLines={1}
              ellipsizeMode="tail"
              style={[
                styles.titleText,
                {
                  color: textColor,
                  fontSize: titleFontSize,
                  fontWeight,
                },
              ]}
            >
              {displayTitle}
            </Text>
          )}
          <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
            {activityLabel !== null ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.activityTime,
                  {
                    color: theme.colors.foregroundMuted,
                    fontSize: fontSizes.xs,
                  },
                ]}
              >
                {activityLabel}
              </Text>
            ) : null}
            {showTrailingMeta ? <StateMark state={state} theme={theme} /> : null}
            {compact ? (
              <>
                {!isEditing && subagentTotal !== null ? (
                  <SubagentCapsule
                    rowKey={rowKey}
                    total={subagentTotal}
                    running={subagentRunning}
                    needsInput={subagentNeedsInput}
                    failed={subagentFailed}
                    waiting={subagentWaiting}
                    childrenVisible={subagentChildrenVisible}
                    compact
                    theme={theme}
                    fontSizes={fontSizes}
                    onToggle={onToggleThreadFold}
                  />
                ) : null}
                {showMenuBtn ? (
                  <ActionIconButton
                    iconName="MoreHorizontal"
                    label={`Actions for ${displayTitle}`}
                    color={theme.colors.foregroundMuted}
                    hoverBg={theme.colors.surface2}
                    compact
                    onPress={handleMenu}
                  />
                ) : null}
              </>
            ) : (
              <>
                {showQuickArchive ? (
                  <ActionIconButton
                    iconName="Archive"
                    label={`Archive ${displayTitle}`}
                    color={theme.colors.foregroundMuted}
                    hoverBg={theme.colors.surface2}
                    compact={false}
                    onPress={handleArchive}
                  />
                ) : null}
                {showMenuBtn ? (
                  <ActionIconButton
                    iconName="MoreHorizontal"
                    label={`Actions for ${displayTitle}`}
                    color={theme.colors.foregroundMuted}
                    hoverBg={theme.colors.surface2}
                    compact={false}
                    onPress={handleMenu}
                  />
                ) : null}
                {!isEditing && subagentTotal !== null ? (
                  <SubagentCapsule
                    rowKey={rowKey}
                    total={subagentTotal}
                    running={subagentRunning}
                    needsInput={subagentNeedsInput}
                    failed={subagentFailed}
                    waiting={subagentWaiting}
                    childrenVisible={subagentChildrenVisible}
                    compact={false}
                    theme={theme}
                    fontSizes={fontSizes}
                    onToggle={onToggleThreadFold}
                  />
                ) : null}
              </>
            )}
          </View>
        </View>
        {hasSecondary ? (
          <SecondaryLine
            projectName={projectName}
            branchName={branchName}
            worktree={worktree}
            prNumber={prNumber}
            prUrl={prUrl}
            prState={prState}
            prChecks={prChecks}
            prFailedChecks={prFailedChecks}
            prReviewDecision={prReviewDecision}
            prHasConflicts={prHasConflicts}
            showPrChecks={showPrChecks}
            showPrReview={showPrReview}
            showPrConflicts={showPrConflicts}
            diffAdditions={diffAdditions}
            diffDeletions={diffDeletions}
            indentLeft={ICON_SLOT_WIDTH + rowGap}
            compact={compact}
            theme={theme}
            fontSizes={fontSizes}
            onOpenPullRequest={onOpenPullRequest}
          />
        ) : null}
      </View>
    </RowFrame>
  );
});

const FoldRowView = memo(function FoldRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  label,
  expanded,
  state,
  selected,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  label: string;
  expanded: boolean;
  state: ThreadState;
  selected: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const height = rowBaseHeight(compact, density);
  const labelIndent = ICON_SLOT_WIDTH + (compact ? 8 : ROW_GAP);
  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={selected}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={label}
      onPress={onPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View
        style={[
          styles.mainLine,
          compact ? styles.mainLineCompact : undefined,
          { paddingLeft: labelIndent },
        ]}
      >
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.titleText,
            {
              color: theme.colors.foregroundMuted,
              fontSize: compact ? Math.round(13 * (fontSizes.base / 14)) : fontSizes.sm,
            },
          ]}
        >
          {label}
        </Text>
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {!expanded && state !== "none" ? <StateMark state={state} theme={theme} /> : null}
          <Chevron collapsed={!expanded} color={theme.colors.foregroundMuted} />
        </View>
      </View>
    </RowFrame>
  );
});

const EmptyFoldRowView = memo(function EmptyFoldRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  count,
  expanded,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  count: number;
  expanded: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [hideHovered, setHideHovered] = useState(false);
  const height = emptyFoldHeight(compact, density);
  const subInk = subordinateInkColor(theme);
  const label = `${count} ${count === 1 ? "empty workspace" : "empty workspaces"}`;

  const handleHide = useCallback(
    (event?: { stopPropagation?: () => void }) => {
      event?.stopPropagation?.();
      onPress(rowKey);
    },
    [onPress, rowKey],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={false}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={expanded ? `${label}, hide` : label}
      onPress={onPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        <View style={styles.iconSlot}>
          <Icon name="FolderGit2" size={compact ? 13 : 12} color={subInk} />
        </View>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.titleText,
            {
              color: subInk,
              fontSize: compact ? Math.round(13 * (fontSizes.base / 14)) : 11.5,
              fontWeight: "400",
            },
          ]}
        >
          {label}
        </Text>
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {expanded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Hide empty workspaces"
              hitSlop={compact ? { top: 6, bottom: 6, left: 6, right: 6 } : undefined}
              onPress={handleHide}
              onHoverIn={IS_WEB && !compact ? () => setHideHovered(true) : undefined}
              onHoverOut={IS_WEB && !compact ? () => setHideHovered(false) : undefined}
              style={[
                styles.showAllButton,
                compact ? styles.showAllButtonCompact : undefined,
                {
                  backgroundColor:
                    !compact && hideHovered ? theme.colors.surface2 : "transparent",
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: !compact && hideHovered ? theme.colors.foreground : subInk,
                  fontSize: compact ? 12 : 11,
                  fontWeight: "500",
                }}
              >
                Hide
              </Text>
            </Pressable>
          ) : null}
          <Chevron collapsed={!expanded} color={subInk} />
        </View>
      </View>
    </RowFrame>
  );
});

const HiddenSectionRowView = memo(function HiddenSectionRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  showHeadingCounts,
  collapsed,
  count,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onUnhideAllProjects,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showHeadingCounts: boolean;
  collapsed: boolean;
  count: number;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onUnhideAllProjects?: () => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [showAllHovered, setShowAllHovered] = useState(false);
  const height = headingHeight(compact, density);
  const showAll = !collapsed && count > 1 && Boolean(onUnhideAllProjects);

  const handleShowAll = useCallback(
    (event?: { stopPropagation?: () => void }) => {
      event?.stopPropagation?.();
      onUnhideAllProjects?.();
    },
    [onUnhideAllProjects],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={false}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={`Hidden, ${count} ${count === 1 ? "project" : "projects"}`}
      onPress={onPress}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        <View style={styles.iconSlot}>
          <Icon name="EyeOff" size={compact ? 12 : 11} color={theme.colors.foregroundMuted} />
        </View>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.headingLabelInline,
            styles.headingText,
            {
              color: theme.colors.foregroundMuted,
              fontSize: compact ? Math.round(13 * (fontSizes.base / 14)) : fontSizes.sm,
            },
          ]}
        >
          Hidden
        </Text>
        {showHeadingCounts && count > 0 ? <CountChip count={count} theme={theme} /> : null}
        <View style={styles.headingSpacer} />
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {showAll ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show all hidden projects"
              hitSlop={compact ? { top: 6, bottom: 6, left: 6, right: 6 } : undefined}
              onPress={handleShowAll}
              onHoverIn={IS_WEB && !compact ? () => setShowAllHovered(true) : undefined}
              onHoverOut={IS_WEB && !compact ? () => setShowAllHovered(false) : undefined}
              style={[
                styles.showAllButton,
                compact ? styles.showAllButtonCompact : undefined,
                {
                  backgroundColor:
                    !compact && showAllHovered ? theme.colors.surface1 : "transparent",
                },
              ]}
            >
              <Text
                numberOfLines={1}
                style={{
                  color:
                    !compact && showAllHovered
                      ? theme.colors.foreground
                      : theme.colors.foregroundMuted,
                  fontSize: compact ? 12 : 11,
                  fontWeight: "500",
                }}
              >
                Show all
              </Text>
            </Pressable>
          ) : null}
          <Chevron collapsed={collapsed} color={theme.colors.foregroundMuted} />
        </View>
      </View>
    </RowFrame>
  );
});

const HiddenProjectRowView = memo(function HiddenProjectRowView({
  rowKey,
  depth,
  showIndentGuides,
  indentGuideWidths,
  name,
  iconRef,
  hiddenKeys,
  showProjectIcons,
  compact,
  density,
  dropPosition,
  theme,
  fontSizes,
  onPress,
  onNewThread,
  onUnhideProject,
  onRegisterRow,
}: {
  rowKey: string;
  depth: number;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  name: string;
  iconRef: ProjectRef;
  hiddenKeys: readonly string[];
  showProjectIcons: boolean;
  compact: boolean;
  density: LayoutDensity;
  dropPosition: DropPosition;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: (rowKey: string) => void;
  onNewThread?: (rowKey: string) => void;
  onUnhideProject?: (hiddenKeys: readonly string[]) => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [buttonHovered, setButtonHovered] = useState(false);
  const height = rowBaseHeight(compact, density);
  const chipActive = !compact && (hovered || buttonHovered);
  const showAdd = Boolean(onNewThread) && (compact || (IS_WEB && hovered));
  const chipBg = compact
    ? theme.colors.surface1
    : chipActive
      ? isLightTheme(theme)
        ? theme.colors.surface0
        : theme.colors.surface2
      : "transparent";
  const chipBorder = compact || chipActive ? theme.colors.border : "transparent";
  const chipColor =
    compact || chipActive ? theme.colors.foreground : theme.colors.foregroundMuted;
  const chipOpacity = compact || chipActive ? 1 : 0.72;

  const handleNewThread = useCallback(() => {
    onNewThread?.(rowKey);
  }, [onNewThread, rowKey]);

  const handleShow = useCallback(
    (event?: { stopPropagation?: () => void }) => {
      event?.stopPropagation?.();
      onUnhideProject?.(hiddenKeys);
    },
    [onUnhideProject, hiddenKeys],
  );

  return (
    <RowFrame
      rowKey={rowKey}
      draggable={false}
      depth={depth}
      showIndentGuides={showIndentGuides}
      indentGuideWidths={indentGuideWidths}
      height={height}
      selected={false}
      compact={compact}
      dropPosition={dropPosition}
      theme={theme}
      accessibilityLabel={`Hidden project ${name}`}
      onRegisterRow={onRegisterRow}
      hovered={hovered}
      onHoverChange={IS_WEB && !compact ? setHovered : undefined}
    >
      <View style={[styles.mainLine, compact ? styles.mainLineCompact : undefined]}>
        {showProjectIcons ? (
          <View
            style={[
              styles.iconSlot,
              compact ? styles.projectIconSlotCompact : undefined,
              { opacity: hovered && !compact ? 0.88 : 0.65 },
            ]}
          >
            <ProjectIcon project={iconRef} size={compact ? 20 : 16} displayName={name} />
          </View>
        ) : null}
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.titleText,
            {
              color: hovered && !compact ? theme.colors.foreground : theme.colors.foregroundMuted,
              fontSize: compact ? Math.round(15 * (fontSizes.base / 14)) : fontSizes.md,
              fontWeight: "400",
            },
          ]}
        >
          {name}
        </Text>
        <View style={[styles.trailing, compact ? styles.trailingCompact : undefined]}>
          {showAdd ? (
            <ActionIconButton
              iconName="Plus"
              label={`New thread in ${name}`}
              color={theme.colors.foregroundMuted}
              hoverBg={theme.colors.surface2}
              compact={compact}
              onPress={handleNewThread}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Show ${name}`}
            hitSlop={compact ? { top: 6, bottom: 6, left: 6, right: 6 } : undefined}
            onPress={handleShow}
            onHoverIn={IS_WEB && !compact ? () => setButtonHovered(true) : undefined}
            onHoverOut={IS_WEB && !compact ? () => setButtonHovered(false) : undefined}
            style={[
              styles.showProjectChip,
              compact ? styles.showProjectChipCompact : undefined,
              {
                backgroundColor: chipBg,
                borderColor: chipBorder,
                opacity: chipOpacity,
              },
            ]}
          >
            <Icon name="Eye" size={compact ? 12 : 11} color={chipColor} />
            <Text
              numberOfLines={1}
              style={{
                color: chipColor,
                fontSize: compact ? 12 : 11,
                fontWeight: "500",
              }}
            >
              Show
            </Text>
          </Pressable>
        </View>
      </View>
    </RowFrame>
  );
});

const DividerRowView = memo(function DividerRowView({
  rowKey,
  compact,
  theme,
  onRegisterRow,
}: {
  rowKey: string;
  compact: boolean;
  theme: PluginTheme;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}) {
  const registerRef = useCallback(
    (node: unknown) => {
      onRegisterRow?.(node, rowKey, false);
    },
    [onRegisterRow, rowKey],
  );
  return (
    <View ref={registerRef} style={[styles.dividerRow, { height: dividerHeight(compact) }]}>
      <View style={[styles.dividerLine, { backgroundColor: theme.colors.border }]} />
    </View>
  );
});

export interface SidebarRowItemProps {
  row: Row;
  topGap?: number;
  compact: boolean;
  density: LayoutDensity;
  showProjectIcons: boolean;
  colorProviderIcons: boolean;
  showActivityTime: boolean;
  showHeadingCounts: boolean;
  showIndentGuides: boolean;
  indentGuideWidths: number[];
  showPullRequests: boolean;
  showPrChecks: boolean;
  showPrReview: boolean;
  showPrConflicts: boolean;
  branchName: string | null;
  diffAdditions: number;
  diffDeletions: number;
  minuteNow: number;
  theme: PluginTheme;
  fontSizes: FontSizes;
  dropPosition: DropPosition;
  isEditing: boolean;
  pendingTitle: string | null;
  pendingProjectName: string | null;
  removing: boolean;
  partiallyRemoving?: boolean;
  onPress: (rowKey: string) => void;
  onLongPress?: (rowKey: string, x?: number, y?: number) => void;
  onQuickArchive?: (rowKey: string) => void;
  onNewThread?: (rowKey: string) => void;
  onOpenMenu?: (rowKey: string, x?: number, y?: number) => void;
  onOpenPullRequest?: (url: string) => void;
  onToggleThreadFold?: (rowKey: string) => void;
  onEditCommit?: (rowKey: string, title: string) => void;
  onEditCancel?: () => void;
  onUnhideProject?: (hiddenKeys: readonly string[]) => void;
  onUnhideAllProjects?: () => void;
  onRegisterRow?: (node: unknown, key: string, draggable: boolean) => void;
}

export function SidebarRowItem({
  row,
  topGap = 0,
  compact,
  density,
  showProjectIcons,
  colorProviderIcons,
  showActivityTime,
  showHeadingCounts,
  showIndentGuides,
  indentGuideWidths,
  showPullRequests,
  showPrChecks,
  showPrReview,
  showPrConflicts,
  branchName,
  diffAdditions,
  diffDeletions,
  minuteNow,
  theme,
  fontSizes,
  dropPosition,
  isEditing,
  pendingTitle,
  pendingProjectName,
  removing,
  partiallyRemoving = false,
  onPress,
  onLongPress,
  onQuickArchive,
  onNewThread,
  onOpenMenu,
  onOpenPullRequest,
  onToggleThreadFold,
  onEditCommit,
  onEditCancel,
  onUnhideProject,
  onUnhideAllProjects,
  onRegisterRow,
}: SidebarRowItemProps) {
  const draggable = isDraggableRow(row);
  const wrapTopGap = (node: ReactNode) =>
    topGap > 0 ? <View style={{ paddingTop: topGap }}>{node}</View> : node;
  switch (row.kind) {
    case "pinned":
      return wrapTopGap(
        <PinnedRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          count={row.count}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "no_project":
      return wrapTopGap(
        <NoProjectRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          count={row.count}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "status_section":
      return wrapTopGap(
        <StatusSectionRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          bucket={row.bucket}
          label={row.label}
          collapsed={row.collapsed}
          selected={row.selected}
          count={row.count}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "host_section":
      return wrapTopGap(
        <HostSectionRowView
          rowKey={row.key}
          draggable={draggable}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          label={row.label}
          online={row.online}
          count={row.count}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onLongPress={onLongPress}
          onOpenMenu={onOpenMenu}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "divider":
      return (
        <DividerRowView
          rowKey={row.key}
          compact={compact}
          theme={theme}
          onRegisterRow={onRegisterRow}
        />
      );
    case "group":
      return wrapTopGap(
        <GroupRowView
          rowKey={row.key}
          draggable={draggable}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          name={row.name}
          color={row.color}
          icon={row.icon}
          count={row.count}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          isEditing={isEditing}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onLongPress={onLongPress}
          onOpenMenu={onOpenMenu}
          onEditCommit={onEditCommit}
          onEditCancel={onEditCancel}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "project":
      return wrapTopGap(
        <ProjectRowView
          rowKey={row.key}
          draggable={draggable}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          name={row.name}
          pendingName={pendingProjectName}
          removing={removing}
          partiallyRemoving={partiallyRemoving}
          iconRef={row.iconRef}
          showProjectIcons={showProjectIcons}
          count={row.count}
          offline={row.offline}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          isEditing={isEditing}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onLongPress={onLongPress}
          onNewThread={onNewThread}
          onOpenMenu={onOpenMenu}
          onEditCommit={onEditCommit}
          onEditCancel={onEditCancel}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "host":
      return (
        <HostRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          label={row.label}
          online={row.online}
          removing={removing}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onLongPress={onLongPress}
          onNewThread={row.placement === null ? undefined : onNewThread}
          onOpenMenu={onOpenMenu}
          onRegisterRow={onRegisterRow}
        />
      );
    case "workspace":
      return (
        <WorkspaceRowView
          rowKey={row.key}
          draggable={draggable}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          name={row.name}
          worktree={row.workspace.kind === "worktree"}
          empty={row.empty}
          collapsed={row.collapsed}
          state={row.state}
          selected={row.selected}
          branchName={branchName}
          prNumber={showPullRequests ? (row.pullRequest?.number ?? null) : null}
          prUrl={showPullRequests ? (row.pullRequest?.url ?? null) : null}
          prState={showPullRequests ? (row.pullRequest?.state ?? null) : null}
          prChecks={showPullRequests ? (row.pullRequest?.checks ?? null) : null}
          prFailedChecks={showPullRequests ? (row.pullRequest?.failedChecks ?? 0) : 0}
          prReviewDecision={showPullRequests ? (row.pullRequest?.reviewDecision ?? null) : null}
          prHasConflicts={showPullRequests ? (row.pullRequest?.hasConflicts ?? false) : false}
          showPrChecks={showPrChecks}
          showPrReview={showPrReview}
          showPrConflicts={showPrConflicts}
          diffAdditions={diffAdditions}
          diffDeletions={diffDeletions}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          isEditing={isEditing}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onLongPress={onLongPress}
          onNewThread={onNewThread}
          onOpenMenu={onOpenMenu}
          onOpenPullRequest={onOpenPullRequest}
          onEditCommit={onEditCommit}
          onEditCancel={onEditCancel}
          onRegisterRow={onRegisterRow}
        />
      );
    case "thread":
      return (
        <ThreadRowView
          rowKey={row.key}
          draggable={draggable}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          hostId={row.thread.hostId}
          provider={row.provider}
          colorProviderIcons={colorProviderIcons}
          title={row.title}
          pendingTitle={pendingTitle}
          projectName={row.projectLabel}
          branchName={branchName}
          worktree={row.workspace.kind === "worktree"}
          state={row.state}
          selected={row.selected}
          selectedInside={row.selectedInside}
          subagentTotal={row.subagents?.total ?? null}
          subagentRunning={row.subagents?.running ?? 0}
          subagentNeedsInput={row.subagents?.needsInput ?? 0}
          subagentFailed={row.subagents?.failed ?? 0}
          subagentWaiting={row.subagents?.waiting ?? 0}
          subagentChildrenVisible={row.subagents?.childrenVisible ?? false}
          prNumber={showPullRequests ? (row.pullRequest?.number ?? null) : null}
          prUrl={showPullRequests ? (row.pullRequest?.url ?? null) : null}
          prState={showPullRequests ? (row.pullRequest?.state ?? null) : null}
          prChecks={showPullRequests ? (row.pullRequest?.checks ?? null) : null}
          prFailedChecks={showPullRequests ? (row.pullRequest?.failedChecks ?? 0) : 0}
          prReviewDecision={showPullRequests ? (row.pullRequest?.reviewDecision ?? null) : null}
          prHasConflicts={showPullRequests ? (row.pullRequest?.hasConflicts ?? false) : false}
          showPrChecks={showPrChecks}
          showPrReview={showPrReview}
          showPrConflicts={showPrConflicts}
          diffAdditions={diffAdditions}
          diffDeletions={diffDeletions}
          showActivityTime={showActivityTime}
          lastActivityAt={row.thread.lastActivityAt}
          minuteNow={minuteNow}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          dimmed={row.dimmed}
          isEditing={isEditing}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onLongPress={onLongPress}
          onQuickArchive={onQuickArchive}
          onOpenMenu={onOpenMenu}
          onOpenPullRequest={onOpenPullRequest}
          onToggleThreadFold={onToggleThreadFold}
          onEditCommit={onEditCommit}
          onEditCancel={onEditCancel}
          onRegisterRow={onRegisterRow}
        />
      );
    case "fold":
      return (
        <FoldRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          label={row.label}
          expanded={row.expanded}
          state={row.state}
          selected={row.selected}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onRegisterRow={onRegisterRow}
        />
      );
    case "empty_fold":
      return (
        <EmptyFoldRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          count={row.count}
          expanded={row.expanded}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onRegisterRow={onRegisterRow}
        />
      );
    case "hidden_section":
      return wrapTopGap(
        <HiddenSectionRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          showHeadingCounts={showHeadingCounts}
          collapsed={row.collapsed}
          count={row.count}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onUnhideAllProjects={onUnhideAllProjects}
          onRegisterRow={onRegisterRow}
        />,
      );
    case "hidden_project":
      return (
        <HiddenProjectRowView
          rowKey={row.key}
          depth={row.depth}
          showIndentGuides={showIndentGuides}
          indentGuideWidths={indentGuideWidths}
          name={row.name}
          iconRef={row.iconRef}
          hiddenKeys={row.hiddenKeys}
          showProjectIcons={showProjectIcons}
          compact={compact}
          density={density}
          dropPosition={dropPosition}
          theme={theme}
          fontSizes={fontSizes}
          onPress={onPress}
          onNewThread={onNewThread}
          onUnhideProject={onUnhideProject}
          onRegisterRow={onRegisterRow}
        />
      );
  }
}

const styles = StyleSheet.create({
  rowOuter: {
    position: "relative",
    marginHorizontal: ROW_HORIZONTAL_MARGIN,
    borderRadius: ROW_BORDER_RADIUS,
    justifyContent: "center",
  },
  rowPressable: {
    flex: 1,
    justifyContent: "center",
  },
  dimmed: {
    opacity: 0.55,
  },
  contentColumn: {
    flex: 1,
    justifyContent: "center",
  },
  mainLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: ROW_GAP,
    minWidth: 0,
  },
  mainLineCompact: {
    gap: 8,
  },
  chevronSlot: {
    width: CHEVRON_SLOT_WIDTH,
    height: CHEVRON_SLOT_WIDTH,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  chevronExpanded: {
    transform: [{ rotate: "90deg" }],
  },
  iconSlot: {
    width: ICON_SLOT_WIDTH,
    height: ICON_SLOT_WIDTH,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  projectIconSlotDesktop: {
    width: 18,
    height: 18,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  projectIconSlotCompact: {
    width: 22,
    height: 22,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  titleText: {
    flex: 1,
    minWidth: 0,
  },
  headingLabelInline: {
    flexShrink: 1,
    minWidth: 0,
  },
  headingSpacer: {
    flex: 1,
    minWidth: 0,
  },
  headingText: {
    fontWeight: "500",
    letterSpacing: 0.1,
  },
  groupHeadingText: {
    fontWeight: "600",
    letterSpacing: 0.1,
  },
  groupBadge: {
    position: "relative",
    overflow: "hidden",
    width: 16,
    height: 16,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  trailing: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flexShrink: 0,
  },
  trailingCompact: {
    gap: 9,
  },
  countChip: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  countChipText: {
    fontSize: 10,
    lineHeight: 16,
    fontWeight: "600",
  },
  idleRing: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 1.5,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dividerRow: {
    marginHorizontal: 12,
    justifyContent: "center",
  },
  dividerLine: {
    height: 1,
  },
  groupEmoji: {
    fontSize: 10,
    lineHeight: 14,
  },
  activityTime: {
    flexShrink: 0,
  },
  offlineBadge: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
  },
  actionButton: {
    width: 20,
    height: 20,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  actionButtonCompact: {
    width: 26,
    height: 26,
  },
  secondaryLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    overflow: "hidden",
    minWidth: 0,
  },
  secondarySegment: {
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
    minWidth: 0,
  },
  secondaryGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  secondaryInline: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  prBadge: {
    position: "relative",
    overflow: "hidden",
    height: 16,
    borderRadius: 4,
    paddingHorizontal: 5,
  },
  prBadgeCompact: {
    height: 18,
  },
  secondaryDiff: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  branchSegment: {
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
    gap: 4,
  },
  branchMiddleWrap: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    overflow: "hidden",
    minWidth: 0,
    gap: 0,
  },
  subagentCapsule: {
    position: "relative",
    overflow: "hidden",
    height: 18,
    paddingLeft: 6,
    paddingRight: 4,
    borderRadius: 9,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    flexShrink: 0,
  },
  subagentCapsuleCompact: {
    height: 26,
    paddingLeft: 10,
    paddingRight: 7,
    borderRadius: 13,
    gap: 5,
  },
  capsulePairGap: {
    marginLeft: 3,
  },
  capsuleChevron: {
    opacity: 0.8,
  },
  subagentCapsuleHovered: {
    opacity: 0.82,
  },
  subagentCapsuleText: {
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  selectedInsideBar: {
    position: "absolute",
    left: 0,
    top: 2,
    bottom: 2,
    width: 2,
    borderRadius: 2,
  },
  secondaryShrink: {
    flexShrink: 1,
    minWidth: 0,
  },
  secondaryShrinkHigh: {
    flexShrink: 4,
    minWidth: 0,
  },
  secondaryShrinkFirst: {
    flexShrink: 10000,
    minWidth: 0,
  },
  secondaryFixed: {
    flexShrink: 0,
  },
  secondaryPressed: {
    opacity: 0.6,
  },
  renameInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  guideLine: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    opacity: 0.85,
  },
  dropBar: {
    position: "absolute",
    left: 4,
    right: 4,
    height: 2,
    borderRadius: 1,
    zIndex: 10,
  },
  dropBarBefore: {
    top: -1,
  },
  dropBarAfter: {
    bottom: -1,
  },
  dropInsideBorder: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
    overflow: "hidden",
    zIndex: 10,
  },
  dropInsideFill: {
    flex: 1,
    opacity: 0.12,
  },
  showAllButton: {
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 5,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  showAllButtonCompact: {
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  showProjectChip: {
    height: 20,
    paddingHorizontal: 6,
    gap: 4,
    borderRadius: 5,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  showProjectChipCompact: {
    height: 28,
    paddingHorizontal: 10,
    gap: 5,
    borderRadius: 6,
  },
});
