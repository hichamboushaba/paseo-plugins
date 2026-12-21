// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import type { PluginTheme } from "@getpaseo/plugin";
import type { GroupColor } from "../shared/layout.js";

/**
 * Display colors for named group colors, matching the Tailwind-named palette Paseo uses for labels.
 * Gray follows the theme so it stays legible in light and dark mode.
 */
export const GROUP_COLOR_VALUES: Record<Exclude<GroupColor, "gray">, string> = {
  red: "#ef4444",
  orange: "#f97316",
  yellow: "#eab308",
  green: "#22c55e",
  teal: "#14b8a6",
  blue: "#3b82f6",
  purple: "#a855f7",
  pink: "#ec4899",
};

export function groupColorValue(
  color: GroupColor | null | undefined,
  theme: PluginTheme,
): string {
  if (!color || color === "gray") return theme.colors.foregroundMuted;
  return GROUP_COLOR_VALUES[color];
}

/** Curated Lucide icons offered for groups (PascalCase export names). */
export const LUCIDE_GROUP_ICONS = [
  "Folder",
  "FolderGit2",
  "FolderOpen",
  "FolderCode",
  "FolderKanban",
  "FolderArchive",
  "FolderHeart",
  "FileText",
  "FileCode",
  "BookOpen",
  "BookMarked",
  "Briefcase",
  "Building2",
  "Code",
  "Terminal",
  "Rocket",
  "Star",
  "Pin",
  "Heart",
  "Flame",
  "Zap",
  "Bug",
  "Wrench",
  "FlaskConical",
  "Globe",
  "Server",
  "Database",
  "Cloud",
  "Smartphone",
  "Layers",
  "Package",
  "Sparkles",
] as const;

const LUCIDE_GROUP_ICON_SET: ReadonlySet<string> = new Set(LUCIDE_GROUP_ICONS);

export function isLucideGroupIcon(value: string): boolean {
  return LUCIDE_GROUP_ICON_SET.has(value);
}
