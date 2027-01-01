import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const read = ["workspace.read"] as const;
const write = ["workspace.write"] as const;

export const scopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("uncommitted") }),
  z.object({ kind: z.literal("base") }),
  z.object({ kind: z.literal("commit"), sha: z.string().regex(/^[0-9a-f]{7,64}$/i) }),
]);
export type DiffScope = z.infer<typeof scopeSchema>;

export const diffLineSchema = z.object({
  type: z.enum(["add", "remove", "context"]),
  oldLine: z.number().int().nullable(),
  newLine: z.number().int().nullable(),
  text: z.string(),
});
export type DiffLine = z.infer<typeof diffLineSchema>;

export const diffHunkSchema = z.object({
  oldStart: z.number().int(),
  oldCount: z.number().int(),
  newStart: z.number().int(),
  newCount: z.number().int(),
  lines: z.array(diffLineSchema),
});
export type DiffHunk = z.infer<typeof diffHunkSchema>;

export const diffFileSchema = z.object({
  path: z.string(),
  oldPath: z.string().nullable(),
  status: z.enum(["added", "modified", "deleted", "renamed", "untracked"]),
  additions: z.number().int(),
  deletions: z.number().int(),
  content: z.enum(["text", "binary", "too_large", "truncated"]),
  hunks: z.array(diffHunkSchema),
});
export type DiffFile = z.infer<typeof diffFileSchema>;

export const commitSchema = z.object({
  sha: z.string(),
  subject: z.string(),
  body: z.string(),
  author: z.string(),
  date: z.string(),
});
export type CommitSummary = z.infer<typeof commitSchema>;

export const diffResultSchema = z.object({
  notice: z.string().nullable(),
  repoRoot: z.string().nullable().optional(),
  branch: z.string().nullable(),
  baseBranch: z.string().nullable(),
  baseLabel: z.string().nullable(),
  files: z.array(diffFileSchema),
  commits: z.array(commitSchema),
});
export type DiffResult = z.infer<typeof diffResultSchema>;

export const sideSchema = z.enum(["old", "new"]);
export type LineSide = z.infer<typeof sideSchema>;

export const anchorSchema = z.object({
  scope: scopeSchema,
  path: z.string(),
  side: sideSchema,
  startLine: z.number().int().positive(),
  endLine: z.number().int().positive(),
  lines: z.array(z.string()).min(1),
  contextBefore: z.array(z.string()),
  contextAfter: z.array(z.string()),
  originalHunk: diffHunkSchema,
});
export type Anchor = z.infer<typeof anchorSchema>;

export const modeSchema = z.enum(["ask", "edit"]);
export type ThreadMode = z.infer<typeof modeSchema>;

export const editSummarySchema = z.object({
  files: z.array(z.object({ path: z.string(), additions: z.number().int(), deletions: z.number().int() })),
  undone: z.boolean(),
  undoBlocked: z.string().nullable(),
});
export type EditSummary = z.infer<typeof editSummarySchema>;

export const threadSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  agentId: z.string(),
  provider: z.string(),
  model: z.string(),
  thinking: z.string().nullable().default(null),
  title: z.string(),
  status: z.enum(["open", "resolved"]),
  mode: modeSchema,
  anchor: anchorSchema,
  mainAgentId: z.string().nullable(),
  createdAt: z.string(),
});
export type Thread = z.infer<typeof threadSchema>;

export const threadViewSchema = threadSchema.extend({
  agentStatus: z.enum(["idle", "running", "needs_approval", "error", "missing"]),
  askEnforced: z.boolean(),
  syncedTurns: z.number().int(),
  turnsBehind: z.number().int(),
  refreshQueued: z.boolean(),
  lastEdit: editSummarySchema.nullable(),
});
export type ThreadView = z.infer<typeof threadViewSchema>;

const workspace = { workspaceId: z.string() };
const thread = { threadId: z.string() };

export const getDiffRpc = defineRpc({
  name: "diff.get",
  permissions: read,
  input: z.object({ ...workspace, scope: scopeSchema }),
  output: diffResultSchema,
});

export const expandContextRpc = defineRpc({
  name: "diff.expand",
  permissions: read,
  input: z.object({
    ...workspace,
    scope: scopeSchema,
    path: z.string(),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
  }),
  output: z.object({ lines: z.array(z.string()), endOfFile: z.boolean() }),
});

export const listThreadsRpc = defineRpc({
  name: "threads.list",
  permissions: read,
  input: z.object(workspace),
  output: z.object({ threads: z.array(threadViewSchema), editBlocked: z.string().nullable() }),
});

export const createThreadRpc = defineRpc({
  name: "threads.create",
  permissions: write,
  input: z.object({
    ...workspace,
    anchor: anchorSchema,
    prompt: z.string().trim().min(1),
    mainAgentId: z.string().nullable(),
    mode: modeSchema.optional(),
  }),
  output: z.object({ threadId: z.string() }),
});

export const replyThreadRpc = defineRpc({
  name: "threads.reply",
  permissions: write,
  input: z.object({ ...thread, text: z.string().trim().min(1) }),
  output: z.object({}),
});

export const updateThreadRpc = defineRpc({
  name: "threads.update",
  permissions: write,
  input: z.object({
    ...thread,
    mode: modeSchema.optional(),
    status: z.enum(["open", "resolved"]).optional(),
    refreshQueued: z.boolean().optional(),
  }),
  output: z.object({}),
});

export const deleteThreadRpc = defineRpc({
  name: "threads.delete",
  permissions: write,
  input: z.object(thread),
  output: z.object({}),
});

export const undoEditRpc = defineRpc({
  name: "threads.undo",
  permissions: write,
  input: z.object(thread),
  output: z.object({ restored: z.array(z.string()) }),
});

export const watchSubscription = defineSubscription({
  name: "diff.watch",
  permissions: read,
  input: z.object(workspace),
  event: z.object({ changed: z.enum(["diff", "threads"]) }),
});
