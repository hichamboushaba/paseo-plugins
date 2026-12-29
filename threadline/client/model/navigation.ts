import type { Row, Thread, ThreadRow } from "./types.js";

export function pickAdjacentThread(
  rows: readonly Row[],
  activeKey: string | null,
  direction: 1 | -1,
): Thread | null {
  const threadRows: ThreadRow[] = [];
  for (const row of rows) {
    if (row.kind === "thread") {
      threadRows.push(row);
    }
  }
  const len = threadRows.length;
  if (len === 0) return null;

  let idx = activeKey !== null ? threadRows.findIndex((row) => row.thread.key === activeKey) : -1;
  if (idx === -1) {
    idx = threadRows.findIndex((row) => row.selectedInside === true);
  }

  if (idx === -1) {
    return direction === 1 ? threadRows[0].thread : threadRows[len - 1].thread;
  }

  if (len === 1) {
    return threadRows[0].thread.key === activeKey ? null : threadRows[0].thread;
  }

  return threadRows[(idx + direction + len) % len].thread;
}

export function pickNextAttentionThread(
  expandedRows: readonly Row[],
  activeKey: string | null,
): Thread | null {
  const tier1: ThreadRow[] = [];
  const tier2: ThreadRow[] = [];
  const tier3: ThreadRow[] = [];

  for (const row of expandedRows) {
    if (row.kind !== "thread" || row.dimmed) continue;
    if (row.state === "needs_input") {
      tier1.push(row);
    } else if (row.state === "failed") {
      tier2.push(row);
    } else if (!row.isSubagent && row.state === "unread") {
      tier3.push(row);
    }
  }

  const candidates = [...tier1, ...tier2, ...tier3];
  if (candidates.length === 0) return null;

  if (activeKey !== null) {
    const idx = candidates.findIndex((row) => row.thread.key === activeKey);
    if (idx !== -1) {
      return candidates[(idx + 1) % candidates.length].thread;
    }
  }

  return candidates[0].thread;
}
