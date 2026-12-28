import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  GROUP_BY_MODES,
  LAYOUT_DENSITIES,
  type GroupBy,
  type Layout,
  type LayoutDensity,
  type LayoutSort,
} from "../shared/layout.js";
import { ROW_BORDER_RADIUS, type FontSizes } from "./metrics.js";
import { isDefaultDisplayOptions, type DisplayBooleanKey } from "./model/layout.js";

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  project: "Project",
  status: "Status",
  host: "Host",
  recent: "Recent",
};

const SORT_OPTIONS: readonly { value: LayoutSort; label: string }[] = [
  { value: "updated", label: "Updated" },
  { value: "created", label: "Created" },
  { value: "title", label: "Title" },
  { value: "manual", label: "Manual" },
];

const DENSITY_LABELS: Record<LayoutDensity, string> = {
  compact: "Compact",
  default: "Default",
  roomy: "Roomy",
};

function DisplayOptionSwitch({
  label,
  checked,
  hint,
  indented = false,
  disabled = hint !== undefined,
  rowMinHeight,
  horizontalPadding,
  theme,
  fontSizes,
  onToggle,
}: {
  label: string;
  checked: boolean;
  hint?: string;
  indented?: boolean;
  disabled?: boolean;
  rowMinHeight: number;
  horizontalPadding: number;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onToggle: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked, disabled }}
      aria-checked={checked}
      disabled={disabled}
      onPress={disabled ? undefined : onToggle}
      style={[
        styles.menuOption,
        {
          minHeight: rowMinHeight,
          paddingLeft: indented ? horizontalPadding + 16 : horizontalPadding,
          paddingRight: horizontalPadding,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <View style={styles.menuOptionLabel}>
        <Text
          style={[
            styles.menuOptionText,
            { color: theme.colors.foreground, fontSize: fontSizes.md },
          ]}
        >
          {label}
        </Text>
        {hint !== undefined ? (
          <View
            style={[
              styles.hintChip,
              { borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 },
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
              {hint}
            </Text>
          </View>
        ) : null}
      </View>
      <View
        style={[
          styles.checkBox,
          {
            borderColor: checked ? theme.colors.accent : theme.colors.border,
            backgroundColor: checked ? theme.colors.accent : "transparent",
          },
        ]}
      >
        {checked ? (
          <Icon name="Check" size={11} color={theme.colors.accentForeground} />
        ) : null}
      </View>
    </Pressable>
  );
}

function SegmentedRow<T extends string>({
  label,
  options,
  value,
  disabledValue,
  compact,
  horizontalPadding,
  theme,
  fontSizes,
  onSelect,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  disabledValue?: T;
  compact: boolean;
  horizontalPadding: number;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onSelect: (next: T) => void;
}) {
  return (
    <View style={styles.segmentedSection}>
      <Text
        style={[
          styles.menuSectionLabel,
          {
            color: theme.colors.foregroundMuted,
            fontSize: fontSizes.xs,
            paddingHorizontal: horizontalPadding,
          },
        ]}
      >
        {label}
      </Text>
      <View
        style={[
          styles.segmentedControl,
          {
            marginHorizontal: Math.max(0, horizontalPadding - 2),
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
          },
        ]}
      >
        {options.map((option) => {
          const active = value === option.value;
          const disabled = option.value === disabledValue;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: active, disabled }}
              aria-checked={active}
              disabled={disabled}
              onPress={active ? undefined : () => onSelect(option.value)}
              style={[
                styles.segmentButton,
                { minHeight: compact ? 34 : 26, opacity: disabled ? 0.45 : 1 },
                active ? { backgroundColor: theme.colors.surface2 } : undefined,
              ]}
            >
              <Text
                numberOfLines={1}
                style={{
                  color: active ? theme.colors.foreground : theme.colors.foregroundMuted,
                  fontSize: fontSizes.xs,
                  fontWeight: active ? "600" : "400",
                }}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function SectionWrapper({
  title,
  variant,
  horizontalPadding,
  theme,
  fontSizes,
  children,
}: {
  title: string;
  variant: "popover" | "page";
  horizontalPadding: number;
  theme: PluginTheme;
  fontSizes: FontSizes;
  children: React.ReactNode;
}) {
  if (variant === "page") {
    return (
      <View style={styles.pageSection}>
        <Text
          style={[
            styles.pageSectionTitle,
            { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
          ]}
        >
          {title}
        </Text>
        <View
          style={[
            styles.pageCard,
            {
              backgroundColor: theme.colors.surface1,
              borderColor: theme.colors.border,
            },
          ]}
        >
          {children}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.popoverSection}>
      <Text
        style={[
          styles.menuSectionLabel,
          {
            color: theme.colors.foregroundMuted,
            fontSize: fontSizes.xs,
            paddingHorizontal: horizontalPadding,
          },
        ]}
      >
        {title}
      </Text>
      {children}
    </View>
  );
}

export interface DisplayOptionsBodyProps {
  layout: Layout;
  theme: PluginTheme;
  fontSizes: FontSizes;
  compact: boolean;
  variant?: "popover" | "page";
  hostLabel: string | null;
  onSelectGroupBy: (groupBy: GroupBy) => void;
  onSelectSort: (sort: LayoutSort) => void;
  onSelectDensity: (density: LayoutDensity) => void;
  onToggleOption: (key: DisplayBooleanKey) => void;
  onResetDisplay: () => void;
}

const GROUP_BY_OPTIONS: readonly { value: GroupBy; label: string }[] = GROUP_BY_MODES.map(
  (value) => ({ value, label: GROUP_BY_LABELS[value] }),
);

const DENSITY_OPTIONS: readonly { value: LayoutDensity; label: string }[] = LAYOUT_DENSITIES.map(
  (value) => ({ value, label: DENSITY_LABELS[value] }),
);

export function DisplayOptionsBody({
  layout,
  theme,
  fontSizes,
  compact,
  variant = "popover",
  hostLabel,
  onSelectGroupBy,
  onSelectSort,
  onSelectDensity,
  onToggleOption,
  onResetDisplay,
}: DisplayOptionsBodyProps) {
  const isPage = variant === "page";
  const rowMinHeight = compact ? 42 : isPage ? 38 : 28;
  const horizontalPadding = isPage ? 14 : 10;
  const atDefaults = isDefaultDisplayOptions(layout);
  const prSubDisabled = !layout.showPullRequests;
  const listsProjects = layout.groupBy === "project" || layout.groupBy === "host";
  const sort = layout.sort === "manual" && !listsProjects ? "updated" : layout.sort;
  const statusHint = layout.groupBy === "status" ? "In Status" : undefined;
  const projectsHint = listsProjects ? undefined : "Project / Host";

  const divider = isPage ? null : (
    <View style={[styles.menuDivider, { backgroundColor: theme.colors.border }]} />
  );

  const rowDivider = isPage ? (
    <View style={[styles.pageRowDivider, { backgroundColor: theme.colors.border }]} />
  ) : null;

  const renderSegmentedRows = () => (
    <>
      <SegmentedRow
        label="Group by"
        options={GROUP_BY_OPTIONS}
        value={layout.groupBy}
        compact={compact}
        horizontalPadding={horizontalPadding}
        theme={theme}
        fontSizes={fontSizes}
        onSelect={onSelectGroupBy}
      />
      <View style={isPage ? styles.pageSegmentGap : styles.popoverSegmentGap} />
      <SegmentedRow
        label="Sort threads"
        options={SORT_OPTIONS}
        value={sort}
        disabledValue={listsProjects ? undefined : "manual"}
        compact={compact}
        horizontalPadding={horizontalPadding}
        theme={theme}
        fontSizes={fontSizes}
        onSelect={onSelectSort}
      />
      <View style={isPage ? styles.pageSegmentGap : styles.popoverSegmentGap} />
      <SegmentedRow
        label="Density"
        options={DENSITY_OPTIONS}
        value={layout.density}
        compact={compact}
        horizontalPadding={horizontalPadding}
        theme={theme}
        fontSizes={fontSizes}
        onSelect={onSelectDensity}
      />
    </>
  );

  return (
    <View style={isPage ? styles.pageBody : styles.menuBody}>
      {isPage ? (
        <View style={styles.pageSection}>
          <Text
            style={[
              styles.pageSectionTitle,
              { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
            ]}
          >
            Layout
          </Text>
          <View
            style={[
              styles.pageCard,
              styles.pageSegmentedCard,
              {
                backgroundColor: theme.colors.surface1,
                borderColor: theme.colors.border,
              },
            ]}
          >
            {renderSegmentedRows()}
          </View>
        </View>
      ) : (
        renderSegmentedRows()
      )}

      {divider}

      <SectionWrapper
        title="List & sections"
        variant={variant}
        horizontalPadding={horizontalPadding}
        theme={theme}
        fontSizes={fontSizes}
      >
        <DisplayOptionSwitch
          label="Unread first"
          checked={layout.unreadFirst}
          hint={sort === "manual" ? "In Manual" : statusHint}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("unreadFirst")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Hide empty projects"
          checked={layout.hideEmptyProjects}
          hint={projectsHint}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("hideEmptyProjects")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Fold empty workspaces"
          checked={layout.foldEmptyWorkspaces}
          hint={projectsHint}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("foldEmptyWorkspaces")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Search bar"
          checked={layout.showSearch}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showSearch")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Attention filters"
          checked={layout.showAttentionFilters}
          hint={statusHint}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showAttentionFilters")}
        />
      </SectionWrapper>

      {divider}

      <SectionWrapper
        title="Row details"
        variant={variant}
        horizontalPadding={horizontalPadding}
        theme={theme}
        fontSizes={fontSizes}
      >
        <DisplayOptionSwitch
          label="Project icons"
          checked={layout.showProjectIcons}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showProjectIcons")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Provider icon colors"
          checked={layout.colorProviderIcons}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("colorProviderIcons")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Activity time"
          checked={layout.showActivityTime}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showActivityTime")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Heading counts"
          checked={layout.showHeadingCounts}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showHeadingCounts")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Indent guides"
          checked={layout.showIndentGuides}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showIndentGuides")}
        />
      </SectionWrapper>

      {divider}

      <SectionWrapper
        title="Branch, PR & diff"
        variant={variant}
        horizontalPadding={horizontalPadding}
        theme={theme}
        fontSizes={fontSizes}
      >
        <DisplayOptionSwitch
          label="Branch names"
          checked={layout.showBranches}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showBranches")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Pull requests"
          checked={layout.showPullRequests}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showPullRequests")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="PR checks"
          checked={layout.showPrChecks}
          indented
          disabled={prSubDisabled}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showPrChecks")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="PR review status"
          checked={layout.showPrReview}
          indented
          disabled={prSubDisabled}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showPrReview")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="PR conflicts"
          checked={layout.showPrConflicts}
          indented
          disabled={prSubDisabled}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showPrConflicts")}
        />
        {rowDivider}
        <DisplayOptionSwitch
          label="Diff stats"
          checked={layout.showDiffStats}
          rowMinHeight={rowMinHeight}
          horizontalPadding={horizontalPadding}
          theme={theme}
          fontSizes={fontSizes}
          onToggle={() => onToggleOption("showDiffStats")}
        />
      </SectionWrapper>

      {divider}

      <View
        style={[
          isPage ? styles.pageFooter : styles.popoverFooter,
          isPage ? undefined : { paddingHorizontal: horizontalPadding },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reset display defaults"
          accessibilityState={{ disabled: atDefaults }}
          disabled={atDefaults}
          onPress={atDefaults ? undefined : onResetDisplay}
          style={[
            styles.resetButton,
            {
              minHeight: compact ? 38 : isPage ? 34 : 28,
              borderColor: theme.colors.border,
              backgroundColor: isPage ? theme.colors.surface1 : "transparent",
              opacity: atDefaults ? 0.45 : 1,
            },
          ]}
        >
          <Text
            style={{
              color: atDefaults ? theme.colors.foregroundMuted : theme.colors.foreground,
              fontSize: fontSizes.xs,
              fontWeight: "500",
            }}
          >
            Reset display defaults
          </Text>
        </Pressable>
        {hostLabel !== null ? (
          <Text
            style={[
              styles.savedOn,
              { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
              isPage ? undefined : styles.savedOnPopover,
            ]}
          >
            Settings saved on {hostLabel}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  menuBody: {
    gap: 2,
    paddingBottom: 2,
  },
  pageBody: {
    gap: 18,
  },
  segmentedSection: {
    gap: 4,
  },
  popoverSegmentGap: {
    height: 6,
  },
  pageSegmentGap: {
    height: 12,
  },
  popoverSection: {
    gap: 1,
  },
  pageSection: {
    gap: 6,
  },
  pageSectionTitle: {
    fontWeight: "600",
    letterSpacing: 0.2,
    paddingHorizontal: 2,
  },
  pageCard: {
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS + 2,
    overflow: "hidden",
  },
  pageSegmentedCard: {
    paddingVertical: 12,
  },
  pageRowDivider: {
    height: 1,
    marginLeft: 14,
  },
  menuSectionLabel: {
    fontWeight: "600",
    paddingTop: 2,
    paddingBottom: 2,
  },
  menuOption: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: 4,
  },
  menuOptionLabel: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingRight: 8,
  },
  menuOptionText: {
    flexShrink: 1,
  },
  hintChip: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
    flexShrink: 0,
  },
  menuDivider: {
    height: 1,
    marginVertical: 6,
    marginHorizontal: 8,
  },
  segmentedControl: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS,
    padding: 2,
    gap: 2,
  },
  segmentButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: ROW_BORDER_RADIUS - 2,
    paddingHorizontal: 4,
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
  popoverFooter: {
    paddingTop: 2,
    paddingBottom: 2,
  },
  pageFooter: {
    alignItems: "flex-start",
    paddingTop: 2,
  },
  savedOn: {
    paddingTop: 8,
  },
  savedOnPopover: {
    textAlign: "center",
  },
  resetButton: {
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
});
