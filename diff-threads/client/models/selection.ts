import type { LineSide } from "../../shared/contracts.js";

export interface Selection { path: string; side: LineSide; from: number; to: number }

function fresh(path: string, side: LineSide, line: number): Selection {
  return { path, side, from: line, to: line };
}

export function selectLine(
  current: Selection | null,
  line: Omit<Selection, "from" | "to"> & { line: number },
  how: "click" | "extend" | "tap",
): Selection {
  if (how === "click") return fresh(line.path, line.side, line.line);
  if (how === "extend") {
    if (current !== null && current.path === line.path && current.side === line.side) {
      return {
        path: line.path,
        side: line.side,
        from: Math.min(current.from, line.line),
        to: Math.max(current.to, line.line),
      };
    }
    return fresh(line.path, line.side, line.line);
  }
  if (current === null || current.path !== line.path || current.side !== line.side) {
    return fresh(line.path, line.side, line.line);
  }
  if (current.from === current.to) {
    return {
      path: line.path,
      side: line.side,
      from: Math.min(current.from, line.line),
      to: Math.max(current.from, line.line),
    };
  }
  return fresh(line.path, line.side, line.line);
}
