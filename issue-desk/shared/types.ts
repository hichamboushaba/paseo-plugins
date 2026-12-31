import { z } from "zod";

export const ISSUE_STATE_TYPES = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
  "duplicate",
] as const;
export type IssueStateType = (typeof ISSUE_STATE_TYPES)[number];

export const STATE_TYPE_ORDER: Record<IssueStateType, number> = {
  triage: 0,
  backlog: 1,
  unstarted: 2,
  started: 3,
  completed: 4,
  canceled: 5,
  duplicate: 6,
};

export const CLOSED_STATE_TYPES = ["completed", "canceled", "duplicate"];

export function isClosedState(type: string): boolean {
  return CLOSED_STATE_TYPES.includes(type);
}

type OrderedState = { type: IssueStateType; position: number; name: string };

/** Workflow order: by state type, then position, then name. */
export function compareStates(a: OrderedState, b: OrderedState): number {
  return (
    STATE_TYPE_ORDER[a.type] - STATE_TYPE_ORDER[b.type] || a.position - b.position || a.name.localeCompare(b.name)
  );
}

const KNOWN_STATE_TYPES: ReadonlySet<string> = new Set(ISSUE_STATE_TYPES);

export function normalizeStateType(raw: string): IssueStateType {
  return KNOWN_STATE_TYPES.has(raw) ? (raw as IssueStateType) : "unstarted";
}

export const ASSIGNEE_SCOPES = ["mine", "all", "unassigned"] as const;
export type AssigneeScope = (typeof ASSIGNEE_SCOPES)[number];

export const SORT_FIELDS = ["updated", "created", "priority", "due"] as const;
export type SortField = (typeof SORT_FIELDS)[number];

export const VIEW_MODES = ["list", "board"] as const;
export type ViewMode = (typeof VIEW_MODES)[number];

export const LAUNCH_ACTIONS = ["implement", "review"] as const;
export type LaunchAction = (typeof LAUNCH_ACTIONS)[number];

export const IssueStateSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(ISSUE_STATE_TYPES),
  color: z.string(),
  position: z.number(),
});
export type IssueState = z.infer<typeof IssueStateSchema>;

export const IssueTeamSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  isMember: z.boolean().optional(),
});
export type IssueTeam = z.infer<typeof IssueTeamSchema>;

export const IssuePersonSchema = z.object({
  id: z.string(),
  name: z.string(),
  displayName: z.string(),
});
export type IssuePerson = z.infer<typeof IssuePersonSchema>;

export const IssueLabelSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
});
export type IssueLabel = z.infer<typeof IssueLabelSchema>;

export const IssueProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
});
export type IssueProject = z.infer<typeof IssueProjectSchema>;

export const IssueCycleSchema = z.object({
  id: z.string(),
  number: z.number(),
  name: z.string().nullable(),
});
export type IssueCycle = z.infer<typeof IssueCycleSchema>;

export const LinkedPrSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  number: z.number().nullable(),
  repo: z.string().nullable(),
  status: z.string().nullable(),
});
export type LinkedPr = z.infer<typeof LinkedPrSchema>;

export const IssueSummarySchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  url: z.string(),
  branchName: z.string(),
  priority: z.number(),
  priorityLabel: z.string(),
  dueDate: z.string().nullable(),
  updatedAt: z.string(),
  createdAt: z.string(),
  state: IssueStateSchema,
  team: IssueTeamSchema,
  assignee: IssuePersonSchema.nullable(),
  project: IssueProjectSchema.nullable(),
  cycle: IssueCycleSchema.nullable(),
  labels: z.array(IssueLabelSchema),
  linkedPrs: z.array(LinkedPrSchema),
});
export type IssueSummary = z.infer<typeof IssueSummarySchema>;

export const IssueRefSchema = z.object({
  id: z.string(),
  identifier: z.string(),
  title: z.string(),
  stateName: z.string(),
  stateType: z.enum(ISSUE_STATE_TYPES),
  stateColor: z.string(),
  assigneeName: z.string().nullable().optional(),
});
export type IssueRef = z.infer<typeof IssueRefSchema>;

export const IssueRelationSchema = z.object({
  id: z.string(),
  type: z.string(),
  direction: z.enum(["outgoing", "incoming"]),
  issue: IssueRefSchema,
});
export type IssueRelation = z.infer<typeof IssueRelationSchema>;

export const IssueCommentSchema = z.object({
  id: z.string(),
  body: z.string(),
  createdAt: z.string(),
  authorName: z.string(),
});
export type IssueComment = z.infer<typeof IssueCommentSchema>;

export const IssueDetailSchema = IssueSummarySchema.extend({
  description: z.string().nullable(),
  parent: IssueRefSchema.nullable(),
  children: z.array(IssueRefSchema),
  relations: z.array(IssueRelationSchema),
  comments: z.array(IssueCommentSchema),
});
export type IssueDetail = z.infer<typeof IssueDetailSchema>;

export const CatalogCycleSchema = z.object({
  id: z.string(),
  teamId: z.string(),
  number: z.number(),
  name: z.string().nullable(),
});
export type CatalogCycle = z.infer<typeof CatalogCycleSchema>;

export const CatalogLabelSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string(),
  teamId: z.string().nullable(),
  groupName: z.string().nullable().optional(),
});
export type CatalogLabel = z.infer<typeof CatalogLabelSchema>;

export const FilterCatalogSchema = z.object({
  viewer: IssuePersonSchema.nullable(),
  teams: z.array(IssueTeamSchema),
  cycles: z.array(CatalogCycleSchema),
  labels: z.array(CatalogLabelSchema),
});
export type FilterCatalog = z.infer<typeof FilterCatalogSchema>;

export const TeamFacetsSchema = z.object({
  cycles: z.array(CatalogCycleSchema),
  labels: z.array(CatalogLabelSchema),
  states: z.array(IssueStateSchema),
  members: z.array(IssuePersonSchema),
});
export type TeamFacets = z.infer<typeof TeamFacetsSchema>;

/** A Paseo project on this host, as the plugin lists it. */
export interface HostProject {
  id: string;
  name: string;
  rootPath: string;
}

export const ProjectGitInfoSchema = z.object({
  isGitRepo: z.boolean(),
  defaultBranch: z.string().nullable(),
  branches: z.array(z.string()),
  originRepo: z.string().nullable(),
  issueBranchLocal: z.boolean(),
  issueBranchOrigin: z.boolean(),
  matchedPr: LinkedPrSchema.nullable(),
});
export type ProjectGitInfo = z.infer<typeof ProjectGitInfoSchema>;
