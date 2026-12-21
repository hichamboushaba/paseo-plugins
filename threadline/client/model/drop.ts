import {
  moveGroup,
  movePin,
  moveProject,
  pinThread,
  unpinThread,
  type LayoutEdit,
} from "./layout.js";
import type { Row, ThreadRow } from "./types.js";

export const PIN_BAR_TARGET = "__pin_bar__";
export const FOOTER_TARGET = "__footer__";

export interface DropIndicator {
  targetKey: string;
  position: "before" | "after" | "inside";
}

export interface DropResolution {
  edit: LayoutEdit;
  indicator: DropIndicator;
}

export function isDraggableRow(row: Row): boolean {
  if (row.kind === "thread") return !row.isSubagent;
  return row.kind === "project" || row.kind === "group";
}

function findPinnedAncestor(
  rows: readonly Row[],
  startIndex: number,
  pinnedIndex: number,
): ThreadRow | null {
  for (let i = startIndex - 1; i > pinnedIndex; i -= 1) {
    const candidate = rows[i];
    if (candidate.kind === "thread" && candidate.pinned && !candidate.isSubagent) {
      return candidate;
    }
  }
  return null;
}

function findLastEntryRowKey(rows: readonly Row[], entry: string, fallback: string): string {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].entry === entry) return rows[i].key;
  }
  return fallback;
}

function findLastGroupRowKey(rows: readonly Row[], groupId: string, fallback: string): string {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    if (rows[i].group === groupId) return rows[i].key;
  }
  return fallback;
}

export function resolveDrop(
  rows: readonly Row[],
  draggedKey: string,
  overKey: string,
  lowerHalf: boolean,
  shownUngroupedPlacements: readonly string[] = [],
): DropResolution | null {
  const draggedIndex = rows.findIndex((row) => row.key === draggedKey);
  if (draggedIndex === -1) return null;
  const dragged = rows[draggedIndex];
  if (!isDraggableRow(dragged)) return null;

  const pinnedIndex = rows.findIndex((row) => row.kind === "pinned");
  let pinnedEndIndex = -1;
  if (pinnedIndex !== -1) {
    pinnedEndIndex = pinnedIndex + 1;
    while (pinnedEndIndex < rows.length && rows[pinnedEndIndex].depth > 0) {
      pinnedEndIndex += 1;
    }
  }
  const hasPinnedSection = pinnedIndex !== -1;

  if (dragged.kind === "thread") {
    if (overKey === PIN_BAR_TARGET) {
      if (hasPinnedSection || dragged.pinned) return null;
      return {
        edit: (layout) => pinThread(layout, dragged.thread.key, 0),
        indicator: { targetKey: PIN_BAR_TARGET, position: "inside" },
      };
    }

    if (overKey === FOOTER_TARGET) {
      if (!dragged.pinned) return null;
      return {
        edit: (layout) => unpinThread(layout, dragged.thread.key),
        indicator: { targetKey: FOOTER_TARGET, position: "inside" },
      };
    }

    const overIndex = rows.findIndex((row) => row.key === overKey);
    if (overIndex === -1) return null;
    const over = rows[overIndex];
    if (
      over.kind === "no_project" ||
      over.kind === "hidden_section" ||
      over.kind === "hidden_project" ||
      over.kind === "empty_fold"
    ) {
      return null;
    }
    const inPinnedSection =
      hasPinnedSection && overIndex >= pinnedIndex && overIndex < pinnedEndIndex;

    if (inPinnedSection) {
      if (over.kind === "pinned") {
        const firstPinned = rows
          .slice(pinnedIndex + 1, pinnedEndIndex)
          .find((row): row is ThreadRow => row.kind === "thread" && row.pinned && !row.isSubagent);
        if (firstPinned && firstPinned.key === dragged.key) return null;
        return {
          edit: (layout) => pinThread(layout, dragged.thread.key, 0),
          indicator: { targetKey: over.key, position: "inside" },
        };
      }
      if (over.kind === "thread" && over.pinned && !over.isSubagent) {
        if (over.key === dragged.key) return null;
        return {
          edit: (layout) => movePin(layout, dragged.thread.key, over.thread.key, lowerHalf),
          indicator: { targetKey: over.key, position: lowerHalf ? "after" : "before" },
        };
      }
      const owner = findPinnedAncestor(rows, overIndex, pinnedIndex);
      if (!owner || owner.key === dragged.key) return null;
      return {
        edit: (layout) => movePin(layout, dragged.thread.key, owner.thread.key, true),
        indicator: { targetKey: owner.key, position: "after" },
      };
    }

    if (!dragged.pinned) return null;
    return {
      edit: (layout) => unpinThread(layout, dragged.thread.key),
      indicator: { targetKey: over.key, position: "inside" },
    };
  }

  if (dragged.kind === "project") {
    const movingPlacements = dragged.placements.map((placement) => placement.key);
    if (overKey === FOOTER_TARGET) {
      return {
        edit: (layout) =>
          moveProject(layout, movingPlacements, { groupId: null }, shownUngroupedPlacements),
        indicator: { targetKey: FOOTER_TARGET, position: "inside" },
      };
    }
    if (overKey === PIN_BAR_TARGET) return null;

    const over = rows.find((row) => row.key === overKey);
    if (!over) return null;

    if (over.kind === "group") {
      return {
        edit: (layout) =>
          moveProject(
            layout,
            movingPlacements,
            { groupId: over.groupId },
            shownUngroupedPlacements,
          ),
        indicator: { targetKey: over.key, position: "inside" },
      };
    }

    if (over.entry !== null && over.entry !== dragged.entry) {
      const anchorProjectRow = rows.find(
        (row) => row.kind === "project" && row.entry === over.entry,
      );
      if (!anchorProjectRow || anchorProjectRow.kind !== "project") return null;
      const anchorPlacements = anchorProjectRow.placements.map((placement) => placement.key);
      const indicatorKey = lowerHalf
        ? findLastEntryRowKey(rows, over.entry, over.key)
        : anchorProjectRow.key;
      return {
        edit: (layout) =>
          moveProject(
            layout,
            movingPlacements,
            { groupId: over.group, anchorPlacements, after: lowerHalf },
            shownUngroupedPlacements,
          ),
        indicator: { targetKey: indicatorKey, position: lowerHalf ? "after" : "before" },
      };
    }

    return null;
  }

  if (dragged.kind !== "group") return null;
  if (overKey === PIN_BAR_TARGET || overKey === FOOTER_TARGET) return null;
  const over = rows.find((row) => row.key === overKey);
  if (!over || over.group === null || over.group === dragged.groupId) return null;
  const targetGroupId = over.group;
  const targetGroupRow = rows.find(
    (row) => row.kind === "group" && row.groupId === targetGroupId,
  );
  const indicatorKey = lowerHalf
    ? findLastGroupRowKey(rows, targetGroupId, over.key)
    : (targetGroupRow ? targetGroupRow.key : over.key);
  return {
    edit: (layout) => moveGroup(layout, dragged.groupId, targetGroupId, lowerHalf),
    indicator: { targetKey: indicatorKey, position: lowerHalf ? "after" : "before" },
  };
}
