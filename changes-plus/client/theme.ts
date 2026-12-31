import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import type { TokenKind } from "./models/highlight.js";

export type PluginTheme = PluginHostProps["theme"];

export interface Palette {
  isLight: boolean;
  surface0: string;
  surface1: string;
  surface2: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  statusSuccess: string;
  statusWarning: string;
  statusDanger: string;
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
  infoTint: string;
  infoText: string;
  warnTint: string;
  successTint: string;
  dangerTint: string;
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
  infoTint: "#192836",
  infoText: "#69aee3",
  warnTint: "#2e2517",
  successTint: "#192d21",
  dangerTint: "#311c1c",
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
  infoTint: "#e6f1fa",
  infoText: "#2168a6",
  warnTint: "#fbf2e1",
  successTint: "#e5f4ea",
  dangerTint: "#fceae9",
  syn: { keyword: "#7b3a8c", string: "#2f652c", comment: "#545c59", number: "#8a4708", type: "#6b5000" },
};

const MONO = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
});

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
  const isLight = theme.appearance === "light";
  const tints = isLight ? LIGHT : DARK;
  const colors = theme.colors;
  const code = theme.fontSize?.code ?? 12;
  return {
    isLight,
    surface0: colors.surface0,
    surface1: colors.surface1,
    surface2: colors.surface2,
    border: colors.border,
    foreground: colors.foreground,
    foregroundMuted: colors.foregroundMuted,
    accent: colors.accent,
    accentForeground: colors.accentForeground,
    statusSuccess: colors.statusSuccess,
    statusWarning: colors.statusWarning,
    statusDanger: colors.statusDanger,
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
    infoTint: tints.infoTint,
    infoText: tints.infoText,
    warnTint: tints.warnTint,
    successTint: tints.successTint,
    dangerTint: tints.dangerTint,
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
