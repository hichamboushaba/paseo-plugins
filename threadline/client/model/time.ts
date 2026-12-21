// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).

export const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** Compact relative time: "now", "5m", "2h", "3d", "4w", or a short date. */
export function formatRelativeTime(timestampMs: number, now: number): string | null {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  const elapsed = Math.max(0, now - timestampMs);
  if (elapsed < MINUTE_MS) return "now";
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)}m`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)}h`;
  if (elapsed < 7 * DAY_MS) return `${Math.floor(elapsed / DAY_MS)}d`;
  if (elapsed < 30 * DAY_MS) return `${Math.floor(elapsed / (7 * DAY_MS))}w`;
  return new Date(timestampMs).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
