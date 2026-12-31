import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentPermissionRequest } from "@getpaseo/plugin";
import type { ThreadMode } from "../shared/contracts.js";

export interface AgentMode {
  id: string;
  isUnattended?: boolean;
}

const DENY_MODE_CHANGE = "Mode changes are controlled by the Diff Threads Ask/Edit switch.";
const DENY_ASK_MODE =
  "Thread is in Ask (read-only) mode. Switch to Edit mode to modify files or run commands.";

function isPathInsideRoot(target: string, root: string): boolean {
  const rel = relative(resolve(root), target);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

function isEditableRepoPath(target: string, root: string): boolean {
  const rel = relative(resolve(root), target);
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    return false;
  }
  return rel.split(sep)[0] !== ".git";
}

export function pickLaunch(entry: {
  provider: string;
  extends?: string;
  modes?: AgentMode[];
  defaultModeId?: string | null;
}): { config: { modeId?: string; options?: Record<string, unknown> }; askEnforced: boolean } {
  const base = entry.extends ?? entry.provider;

  if (base === "claude") {
    return {
      config: {
        modeId: "default",
        options: { settings: { permissions: { ask: ["Edit", "Write", "NotebookEdit", "Bash"] } } },
      },
      askEnforced: true,
    };
  }

  if (base === "codex") {
    return {
      config: {
        modeId: "auto",
        options: { sandbox_mode: "read-only", approval_policy: "on-request" },
      },
      askEnforced: true,
    };
  }

  const modes = entry.modes ?? [];
  if (entry.defaultModeId) {
    const defaultMode = modes.find((mode) => mode.id === entry.defaultModeId);
    if (!defaultMode?.isUnattended) {
      return { config: { modeId: entry.defaultModeId }, askEnforced: false };
    }
  }

  const safeMode = modes.find((mode) => !mode.isUnattended);
  if (safeMode) {
    return { config: { modeId: safeMode.id }, askEnforced: false };
  }

  return { config: {}, askEnforced: false };
}

export function decidePermission(
  request: AgentPermissionRequest,
  context: { mode: ThreadMode; blocked: string | null; root: string; cwd: string },
): { type: "allow" } | { type: "deny"; message: string } | undefined {
  if (request.kind === "question") {
    return undefined;
  }

  if (request.kind === "plan" || request.kind === "mode") {
    return { type: "deny", message: DENY_MODE_CHANGE };
  }

  if (request.mcp?.server === "paseo" && request.mcp.tool === "search_main_chat") {
    return { type: "allow" };
  }

  if (request.detail?.type === "read") {
    const target = resolve(context.cwd, request.detail.filePath);
    return isPathInsideRoot(target, context.root) ? { type: "allow" } : undefined;
  }

  if (context.mode === "ask") {
    return { type: "deny", message: DENY_ASK_MODE };
  }

  if (context.mode === "edit" && context.blocked) {
    return { type: "deny", message: context.blocked.slice(0, 350) };
  }

  if (
    context.mode === "edit" &&
    (request.detail?.type === "edit" || request.detail?.type === "write")
  ) {
    if (request.name === "CodexFileChange") {
      return undefined;
    }
    const target = resolve(context.cwd, request.detail.filePath);
    if (isEditableRepoPath(target, context.root)) {
      return { type: "allow" };
    }
  }

  return undefined;
}
