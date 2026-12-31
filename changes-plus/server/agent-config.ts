import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentPermissionRequest } from "@getpaseo/plugin";
import type { ThreadMode } from "../shared/contracts.js";

export interface AgentMode {
  id: string;
  isUnattended?: boolean;
}

const DENY_MODE_CHANGE = "Mode changes are controlled by the Changes+ Ask/Edit switch.";
const DENY_ASK_MODE =
  "Thread is in Ask (read-only) mode. File reads, repo search, and simple read-only commands (git diff/show/log/status, rg, find, ls, cat, head, tail) without pipes or redirects are allowed; switch to Edit mode for edits or other commands.";

const READ_ONLY_GIT_SUBCOMMANDS = new Set([
  "status",
  "diff",
  "show",
  "log",
  "blame",
  "ls-files",
  "grep",
  "rev-parse",
  "merge-base",
  "cat-file",
  "ls-tree",
  "rev-list",
  "shortlog",
  "describe",
  "diff-tree",
  "diff-index",
  "diff-files",
]);

const SAFE_GIT_GLOBAL_FLAGS = new Set([
  "--no-pager",
  "-P",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--icase-pathspecs",
]);

const SAFE_GIT_BRANCH_FLAGS = new Set([
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-v",
  "-vv",
  "--verbose",
  "--list",
  "--show-current",
]);

const UNSAFE_GIT_FLAGS = new Set([
  "-o",
  "--output",
  "--ext-diff",
  "--textconv",
  "--exec",
  "--upload-pack",
  "--no-index",
  "--config",
]);

const UNSAFE_FIND_FLAGS = new Set([
  "-exec",
  "-execdir",
  "-ok",
  "-okdir",
  "-delete",
  "-fprint",
  "-fprint0",
  "-fprintf",
  "-fls",
]);

const RG_VALUE_FLAGS = new Set([
  "-g",
  "--glob",
  "--iglob",
  "-t",
  "--type",
  "-T",
  "--type-not",
  "-A",
  "--after-context",
  "-B",
  "--before-context",
  "-C",
  "--context",
  "-m",
  "--max-count",
  "-M",
  "--max-columns",
  "--max-depth",
  "--color",
  "--sort",
  "--sortr",
]);

const FD_VALUE_FLAGS = new Set([
  "-e",
  "--extension",
  "-t",
  "--type",
  "-d",
  "--max-depth",
  "-E",
  "--exclude",
  "-c",
  "--color",
]);

function tokenizeSimpleCommand(command: string): string[] | null {
  const tokens: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (ch === "\n" || ch === "\r" || ch === "\0") {
      return null;
    }

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === "`" || ch === "$") {
        return null;
      }
      if (ch === "\\") {
        if (i + 1 >= command.length) return null;
        const next = command[i + 1];
        if (next === "\n" || next === "\r" || next === "\0") return null;
        current += next;
        i++;
      } else if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === " " || ch === "\t") {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    if (";|&><`$(){}\\".includes(ch)) {
      return null;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (!inToken && ch === "~") {
      return null;
    }

    inToken = true;
    current += ch;
  }

  if (quote !== null) {
    return null;
  }
  if (inToken) {
    tokens.push(current);
  }
  return tokens.length > 0 ? tokens : null;
}

function isPathInsideRoot(target: string, root: string): boolean {
  const rel = relative(resolve(root), target);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

function isSafePathArg(arg: string, cmdCwd: string, root: string): boolean {
  if (!arg || arg.startsWith("~") || arg.includes("\0")) {
    return false;
  }
  return isPathInsideRoot(resolve(cmdCwd, arg), root);
}

function splitFlag(arg: string): { name: string; value: string | null } {
  const eq = arg.indexOf("=");
  return eq === -1 ? { name: arg, value: null } : { name: arg.slice(0, eq), value: arg.slice(eq + 1) };
}

function walkCommandArgs(
  tokens: string[],
  startIndex: number,
  handlers: {
    onFlag(flag: { name: string; value: string | null; raw: string }, nextValue: () => string | undefined): boolean;
    onPositional(arg: string): boolean;
  },
): boolean {
  let afterDoubleDash = false;
  for (let i = startIndex; i < tokens.length; i++) {
    const arg = tokens[i];
    if (!afterDoubleDash && arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && arg.startsWith("-")) {
      const { name, value } = splitFlag(arg);
      if (!handlers.onFlag({ name, value, raw: arg }, () => tokens[++i])) {
        return false;
      }
      continue;
    }
    if (!handlers.onPositional(arg)) {
      return false;
    }
  }
  return true;
}

function isReadOnlyGitCommand(tokens: string[], cmdCwd: string, root: string): boolean {
  let effectiveCwd = cmdCwd;
  let i = 1;

  while (i < tokens.length && tokens[i].startsWith("-")) {
    const flag = tokens[i];
    if (SAFE_GIT_GLOBAL_FLAGS.has(flag)) {
      i++;
      continue;
    }
    if (flag === "-C") {
      const dir = tokens[i + 1];
      if (!dir || !isSafePathArg(dir, effectiveCwd, root)) {
        return false;
      }
      effectiveCwd = resolve(effectiveCwd, dir);
      i += 2;
      continue;
    }
    return false;
  }

  const sub = tokens[i];
  if (!sub) {
    return false;
  }
  i++;

  if (sub === "branch") {
    for (; i < tokens.length; i++) {
      if (!SAFE_GIT_BRANCH_FLAGS.has(tokens[i])) {
        return false;
      }
    }
    return true;
  }

  if (!READ_ONLY_GIT_SUBCOMMANDS.has(sub)) {
    return false;
  }

  return walkCommandArgs(tokens, i, {
    onFlag: ({ name }) => !UNSAFE_GIT_FLAGS.has(name),
    onPositional: (arg) =>
      !(arg.startsWith("/") || arg.startsWith("..") || arg.startsWith("~")) ||
      isSafePathArg(arg, effectiveCwd, root),
  });
}

function isReadOnlySearchOrListCommand(tokens: string[], cmdCwd: string, root: string): boolean {
  const cmd = tokens[0];

  if (cmd === "ls" || cmd === "cat" || cmd === "head" || cmd === "tail" || cmd === "wc") {
    return walkCommandArgs(tokens, 1, {
      onFlag: ({ raw }, nextValue) => {
        if (cmd === "tail" && (raw === "-f" || raw === "-F" || raw === "--follow")) return false;
        if ((cmd === "head" || cmd === "tail") && (raw === "-n" || raw === "-c")) nextValue();
        return true;
      },
      onPositional: (arg) => isSafePathArg(arg, cmdCwd, root),
    });
  }

  if (cmd === "find") {
    let inPaths = true;
    for (let i = 1; i < tokens.length; i++) {
      const arg = tokens[i];
      if (UNSAFE_FIND_FLAGS.has(arg)) {
        return false;
      }
      if (inPaths) {
        if (arg.startsWith("-") || arg === "!" || arg === "(") {
          inPaths = false;
        } else if (!isSafePathArg(arg, cmdCwd, root)) {
          return false;
        }
      }
    }
    return true;
  }

  if (cmd === "rg" || cmd === "grep") {
    let needsPattern = true;
    return walkCommandArgs(tokens, 1, {
      onFlag: ({ name, value }, nextValue) => {
        if (name === "--pre" || name === "--pre-glob") return false;
        if (name === "--files") {
          needsPattern = false;
          return true;
        }
        if (name === "-e" || name === "--regexp") {
          needsPattern = false;
          if (value === null) nextValue();
          return true;
        }
        if (name === "-f" || name === "--file" || name === "--ignore-file") {
          if (name === "-f" || name === "--file") needsPattern = false;
          const fileArg = value ?? nextValue();
          return Boolean(fileArg && isSafePathArg(fileArg, cmdCwd, root));
        }
        if (value === null && RG_VALUE_FLAGS.has(name)) nextValue();
        return true;
      },
      onPositional: (arg) => {
        if (needsPattern) {
          needsPattern = false;
          return true;
        }
        return isSafePathArg(arg, cmdCwd, root);
      },
    });
  }

  if (cmd === "fd") {
    let needsPattern = true;
    return walkCommandArgs(tokens, 1, {
      onFlag: ({ name, value }, nextValue) => {
        if (name === "-x" || name === "--exec" || name === "-X" || name === "--exec-batch") return false;
        if (name === "--search-path") {
          const dirArg = value ?? nextValue();
          return Boolean(dirArg && isSafePathArg(dirArg, cmdCwd, root));
        }
        if (value === null && FD_VALUE_FLAGS.has(name)) nextValue();
        return true;
      },
      onPositional: (arg) => {
        if (needsPattern) {
          needsPattern = false;
          return true;
        }
        return isSafePathArg(arg, cmdCwd, root);
      },
    });
  }

  return false;
}

function isReadOnlyShellCommand(
  detail: Extract<NonNullable<AgentPermissionRequest["detail"]>, { type: "shell" }>,
  context: { root: string; cwd: string },
): boolean {
  const cmdCwd = resolve(context.cwd, detail.cwd ?? ".");
  if (!isPathInsideRoot(cmdCwd, context.root)) {
    return false;
  }
  const tokens = tokenizeSimpleCommand(detail.command);
  if (!tokens) {
    return false;
  }
  if (tokens[0] === "git") {
    return isReadOnlyGitCommand(tokens, cmdCwd, context.root);
  }
  return isReadOnlySearchOrListCommand(tokens, cmdCwd, context.root);
}

function isInRootSearchRequest(
  request: AgentPermissionRequest,
  context: { root: string; cwd: string },
): boolean {
  if (request.detail?.type !== "search" || request.detail.toolName === "web_search") {
    return false;
  }
  const input = request.input;
  const rawPath = [input?.path, input?.dir, input?.directory].find(
    (value): value is string => typeof value === "string",
  );
  return isPathInsideRoot(resolve(context.cwd, rawPath ?? ""), context.root);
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

  if (isInRootSearchRequest(request, context)) {
    return { type: "allow" };
  }

  if (request.detail?.type === "shell" && isReadOnlyShellCommand(request.detail, context)) {
    return { type: "allow" };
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
