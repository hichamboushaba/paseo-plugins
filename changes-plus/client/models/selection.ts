import type { DiffLine, LineSide } from "../../shared/contracts.js";

export interface Selection { path: string; side: LineSide; from: number; to: number; anchor?: number }

function fresh(path: string, side: LineSide, line: number): Selection {
  return { path, side, from: line, to: line, anchor: line };
}

export function selectLine(
  current: Selection | null,
  line: Omit<Selection, "from" | "to" | "anchor"> & { line: number },
  how: "click" | "extend" | "tap",
): Selection | null {
  if (how === "click") return fresh(line.path, line.side, line.line);
  if (how === "extend") {
    if (current !== null && current.path === line.path && current.side === line.side) {
      const base = current.anchor ?? current.from;
      return {
        path: line.path,
        side: line.side,
        from: Math.min(base, line.line),
        to: Math.max(base, line.line),
        anchor: base,
      };
    }
    return fresh(line.path, line.side, line.line);
  }
  if (current === null || current.path !== line.path || current.side !== line.side) {
    return fresh(line.path, line.side, line.line);
  }
  if (current.from === current.to && current.from === line.line) {
    return null;
  }
  const base = current.anchor ?? current.from;
  return {
    path: line.path,
    side: line.side,
    from: Math.min(base, line.line),
    to: Math.max(base, line.line),
    anchor: base,
  };
}

/**
 * Applies a press or drag on a diff row. Extending keeps to the side the selection started on, so a
 * drag over a line that side does not have leaves the selection alone.
 */
export function selectDiffLine(
  current: Selection | null,
  row: { path: string; line: DiffLine; side: LineSide },
  how: "click" | "extend" | "tap" | "drag",
): Selection | null {
  const numberOn = (side: LineSide) => (side === "old" ? row.line.oldLine : row.line.newLine);
  const keepSide = how !== "click" && current !== null && current.path === row.path && numberOn(current.side) !== null;
  if (how === "drag" && !keepSide) return current;
  const side = keepSide ? current.side : row.side;
  const line = numberOn(side);
  if (line === null) return current;
  return selectLine(current, { path: row.path, side, line }, how === "drag" ? "extend" : how);
}

function stepLine(sorted: number[], target: number, delta: -1 | 1): number | undefined {
  const index = sorted.indexOf(target);
  if (index >= 0) return sorted[index + delta];
  if (delta === -1) {
    for (let i = sorted.length - 1; i >= 0; i--) {
      if (sorted[i] < target) return sorted[i];
    }
    return undefined;
  }
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i] > target) return sorted[i];
  }
  return undefined;
}

export function adjustSelection(
  selection: Selection,
  availableLines: number[],
  edge: "start" | "end",
  delta: -1 | 1,
): Selection {
  const sorted = Array.from(new Set(availableLines)).sort((a, b) => a - b);
  if (sorted.length === 0) return selection;

  if (edge === "start") {
    const nextFrom = stepLine(sorted, selection.from, delta);
    if (nextFrom === undefined || nextFrom > selection.to) return selection;
    return {
      path: selection.path,
      side: selection.side,
      from: nextFrom,
      to: selection.to,
      anchor: selection.anchor ?? selection.to,
    };
  }

  const nextTo = stepLine(sorted, selection.to, delta);
  if (nextTo === undefined || nextTo < selection.from) return selection;
  return {
    path: selection.path,
    side: selection.side,
    from: selection.from,
    to: nextTo,
    anchor: selection.anchor ?? selection.from,
  };
}
