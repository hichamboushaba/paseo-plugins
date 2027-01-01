import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import {
  ASSIGNEE_SCOPES,
  ConnectionStatusSchema,
  ContainerFacetsSchema,
  FilterCatalogSchema,
  IssueCommentSchema,
  IssueDetailSchema,
  IssuePersonSchema,
  IssueStateSchema,
  IssueSummarySchema,
  LinkedPrSchema,
  PROVIDER_IDS,
  ProjectGitInfoSchema,
  SORT_FIELDS,
} from "./types.js";

export const connectionStatusRpc = defineRpc({
  name: "connection.status",
  permissions: ["workspace.read"],
  input: z.object({}),
  output: z.object({
    linear: ConnectionStatusSchema,
    github: ConnectionStatusSchema,
  }),
});

export const saveApiKeyRpc = defineRpc({
  name: "connection.save-key",
  permissions: ["daemon.manage"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS).default("linear"),
    apiKey: z.string().min(1, "API key is required"),
  }),
  output: z.object({
    ok: z.boolean(),
    viewerName: z.string().nullable(),
    keyHint: z.string(),
  }),
});

export const clearApiKeyRpc = defineRpc({
  name: "connection.clear-key",
  permissions: ["daemon.manage"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS).default("linear"),
  }),
  output: z.object({ ok: z.boolean() }),
});

export const enableGhCliRpc = defineRpc({
  name: "connection.enable-gh-cli",
  permissions: ["daemon.manage"],
  input: z.object({}),
  output: z.object({
    ok: z.boolean(),
    viewerName: z.string().nullable(),
    keyHint: z.string(),
  }),
});

export const listCatalogRpc = defineRpc({
  name: "issues.catalog",
  permissions: ["workspace.read"],
  input: z.object({ provider: z.enum(PROVIDER_IDS) }),
  output: FilterCatalogSchema,
});

export const containerFacetsRpc = defineRpc({
  name: "issues.container.facets",
  permissions: ["workspace.read"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS),
    containerId: z.string().min(1),
  }),
  output: ContainerFacetsSchema,
});

export const searchMembersRpc = defineRpc({
  name: "issues.container.members",
  permissions: ["workspace.read"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS),
    containerId: z.string().min(1),
    query: z.string().default(""),
  }),
  output: z.object({
    members: z.array(IssuePersonSchema),
  }),
});

export const listIssuesRpc = defineRpc({
  name: "issues.list",
  permissions: ["workspace.read"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS),
    assigneeScope: z.enum(ASSIGNEE_SCOPES).default("mine"),
    search: z.string().default(""),
    containerId: z.string().nullable().default(null),
    periodFilter: z.string().default("any"),
    labelName: z.string().nullable().default(null),
    includeClosed: z.boolean().default(false),
    sortField: z.enum(SORT_FIELDS).default("updated"),
    after: z.string().nullable().default(null),
  }),
  output: z.object({
    issues: z.array(IssueSummarySchema),
    hasNextPage: z.boolean(),
    endCursor: z.string().nullable(),
    warning: z.string().nullable().optional(),
  }),
});

export const getIssueDetailRpc = defineRpc({
  name: "issues.detail",
  permissions: ["workspace.read"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS),
    id: z.string().min(1),
  }),
  output: IssueDetailSchema,
});

export const addCommentRpc = defineRpc({
  name: "issues.comment",
  permissions: ["workspace.write"],
  input: z.object({
    provider: z.enum(PROVIDER_IDS),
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
  name: "issues.update",
  permissions: ["workspace.write"],
  input: z
    .object({
      provider: z.enum(PROVIDER_IDS),
      issueId: z.string().min(1),
      stateId: z.string().min(1).optional(),
      addAssigneeIds: z.array(z.string().min(1)).optional(),
      removeAssigneeIds: z.array(z.string().min(1)).optional(),
    })
    .refine(
      (value) =>
        value.stateId !== undefined ||
        (value.addAssigneeIds !== undefined && value.addAssigneeIds.length > 0) ||
        (value.removeAssigneeIds !== undefined && value.removeAssigneeIds.length > 0),
      { message: "Provide stateId, addAssigneeIds, or removeAssigneeIds" },
    ),
  output: z.object({
    id: z.string(),
    state: IssueStateSchema,
    assignees: z.array(IssuePersonSchema),
    warning: z.string().nullable().optional(),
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

export const matchProjectsToReposRpc = defineRpc({
  name: "git.match-repo-projects",
  permissions: ["workspace.read"],
  input: z.object({
    prRepos: z.array(z.string()).default([]),
    issueRepo: z.string().nullable().default(null),
  }),
  output: z.object({
    prMatchedProjectIds: z.array(z.string()),
    issueRepoMatchedProjectIds: z.array(z.string()),
  }),
});
