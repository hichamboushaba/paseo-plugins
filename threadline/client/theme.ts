import type { PluginHostProps } from "@getpaseo/plugin/client";

type PluginTheme = PluginHostProps["theme"];

// Paseo does not pass these to plugins. The values are its own dark and light ones.
const DARK = {
  surface3: "#434645",
  destructive: "#c64f43",
  borderStrong: "#434645",
  foregroundFaint: "#969c99",
};

const LIGHT: typeof DARK = {
  surface3: "#e4e4e7",
  destructive: "#b04138",
  borderStrong: "#d4d4d8",
  foregroundFaint: "#6b6b74",
};

function isLight(theme: PluginTheme) {
  const hex = theme.colors.surface0.replace("#", "");
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex.slice(0, 6);
  const value = Number.parseInt(full, 16);
  return 0.299 * (value >> 16) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255) > 128;
}

export function extraColors(theme: PluginTheme) {
  return isLight(theme) ? LIGHT : DARK;
}

/** The soft fill behind a status colour. Paseo's status colours are six-digit hex, so the alpha is appended. */
export function softTint(theme: PluginTheme, color: string) {
  return `${color}${isLight(theme) ? "1f" : "29"}`;
}
