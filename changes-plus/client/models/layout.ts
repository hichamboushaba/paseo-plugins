import type { DocumentRow } from "./rows.js";

export interface RowMetrics {
  unifiedColumns: number;
  splitColumns: number;
  codeLineHeight: number;
  codePadding: number;
  headerHeight: number;
  barHeight: number;
}

const NOTICE_HEIGHT = 56;
const THREAD_HEIGHT = 48;
const COMPOSER_HEIGHT = 220;
const TAB_COLUMNS = 8;

function wrappedLines(text: string, columns: number): number {
  let length = text.length;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 9) length += TAB_COLUMNS - 1;
  }
  return Math.max(1, Math.ceil(length / Math.max(1, columns)));
}

export function estimateRowHeight(row: DocumentRow, m: RowMetrics): number {
  switch (row.kind) {
    case "file-header":
      return m.headerHeight;
    case "hunk":
    case "expand":
      return m.barHeight;
    case "file-notice":
      return NOTICE_HEIGHT;
    case "thread":
    case "outdated-thread":
      return THREAD_HEIGHT;
    case "composer":
      return COMPOSER_HEIGHT;
    case "line":
      return wrappedLines(row.line.text, m.unifiedColumns) * m.codeLineHeight + m.codePadding;
    case "split": {
      const left = row.left === null ? 1 : wrappedLines(row.left.text, m.splitColumns);
      const right = row.right === null ? 1 : wrappedLines(row.right.text, m.splitColumns);
      return Math.max(left, right) * m.codeLineHeight + m.codePadding;
    }
  }
}

export interface HeightIndex {
  sync(rows: DocumentRow[], metrics: RowMetrics): void;
  report(key: string, height: number): void;
  layoutOf(index: number): { length: number; offset: number; index: number };
}

/**
 * Row heights for `getItemLayout`: estimated until a row has been on screen, measured after that.
 * It lets the list jump to any row at once, which a list of unmeasured rows cannot do.
 */
export function createHeightIndex(): HeightIndex {
  let rows: DocumentRow[] = [];
  let metrics: RowMetrics | null = null;
  let heights: number[] = [];
  let offsets: number[] = [0];
  let positions = new Map<string, number>();
  const measured = new Map<string, number>();
  let dirtyFrom = Number.POSITIVE_INFINITY;

  const refreshOffsets = () => {
    for (let i = dirtyFrom; i < heights.length; i++) offsets[i + 1] = offsets[i] + heights[i];
    dirtyFrom = Number.POSITIVE_INFINITY;
  };

  return {
    sync(nextRows, nextMetrics) {
      if (rows === nextRows && metrics === nextMetrics) return;
      if (metrics !== nextMetrics) measured.clear();
      rows = nextRows;
      metrics = nextMetrics;
      positions = new Map(rows.map((row, index) => [row.key, index]));
      heights = rows.map((row) => measured.get(row.key) ?? estimateRowHeight(row, nextMetrics));
      offsets = [0];
      dirtyFrom = 0;
    },
    report(key, height) {
      measured.set(key, height);
      const index = positions.get(key);
      if (index === undefined || Math.abs(heights[index] - height) < 0.5) return;
      heights[index] = height;
      dirtyFrom = Math.min(dirtyFrom, index);
    },
    layoutOf(index) {
      if (dirtyFrom < heights.length) refreshOffsets();
      return { length: heights[index] ?? 0, offset: offsets[index] ?? 0, index };
    },
  };
}
