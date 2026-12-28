import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const GROUP_COLORS = [
  "gray",
  "red",
  "orange",
  "yellow",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;
export type GroupColor = (typeof GROUP_COLORS)[number];

export const LAYOUT_DENSITIES = ["compact", "default", "roomy"] as const;
export type LayoutDensity = (typeof LAYOUT_DENSITIES)[number];

export const GROUP_BY_MODES = ["project", "status", "host", "recent"] as const;
export type GroupBy = (typeof GROUP_BY_MODES)[number];

export const layoutSchema = z.object({
  groupBy: z.enum(GROUP_BY_MODES).default("project"),
  sort: z.enum(["updated", "created", "title", "manual"]).default("updated"),
  unreadFirst: z.boolean().default(false),
  hideEmptyProjects: z.boolean().default(false),
  density: z.enum(LAYOUT_DENSITIES).default("default"),
  showActivityTime: z.boolean().default(true),
  showDiffStats: z.boolean().default(false),
  showProjectIcons: z.boolean().default(true),
  showSearch: z.boolean().default(true),
  showBranches: z.boolean().default(true),
  showAttentionFilters: z.boolean().default(true),
  foldEmptyWorkspaces: z.boolean().default(true),
  colorProviderIcons: z.boolean().default(true),
  showHeadingCounts: z.boolean().default(true),
  showIndentGuides: z.boolean().default(true),
  showPullRequests: z.boolean().default(true),
  showPrChecks: z.boolean().default(true),
  showPrReview: z.boolean().default(true),
  showPrConflicts: z.boolean().default(true),
  groups: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        projects: z.array(z.string()),
        color: z.enum(GROUP_COLORS).nullable().optional(),
        icon: z.string().nullable().optional(),
      }),
    )
    .default([]),
  projects: z.array(z.string()).default([]),
  pins: z.array(z.string()).default([]),
  collapsed: z.array(z.string()).default([]),
  foldedThreads: z.array(z.string()).default([]),
  hiddenProjects: z.array(z.string()).default([]),
  workspaceOrder: z.array(z.string()).default([]),
  threadOrder: z.array(z.string()).default([]),
  hostOrder: z.array(z.string()).default([]),
});

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "host",
  version: 1,
  schema: layoutSchema,
});

export type Layout = z.output<typeof layoutSchema>;
export type LayoutSort = Layout["sort"];
export type ProjectGroup = Layout["groups"][number];

export const DEFAULT_LAYOUT: Layout = {
  groupBy: "project",
  sort: "updated",
  unreadFirst: false,
  hideEmptyProjects: false,
  density: "default",
  showActivityTime: true,
  showDiffStats: false,
  showProjectIcons: true,
  showSearch: true,
  showBranches: true,
  showAttentionFilters: true,
  foldEmptyWorkspaces: true,
  colorProviderIcons: true,
  showHeadingCounts: true,
  showIndentGuides: true,
  showPullRequests: true,
  showPrChecks: true,
  showPrReview: true,
  showPrConflicts: true,
  groups: [],
  projects: [],
  pins: [],
  collapsed: [],
  foldedThreads: [],
  hiddenProjects: [],
  workspaceOrder: [],
  threadOrder: [],
  hostOrder: [],
};
