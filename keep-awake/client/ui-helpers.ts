import type { PluginHostProps } from "@getpaseo/plugin/client";

export type PluginTheme = PluginHostProps["theme"];

/**
 * Shared type scale for the popover and the settings screen, scaled from the
 * host's Appearance settings with fallbacks for hosts that supply no sizes.
 * `code` falls back to `sm` because command lines read best at text size when
 * the host provides no dedicated code size.
 */
export function sizes(theme: PluginTheme) {
  const sm = theme.fontSize?.sm ?? 13;
  return {
    xs: Math.max(11, sm - 1),
    sm,
    base: theme.fontSize?.base ?? 14,
    lg: theme.fontSize?.lg ?? 16,
    code: theme.fontSize?.code ?? sm,
  };
}
