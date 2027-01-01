export const SIDEBAR_DEFAULT_WIDTH = 240;
export const SIDEBAR_OVERLAY_DEFAULT_WIDTH = 300;
export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 640;
/** Narrowest diff area preserved while dragging a docked sidebar. */
export const SIDEBAR_MIN_DIFF_UNIFIED = 320;
export const SIDEBAR_MIN_DIFF_SPLIT = 480;
/** Backdrop strip kept visible beside an overlay sidebar so users can still click outside to close it. */
export const SIDEBAR_OVERLAY_MARGIN = 48;
export const SIDEBAR_MAX_DOCKED_RATIO = 0.6;
export const SIDEBAR_KEY_STEP = 16;
export const SIDEBAR_KEY_FAST_STEP = 48;

export interface SidebarBounds {
  min: number;
  max: number;
  defaultWidth: number;
}

export function clampSidebarWidth(width: number, bounds: Pick<SidebarBounds, "min" | "max">): number {
  if (!Number.isFinite(width)) return bounds.min;
  return Math.max(bounds.min, Math.min(bounds.max, Math.round(width)));
}

export function sidebarBounds(options: {
  panelWidth: number;
  view: "unified" | "split";
  docked: boolean;
}): SidebarBounds {
  const { panelWidth, view, docked } = options;
  if (panelWidth <= 0) return { min: 0, max: 0, defaultWidth: 0 };
  if (docked) {
    const minDiff = view === "split" ? SIDEBAR_MIN_DIFF_SPLIT : SIDEBAR_MIN_DIFF_UNIFIED;
    const max = Math.max(
      0,
      Math.min(SIDEBAR_MAX_WIDTH, Math.floor(panelWidth * SIDEBAR_MAX_DOCKED_RATIO), panelWidth - minDiff),
    );
    const min = Math.min(SIDEBAR_MIN_WIDTH, max);
    return { min, max, defaultWidth: clampSidebarWidth(SIDEBAR_DEFAULT_WIDTH, { min, max }) };
  }
  const max = Math.max(0, Math.min(SIDEBAR_MAX_WIDTH, panelWidth - SIDEBAR_OVERLAY_MARGIN));
  const min = Math.min(SIDEBAR_MIN_WIDTH, max);
  return { min, max, defaultWidth: clampSidebarWidth(SIDEBAR_OVERLAY_DEFAULT_WIDTH, { min, max }) };
}

export function resolveSidebarWidth(options: {
  panelWidth: number;
  view: "unified" | "split";
  docked: boolean;
  preferredWidth: number | null;
}): number {
  const bounds = sidebarBounds(options);
  if (options.preferredWidth === null || !Number.isFinite(options.preferredWidth)) {
    return bounds.defaultWidth;
  }
  return clampSidebarWidth(options.preferredWidth, bounds);
}
