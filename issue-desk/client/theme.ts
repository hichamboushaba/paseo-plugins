import type { PluginHostProps } from "@getpaseo/plugin/client";

type PluginTheme = PluginHostProps["theme"];

function rgb(color: string) {
  const hex = color.replace("#", "");
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((index) => Number.parseInt(full.slice(index, index + 2), 16));
}

function mix(from: string, to: string, amount: number) {
  const target = rgb(to);
  const channels = rgb(from).map((value, index) => Math.round(value + (target[index]! - value) * amount));
  return `#${channels.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function isLight(theme: PluginTheme) {
  if (theme.appearance === "light") return true;
  if (theme.appearance === "dark") return false;
  const [red, green, blue] = rgb(theme.colors.surface0);
  return 0.299 * red! + 0.587 * green! + 0.114 * blue! > 128;
}

/** Paseo does not pass these to plugins. The mixes land close to its own values in every built-in theme. */
export function extraColors(theme: PluginTheme) {
  const { surface0, surface2, foreground } = theme.colors;
  if (isLight(theme)) {
    return {
      surface3: mix(surface2, foreground, 0.07),
      borderStrong: mix(surface2, foreground, 0.14),
      segmentThumb: surface0,
      destructive: "#b04138",
    };
  }
  const raised = mix(surface2, foreground, 0.12);
  return { surface3: raised, borderStrong: raised, segmentThumb: raised, destructive: "#c64f43" };
}

/** The soft fill behind a status colour. Paseo's status colours are six-digit hex, so the alpha is appended. */
export function softTint(theme: PluginTheme, color: string) {
  return `${color}${isLight(theme) ? "1f" : "29"}`;
}
