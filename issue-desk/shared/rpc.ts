import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import {
  ASSIGNEE_SCOPES,
  FilterCatalogSchema,
  IssueCommentSchema,
  IssueDetailSchema,
  IssuePersonSchema,
  IssueStateSchema,
  IssueSummarySchema,
  LinkedPrSchema,
  ProjectGitInfoSchema,
  SORT_FIELDS,
  TeamFacetsSchema,
} from "./types.js";

export const connectionStatusRpc = defineRpc({
  name: "connection.status",
  permissions: ["workspace.read"],
  input: z.object({}),
  output: z.object({
    connected: z.boolean(),
    source: z.enum(["saved", "environment", "none"]),
    keyHint: z.string().nullable(),
    viewerName: z.string().nullable(),
  }),
});

export const saveApiKeyRpc = defineRpc({
  name: "connection.save-key",
  permissions: ["daemon.manage"],
  input: z.object({ apiKey: z.string().min(1, "API key is required") }),
  output: z.object({
    ok: z.boolean(),
    viewerName: z.string().nullable(),
    keyHint: z.string(),
  }),
});

export const clearApiKeyRpc = defineRpc({
  name: "connection.clear-key",
  permissions: ["daemon.manage"],
  input: z.object({}),
  output: z.object({ ok: z.boolean() }),
});

export const listCatalogRpc = defineRpc({
  name: "linear.catalog",
  permissions: ["workspace.read"],
  input: z.object({}),
  output: FilterCatalogSchema,
});

export const teamFacetsRpc = defineRpc({
  name: "linear.team.facets",
  permissions: ["workspace.read"],
  input: z.object({ teamId: z.string().min(1) }),
  output: TeamFacetsSchema,
});

export const listIssuesRpc = defineRpc({
  name: "linear.issues.list",
  permissions: ["workspace.read"],
  input: z.object({
    assigneeScope: z.enum(ASSIGNEE_SCOPES).default("mine"),
    search: z.string().default(""),
    teamId: z.string().nullable().default(null),
    cycleFilter: z.string().default("any"),
    labelName: z.string().nullable().default(null),
    includeClosed: z.boolean().default(false),
    sortField: z.enum(SORT_FIELDS).default("updated"),
    after: z.string().nullable().default(null),
  }),
  output: z.object({
    issues: z.array(IssueSummarySchema),
    hasNextPage: z.boolean(),
    endCursor: z.string().nullable(),
  }),
});

export const getIssueDetailRpc = defineRpc({
  name: "linear.issues.detail",
  permissions: ["workspace.read"],
  input: z.object({ id: z.string().min(1) }),
  output: IssueDetailSchema,
});

export const addCommentRpc = defineRpc({
  name: "linear.issues.comment",
  permissions: ["workspace.write"],
  input: z.object({
    issueId: z.string().min(1),
    body: z.string().min(1, "Comment cannot be empty"),
  }),
  output: IssueCommentSchema,
});

export const markInProgressRpc = defineRpc({
  name: "linear.issues.mark-in-progress",
  permissions: ["workspace.write"],
  input: z.object({ issueId: z.string().min(1) }),
  output: z.object({
    changed: z.boolean(),
    stateName: z.string().nullable(),
    warning: z.string().nullable(),
  }),
});

export const updateIssueRpc = defineRpc({
  name: "linear.issues.update",
  permissions: ["workspace.write"],
  input: z
    .object({
      issueId: z.string().min(1),
      stateId: z.string().min(1).optional(),
      assigneeId: z.string().min(1).nullable().optional(),
    })
    .refine((value) => value.stateId !== undefined || value.assigneeId !== undefined, {
      message: "Provide stateId or assigneeId",
    }),
  output: z.object({
    id: z.string(),
    state: IssueStateSchema,
    assignee: IssuePersonSchema.nullable(),
  }),
});

export const inspectProjectGitRpc = defineRpc({
  name: "git.inspect-project",
  permissions: ["workspace.read"],
  // The daemon looks up the project's folder itself, so a client can never point git at an arbitrary path.
  input: z.object({
    projectId: z.string().min(1),
    branchName: z.string().default(""),
    linkedPrs: z.array(LinkedPrSchema).default([]),
  }),
  output: ProjectGitInfoSchema,
});

export const matchProjectsToPrsRpc = defineRpc({
  name: "git.match-pr-projects",
  permissions: ["workspace.read"],
  input: z.object({ prRepos: z.array(z.string()) }),
  output: z.object({
    matchedProjectIds: z.array(z.string()),
  }),
});
