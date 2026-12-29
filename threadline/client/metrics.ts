import type { PluginTheme } from "@getpaseo/plugin";
import type { LayoutDensity } from "../shared/layout.js";
import { visibleBranchName } from "./model/branch.js";
import type { DiffStat, Row } from "./model/types.js";

export const ROW_HEIGHT_DESKTOP = 28;
export const ROW_HEIGHT_COMPACT = 40;
export const HEADING_HEIGHT_DESKTOP = 28;
export const HEADING_HEIGHT_COMPACT = 38;
export const PR_LINE_HEIGHT_DESKTOP = 16;
export const PR_LINE_HEIGHT_COMPACT = 18;
export const SECTION_TOP_GAP = 12;
export const PROJECT_TOP_GAP = 8;

const DENSITY_ROW_HEIGHTS: Record<LayoutDensity, { desktop: number; compact: number }> = {
  compact: { desktop: 24, compact: 34 },
  default: { desktop: ROW_HEIGHT_DESKTOP, compact: ROW_HEIGHT_COMPACT },
  roomy: { desktop: 34, compact: 46 },
};

const DENSITY_HEADING_HEIGHTS: Record<LayoutDensity, { desktop: number; compact: number }> = {
  compact: { desktop: 24, compact: 32 },
  default: { desktop: HEADING_HEIGHT_DESKTOP, compact: HEADING_HEIGHT_COMPACT },
  roomy: { desktop: 30, compact: 40 },
};

const DENSITY_GROUP_HEIGHTS: Record<LayoutDensity, { desktop: number; compact: number }> = {
  compact: { desktop: 22, compact: 28 },
  default: { desktop: 24, compact: 32 },
  roomy: { desktop: 28, compact: 36 },
};

const DENSITY_PROJECT_HEIGHTS: Record<LayoutDensity, { desktop: number; compact: number }> = {
  compact: { desktop: 26, compact: 34 },
  default: { desktop: 30, compact: 40 },
  roomy: { desktop: 34, compact: 44 },
};

const DENSITY_HOST_HEIGHTS: Record<LayoutDensity, { desktop: number; compact: number }> = {
  compact: { desktop: 20, compact: 26 },
  default: { desktop: 22, compact: 28 },
  roomy: { desktop: 26, compact: 32 },
};

const DENSITY_EMPTY_FOLD_HEIGHTS: Record<LayoutDensity, { desktop: number; compact: number }> = {
  compact: { desktop: 22, compact: 30 },
  default: { desktop: 26, compact: 36 },
  roomy: { desktop: 30, compact: 40 },
};

export const DIVIDER_HEIGHT_DESKTOP = 17;
export const DIVIDER_HEIGHT_COMPACT = 21;

export const HEADER_HEIGHT_DESKTOP = 36;
export const HEADER_HEIGHT_COMPACT = 44;
export const LIST_PADDING_TOP = 4;
export const FOOTER_HEIGHT = 56;

export const ROW_HORIZONTAL_MARGIN = 4;
export const ROW_BORDER_RADIUS = 6;
export const ROW_PADDING_LEFT = 8;
/**
 * Paseo's `left-sidebar-resize-handle` covers the rightmost ~4px of sidebar rows,
 * so keep trailing controls at least 10px away from the right edge.
 */
export const ROW_PADDING_RIGHT = 10;

export const INDENT_STEP = 14;
export const CHEVRON_SLOT_WIDTH = 12;
export const ICON_SLOT_WIDTH = 16;
export const ROW_GAP = 6;

export interface FontSizes {
  readonly xs: number;
  readonly sm: number;
  readonly md: number;
  readonly base: number;
}

const DEFAULT_FONT_SIZES: FontSizes = {
  xs: 11,
  sm: 12,
  md: 13,
  base: 14,
};

function isPositiveNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function getFontSizes(theme: PluginTheme): FontSizes {
  const fs = theme.fontSize;
  if (!fs || !isPositiveNumber(fs.base)) {
    return DEFAULT_FONT_SIZES;
  }
  const scale = fs.base / DEFAULT_FONT_SIZES.base;
  return {
    xs: Math.round(DEFAULT_FONT_SIZES.xs * scale),
    sm: isPositiveNumber(fs.sm) ? fs.sm : Math.round(DEFAULT_FONT_SIZES.sm * scale),
    md: Math.round(DEFAULT_FONT_SIZES.md * scale),
    base: fs.base,
  };
}

export function headerHeight(compact: boolean): number {
  return compact ? HEADER_HEIGHT_COMPACT : HEADER_HEIGHT_DESKTOP;
}

export function prLineHeight(compact: boolean, fontSizes?: FontSizes): number {
  const min = compact ? PR_LINE_HEIGHT_COMPACT : PR_LINE_HEIGHT_DESKTOP;
  if (!fontSizes) return min;
  return Math.max(min, fontSizes.xs + (compact ? 6 : 5));
}

export function sectionTopGap(row: Row, index: number, prevRow?: Row): number {
  if (index <= 0) return 0;
  if (
    row.depth === 0 &&
    (row.kind === "group" ||
      row.kind === "project" ||
      row.kind === "no_project" ||
      row.kind === "hidden_section" ||
      row.kind === "status_section" ||
      row.kind === "host_section")
  ) {
    return SECTION_TOP_GAP;
  }
  if (
    row.depth === 1 &&
    row.kind === "project" &&
    prevRow?.kind !== "group" &&
    prevRow?.kind !== "host_section"
  ) {
    return PROJECT_TOP_GAP;
  }
  return 0;
}

export function rowBaseHeight(compact: boolean, density: LayoutDensity = "default"): number {
  const heights = DENSITY_ROW_HEIGHTS[density];
  return compact ? heights.compact : heights.desktop;
}

export function headingHeight(compact: boolean, density: LayoutDensity = "default"): number {
  const heights = DENSITY_HEADING_HEIGHTS[density];
  return compact ? heights.compact : heights.desktop;
}

export function groupHeadingHeight(compact: boolean, density: LayoutDensity = "default"): number {
  const heights = DENSITY_GROUP_HEIGHTS[density];
  return compact ? heights.compact : heights.desktop;
}

export function projectHeadingHeight(compact: boolean, density: LayoutDensity = "default"): number {
  const heights = DENSITY_PROJECT_HEIGHTS[density];
  return compact ? heights.compact : heights.desktop;
}

export function hostHeadingHeight(compact: boolean, density: LayoutDensity = "default"): number {
  const heights = DENSITY_HOST_HEIGHTS[density];
  return compact ? heights.compact : heights.desktop;
}

export function emptyFoldHeight(compact: boolean, density: LayoutDensity = "default"): number {
  const heights = DENSITY_EMPTY_FOLD_HEIGHTS[density];
  return compact ? heights.compact : heights.desktop;
}

export function dividerHeight(compact: boolean): number {
  return compact ? DIVIDER_HEIGHT_COMPACT : DIVIDER_HEIGHT_DESKTOP;
}

export function isHeadingRow(row: Row): boolean {
  return (
    row.kind === "pinned" ||
    row.kind === "group" ||
    row.kind === "project" ||
    row.kind === "host" ||
    row.kind === "no_project" ||
    row.kind === "status_section" ||
    row.kind === "host_section" ||
    row.kind === "hidden_section"
  );
}

export function hasPullRequestLine(row: Row): boolean {
  return (row.kind === "workspace" || row.kind === "thread") && row.pullRequest !== null;
}

export interface RowHeightOptions {
  showDiffStats?: boolean;
  diffStats?: Readonly<Record<string, DiffStat>>;
  showBranches?: boolean;
  showPullRequests?: boolean;
}

export function rowBranch(row: Row, options?: RowHeightOptions): string | null {
  if (options?.showBranches !== true) return null;
  // A pinned thread gives up the workspace line when its workspace is also listed below.
  if (row.kind === "workspace" || (row.kind === "thread" && (row.ownsWorkspaceLine || row.pinned))) {
    return visibleBranchName(row.workspace.branch);
  }
  return null;
}

export function rowDiffStat(row: Row, options?: RowHeightOptions): DiffStat | null {
  if (options?.showDiffStats !== true || options.diffStats === undefined) return null;
  const owns = row.kind === "workspace" || (row.kind === "thread" && row.ownsWorkspaceLine);
  if (!owns) return null;
  const stat = options.diffStats[row.workspace.key];
  if (!stat || (stat.additions <= 0 && stat.deletions <= 0)) return null;
  return stat;
}

export function hasSecondaryLine(row: Row, options?: RowHeightOptions): boolean {
  if ((options?.showPullRequests ?? true) && hasPullRequestLine(row)) return true;
  if (row.kind === "thread" && row.projectLabel !== null) return true;
  if (rowBranch(row, options) !== null) return true;
  if (rowDiffStat(row, options) !== null) return true;
  return false;
}

export function rowHeight(
  row: Row,
  compact: boolean,
  fontSizes?: FontSizes,
  density: LayoutDensity = "default",
  options?: RowHeightOptions,
): number {
  switch (row.kind) {
    case "group":
      return groupHeadingHeight(compact, density);
    case "project":
    case "host_section":
      return projectHeadingHeight(compact, density);
    case "host":
      return hostHeadingHeight(compact, density);
    case "divider":
      return dividerHeight(compact);
    case "pinned":
    case "no_project":
    case "status_section":
    case "hidden_section":
      return headingHeight(compact, density);
    case "empty_fold":
      return emptyFoldHeight(compact, density);
    default: {
      const base = rowBaseHeight(compact, density);
      if (hasSecondaryLine(row, options)) {
        return base + prLineHeight(compact, fontSizes);
      }
      return base;
    }
  }
}

export function rowPaddingLeft(depth: number): number {
  return ROW_PADDING_LEFT + depth * INDENT_STEP;
}

/**
 * X-coordinate (within the row container) of the 1px vertical indent guide line
 * corresponding to ancestor `level` (0 <= level < depth), centered under that
 * level's leading icon slot.
 */
export function guideLineLeft(level: number, slotWidth = ICON_SLOT_WIDTH): number {
  return ROW_PADDING_LEFT + level * INDENT_STEP + Math.floor(slotWidth / 2);
}

export interface ItemLayouts {
  offsets: number[];
  lengths: number[];
}

export function buildItemLayouts(
  rows: readonly Row[],
  compact: boolean,
  fontSizes?: FontSizes,
  density: LayoutDensity = "default",
  options?: RowHeightOptions,
): ItemLayouts {
  const offsets: number[] = new Array(rows.length);
  const lengths: number[] = new Array(rows.length);
  let offset = LIST_PADDING_TOP;
  for (let i = 0; i < rows.length; i += 1) {
    const length =
      rowHeight(rows[i], compact, fontSizes, density, options) +
      sectionTopGap(rows[i], i, rows[i - 1]);
    offsets[i] = offset;
    lengths[i] = length;
    offset += length;
  }
  return { offsets, lengths };
}
