import type { PluginHostProps } from "@getpaseo/plugin/client";

export type PluginTheme = PluginHostProps["theme"];

export function sizes(theme: PluginTheme) {
  const sm = theme.fontSize?.sm ?? 12;
  const base = theme.fontSize?.base ?? 14;
  return { sm, base, smLine: sm + 4, baseLine: base + 6 };
}

// Paseo does not pass these to plugins. The values are its own dark and light ones.
const DARK = {
  surface3: "#434645",
  destructive: "#c64f43",
  borderStrong: "#434645",
  foregroundFaint: "#969c99",
  focus: "#248655",
};

const LIGHT: typeof DARK = {
  surface3: "#e4e4e7",
  destructive: "#b04138",
  borderStrong: "#d4d4d8",
  foregroundFaint: "#6b6b74",
  focus: "#20744a",
};

export function extraColors(theme: PluginTheme) {
  const hex = theme.colors.surface0.replace("#", "");
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex.slice(0, 6);
  const value = Number.parseInt(full, 16);
  const brightness = 0.299 * (value >> 16) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return brightness > 128 ? LIGHT : DARK;
}
