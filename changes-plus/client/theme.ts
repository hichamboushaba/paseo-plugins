import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import type { TokenKind } from "./models/highlight.js";

export type PluginTheme = PluginHostProps["theme"];

export interface Palette {
  isLight: boolean;
  surface0: string;
  surface1: string;
  surface2: string;
  surface3: string;
  border: string;
  borderStrong: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  destructive: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
  softTint(color: string): string;
  codeBg: string;
  addBg: string;
  addWord: string;
  delBg: string;
  delWord: string;
  selectBg: string;
  selectBorder: string;
  findBg: string;
  findActiveBg: string;
  findActiveText: string;
  hunkBg: string;
  infoTint: string;
  infoText: string;
  warnTint: string;
  successTint: string;
  dangerTint: string;
  syn: Record<TokenKind, string>;
  fontSize: { sm: number; base: number; code: number };
  codeLineHeight: number;
  mono: string;
}

interface Tints {
  codeBg: string;
  addBg: string;
  addWord: string;
  delBg: string;
  delWord: string;
  selectBg: string;
  selectBorder: string;
  findBg: string;
  findActiveBg: string;
  findActiveText: string;
  hunkBg: string;
  infoText: string;
  syn: { keyword: string; string: string; comment: string; number: string; type: string };
}

const DARK: Tints = {
  codeBg: "#141716",
  addBg: "#172920",
  addWord: "#1f3b2c",
  delBg: "#2d1a1a",
  delWord: "#4a2525",
  selectBg: "#1e2d3b",
  selectBorder: "#4a82b5",
  findBg: "rgba(234, 179, 8, 0.24)",
  findActiveBg: "#c8841c",
  findActiveText: "#141716",
  hunkBg: "#1b2022",
  infoText: "#69aee3",
  syn: { keyword: "#c594c5", string: "#99c794", comment: "#99a19e", number: "#e6a96b", type: "#d9c07c" },
};

const LIGHT: Tints = {
  codeBg: "#f4f4f5",
  addBg: "#e6f5ea",
  addWord: "#c6e8d1",
  delBg: "#fcecea",
  delWord: "#f7d0cd",
  selectBg: "#e2effa",
  selectBorder: "#3c78ad",
  findBg: "rgba(234, 179, 8, 0.30)",
  findActiveBg: "#f0a018",
  findActiveText: "#141716",
  hunkBg: "#e9eef1",
  infoText: "#2168a6",
  syn: { keyword: "#7b3a8c", string: "#2f652c", comment: "#545c59", number: "#8a4708", type: "#6b5000" },
};

const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
});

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
  const [red, green, blue] = rgb(theme.colors.surface0);
  return 0.299 * red! + 0.587 * green! + 0.114 * blue! > 128;
}

/** Paseo does not pass these to plugins. The mixes land close to its own values in every built-in theme. */
export function extraColors(theme: PluginTheme) {
  const { surface2, foreground } = theme.colors;
  return isLight(theme)
    ? { surface3: mix(surface2, foreground, 0.07), borderStrong: mix(surface2, foreground, 0.14), destructive: "#b04138" }
    : { surface3: mix(surface2, foreground, 0.12), borderStrong: mix(surface2, foreground, 0.12), destructive: "#c64f43" };
}

/** The soft fill behind a status colour. Paseo's status colours are six-digit hex, so the alpha is appended. */
export function softTint(theme: PluginTheme, color: string) {
  return `${color}${isLight(theme) ? "1f" : "29"}`;
}

const cache = new WeakMap<PluginTheme, Palette>();

/** Cached per theme object, so memoized rows can compare palettes by reference. */
export function palette(theme: PluginTheme): Palette {
  let value = cache.get(theme);
  if (value === undefined) {
    value = buildPalette(theme);
    cache.set(theme, value);
  }
  return value;
}

function buildPalette(theme: PluginTheme): Palette {
  const light = isLight(theme);
  const extra = extraColors(theme);
  const tint = (color: string) => softTint(theme, color);
  const tints = light ? LIGHT : DARK;
  const colors = theme.colors;
  const code = theme.fontSize?.code ?? 12;
  return {
    isLight: light,
    surface0: colors.surface0,
    surface1: colors.surface1,
    surface2: colors.surface2,
    surface3: extra.surface3,
    border: colors.border,
    borderStrong: extra.borderStrong,
    foreground: colors.foreground,
    foregroundMuted: colors.foregroundMuted,
    accent: colors.accent,
    accentForeground: colors.accentForeground,
    destructive: extra.destructive,
    statusSuccess: colors.statusSuccess,
    statusWarning: colors.statusWarning,
    statusDanger: colors.statusDanger,
    softTint: tint,
    codeBg: tints.codeBg,
    addBg: tints.addBg,
    addWord: tints.addWord,
    delBg: tints.delBg,
    delWord: tints.delWord,
    selectBg: tints.selectBg,
    selectBorder: tints.selectBorder,
    findBg: tints.findBg,
    findActiveBg: tints.findActiveBg,
    findActiveText: tints.findActiveText,
    hunkBg: tints.hunkBg,
    infoTint: tint(tints.infoText),
    infoText: tints.infoText,
    warnTint: tint(colors.statusWarning),
    successTint: tint(colors.statusSuccess),
    dangerTint: tint(colors.statusDanger),
    syn: { plain: colors.foreground, ...tints.syn },
    fontSize: {
      sm: theme.fontSize?.sm ?? 12,
      base: theme.fontSize?.base ?? 14,
      code,
    },
    codeLineHeight: Math.round(code * 1.5),
    mono: MONO ?? "monospace",
  };
}
