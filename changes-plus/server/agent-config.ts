import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentPermissionRequest } from "@getpaseo/plugin";
import type { ThreadMode } from "../shared/contracts.js";

export interface AgentMode {
  id: string;
  label?: string;
  isUnattended?: boolean;
}

const DENY_MODE_CHANGE = "Mode changes are controlled by the Changes+ Ask/Edit switch.";
const DENY_ASK_MODE =
  "Thread is in Ask (read-only) mode. File reads, repo search, and simple read-only commands (git diff/show/log/status, rg, find, ls, cat, head, tail) without pipes or redirects are allowed; switch to Edit mode for edits or other commands.";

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

interface FlagAllowlist {
  shortBool: string;
  shortOptionalValue?: string;
  shortValue?: string;
  shortPath?: string;
  allowNumericDash?: boolean;
  longBool: ReadonlySet<string>;
  longOptionalValue?: ReadonlySet<string>;
  longValue?: ReadonlySet<string>;
  longPath?: ReadonlySet<string>;
}

const GIT_DIFF_TREE_FLAGS: FlagAllowlist = {
  shortBool: "rtmcpsz",
  shortOptionalValue: "UMC",
  longBool: new Set([
    "--root",
    "--no-commit-id",
    "--name-only",
    "--name-status",
    "--numstat",
    "--shortstat",
    "--summary",
    "--raw",
    "--patch",
    "--no-patch",
    "--cached",
    "--quiet",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--full-index",
    "--no-renames",
  ]),
  longOptionalValue: new Set([
    "--stat",
    "--unified",
    "--find-renames",
    "--find-copies",
    "--color",
    "--abbrev",
    "--format",
    "--pretty",
  ]),
  longValue: new Set(["--diff-filter"]),
};

const GIT_SUBCOMMAND_FLAGS: Record<string, FlagAllowlist> = {
  status: {
    shortBool: "sbvzu",
    longBool: new Set([
      "--short",
      "--branch",
      "--show-stash",
      "--long",
      "--verbose",
      "--no-renames",
      "--renames",
      "--ahead-behind",
      "--no-ahead-behind",
      "--no-column",
      "--null",
    ]),
    longOptionalValue: new Set(["--porcelain", "--untracked-files", "--ignored", "--column"]),
  },
  diff: {
    shortBool: "psbwWRz",
    shortOptionalValue: "UMC",
    shortValue: "SG",
    longBool: new Set([
      "--numstat",
      "--shortstat",
      "--summary",
      "--compact-summary",
      "--name-only",
      "--name-status",
      "--patch",
      "--no-patch",
      "--raw",
      "--cached",
      "--staged",
      "--ignore-space-change",
      "--ignore-all-space",
      "--ignore-space-at-eol",
      "--ignore-cr-at-eol",
      "--ignore-blank-lines",
      "--function-context",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--no-prefix",
      "--full-index",
      "--check",
      "--pickaxe-regex",
      "--all-match",
      "--minimal",
      "--patience",
      "--histogram",
      "--exit-code",
      "--quiet",
      "--merge-base",
    ]),
    longOptionalValue: new Set([
      "--stat",
      "--dirstat",
      "--unified",
      "--find-renames",
      "--find-copies",
      "--word-diff",
      "--color",
      "--color-words",
      "--abbrev",
      "--relative",
    ]),
    longValue: new Set(["--diff-filter", "--diff-algorithm", "--word-diff-regex", "--inter-hunk-context"]),
  },
  show: {
    shortBool: "psqbwWmcRz",
    shortOptionalValue: "UMC",
    longBool: new Set([
      "--oneline",
      "--numstat",
      "--shortstat",
      "--summary",
      "--compact-summary",
      "--name-only",
      "--name-status",
      "--patch",
      "--no-patch",
      "--raw",
      "--quiet",
      "--abbrev-commit",
      "--no-abbrev-commit",
      "--ignore-space-change",
      "--ignore-all-space",
      "--ignore-blank-lines",
      "--function-context",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--no-prefix",
      "--full-index",
      "--first-parent",
      "--no-notes",
      "--show-signature",
    ]),
    longOptionalValue: new Set([
      "--stat",
      "--unified",
      "--find-renames",
      "--find-copies",
      "--word-diff",
      "--color",
      "--color-words",
      "--abbrev",
      "--format",
      "--pretty",
      "--notes",
    ]),
    longValue: new Set(["--date", "--diff-filter", "--diff-algorithm"]),
  },
  log: {
    allowNumericDash: true,
    shortBool: "pusmcrzbwW",
    shortOptionalValue: "UMC",
    shortValue: "nSG",
    longBool: new Set([
      "--oneline",
      "--numstat",
      "--shortstat",
      "--summary",
      "--compact-summary",
      "--name-only",
      "--name-status",
      "--patch",
      "--no-patch",
      "--raw",
      "--graph",
      "--no-decorate",
      "--all",
      "--first-parent",
      "--merges",
      "--no-merges",
      "--reverse",
      "--topo-order",
      "--date-order",
      "--author-date-order",
      "--follow",
      "--full-history",
      "--simplify-by-decoration",
      "--abbrev-commit",
      "--no-abbrev-commit",
      "--full-diff",
      "--no-renames",
      "--ignore-space-change",
      "--ignore-all-space",
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--all-match",
      "--regexp-ignore-case",
      "--fixed-strings",
      "--extended-regexp",
      "--basic-regexp",
      "--cherry",
      "--cherry-mark",
      "--cherry-pick",
      "--left-right",
      "--left-only",
      "--right-only",
      "--boundary",
      "--parents",
      "--children",
      "--source",
      "--no-notes",
      "--show-signature",
      "--ancestry-path",
    ]),
    longOptionalValue: new Set([
      "--stat",
      "--decorate",
      "--branches",
      "--tags",
      "--remotes",
      "--unified",
      "--find-renames",
      "--find-copies",
      "--word-diff",
      "--color",
      "--abbrev",
      "--format",
      "--pretty",
      "--relative",
      "--notes",
    ]),
    longValue: new Set([
      "--max-count",
      "--skip",
      "--since",
      "--after",
      "--until",
      "--before",
      "--author",
      "--committer",
      "--grep",
      "--date",
      "--diff-filter",
      "--glob",
      "--exclude",
    ]),
  },
  blame: {
    shortBool: "nltsewpf",
    shortOptionalValue: "MC",
    shortValue: "L",
    longBool: new Set([
      "--porcelain",
      "--line-porcelain",
      "--incremental",
      "--show-name",
      "--show-number",
      "--show-email",
      "--show-stats",
      "--reverse",
      "--first-parent",
      "--follow",
      "--root",
      "--color-lines",
      "--color-by-age",
      "--minimal",
      "--no-progress",
    ]),
    longOptionalValue: new Set(["--abbrev"]),
    longValue: new Set(["--date", "--since", "--ignore-rev"]),
  },
  "ls-files": {
    shortBool: "cdmoisukzvtf",
    shortValue: "x",
    longBool: new Set([
      "--cached",
      "--deleted",
      "--modified",
      "--others",
      "--ignored",
      "--stage",
      "--unmerged",
      "--killed",
      "--directory",
      "--no-empty-directory",
      "--eol",
      "--full-name",
      "--deduplicate",
      "--exclude-standard",
      "--error-unmatch",
      "--debug",
    ]),
    longOptionalValue: new Set(["--abbrev"]),
    longValue: new Set(["--exclude", "--format"]),
  },
  grep: {
    shortBool: "inIvEFGPwclLohHqpWza",
    shortValue: "eABCm",
    shortPath: "f",
    longBool: new Set([
      "--ignore-case",
      "--line-number",
      "--column",
      "--invert-match",
      "--extended-regexp",
      "--fixed-strings",
      "--basic-regexp",
      "--perl-regexp",
      "--word-regexp",
      "--count",
      "--files-with-matches",
      "--files-without-match",
      "--only-matching",
      "--name-only",
      "--full-name",
      "--heading",
      "--break",
      "--show-function",
      "--function-context",
      "--quiet",
      "--cached",
      "--untracked",
      "--all-match",
      "--and",
      "--or",
      "--not",
      "--recurse-submodules",
      "--text",
      "--null",
      "--no-color",
    ]),
    longOptionalValue: new Set(["--color"]),
    longValue: new Set([
      "--regexp",
      "--after-context",
      "--before-context",
      "--context",
      "--max-count",
      "--max-depth",
      "--threads",
    ]),
    longPath: new Set(["--file"]),
  },
  "rev-parse": {
    shortBool: "q",
    longBool: new Set([
      "--verify",
      "--quiet",
      "--symbolic",
      "--symbolic-full-name",
      "--show-toplevel",
      "--show-prefix",
      "--show-cdup",
      "--is-inside-work-tree",
      "--is-bare-repository",
      "--git-dir",
      "--git-common-dir",
      "--end-of-options",
      "--revs-only",
      "--no-revs",
      "--all",
    ]),
    longOptionalValue: new Set(["--short", "--abbrev-ref", "--branches", "--tags", "--remotes"]),
    longValue: new Set(["--path-format", "--glob", "--exclude"]),
  },
  "merge-base": {
    shortBool: "a",
    longBool: new Set(["--all", "--is-ancestor", "--fork-point", "--octopus", "--independent"]),
  },
  "cat-file": {
    shortBool: "tspe",
    longBool: new Set(["--allow-unknown-type", "--follow-symlinks"]),
  },
  "ls-tree": {
    shortBool: "drtlz",
    longBool: new Set(["--long", "--name-only", "--name-status", "--object-only", "--full-name", "--full-tree"]),
    longOptionalValue: new Set(["--abbrev"]),
    longValue: new Set(["--format"]),
  },
  "rev-list": {
    allowNumericDash: true,
    shortBool: "",
    shortValue: "n",
    longBool: new Set([
      "--count",
      "--all",
      "--first-parent",
      "--merges",
      "--no-merges",
      "--reverse",
      "--topo-order",
      "--date-order",
      "--author-date-order",
      "--left-right",
      "--left-only",
      "--right-only",
      "--cherry",
      "--cherry-mark",
      "--cherry-pick",
      "--boundary",
      "--parents",
      "--ancestry-path",
      "--oneline",
      "--abbrev-commit",
      "--objects",
      "--no-object-names",
      "--quiet",
    ]),
    longOptionalValue: new Set(["--branches", "--tags", "--remotes", "--abbrev", "--format", "--pretty"]),
    longValue: new Set([
      "--max-count",
      "--skip",
      "--since",
      "--after",
      "--until",
      "--before",
      "--author",
      "--committer",
      "--grep",
      "--glob",
      "--exclude",
    ]),
  },
  shortlog: {
    allowNumericDash: true,
    shortBool: "nsec",
    shortOptionalValue: "w",
    longBool: new Set(["--numbered", "--summary", "--email", "--committer", "--all", "--no-merges", "--merges"]),
    longOptionalValue: new Set(["--format"]),
    longValue: new Set(["--since", "--after", "--until", "--before", "--author", "--group"]),
  },
  describe: {
    shortBool: "",
    longBool: new Set(["--all", "--tags", "--contains", "--exact-match", "--long", "--always", "--first-parent"]),
    longOptionalValue: new Set(["--abbrev", "--candidates", "--dirty", "--broken"]),
    longValue: new Set(["--match", "--exclude"]),
  },
  "diff-tree": GIT_DIFF_TREE_FLAGS,
  "diff-index": GIT_DIFF_TREE_FLAGS,
  "diff-files": GIT_DIFF_TREE_FLAGS,
};

const SIMPLE_CMD_FLAGS: Record<"ls" | "cat" | "head" | "tail" | "wc", FlagAllowlist> = {
  ls: {
    shortBool: "aA1lhrStRFdp",
    longBool: new Set(["--all", "--almost-all", "--human-readable", "--reverse", "--classify", "--directory"]),
  },
  cat: {
    shortBool: "nbEsTvetA",
    longBool: new Set(["--number", "--number-nonblank", "--squeeze-blank", "--show-ends", "--show-tabs", "--show-all"]),
  },
  head: {
    shortBool: "qv",
    shortValue: "nc",
    longBool: new Set(["--quiet", "--silent", "--verbose"]),
    longValue: new Set(["--lines", "--bytes"]),
  },
  tail: {
    shortBool: "qv",
    shortValue: "nc",
    longBool: new Set(["--quiet", "--silent", "--verbose"]),
    longValue: new Set(["--lines", "--bytes"]),
  },
  wc: {
    shortBool: "clmwL",
    longBool: new Set(["--bytes", "--chars", "--lines", "--words", "--max-line-length"]),
  },
};

const RG_FLAGS: FlagAllowlist = {
  shortBool: "inIsSwFcHlLoqvuUzh.",
  shortValue: "egGtTABCMm",
  shortPath: "f",
  longBool: new Set([
    "--ignore-case",
    "--smart-case",
    "--case-sensitive",
    "--line-number",
    "--no-line-number",
    "--column",
    "--vimgrep",
    "--fixed-strings",
    "--word-regexp",
    "--line-regexp",
    "--files",
    "--files-with-matches",
    "--files-without-match",
    "--count",
    "--count-matches",
    "--only-matching",
    "--hidden",
    "--no-ignore",
    "--no-ignore-vcs",
    "--no-heading",
    "--heading",
    "--with-filename",
    "--no-filename",
    "--invert-match",
    "--multiline",
    "--quiet",
    "--stats",
    "--json",
    "--follow",
    "--pcre2",
    "--trim",
  ]),
  longValue: new Set([
    "--regexp",
    "--glob",
    "--iglob",
    "--type",
    "--type-not",
    "--after-context",
    "--before-context",
    "--context",
    "--max-count",
    "--max-columns",
    "--max-depth",
    "--color",
    "--sort",
    "--sortr",
    "--encoding",
  ]),
  longPath: new Set(["--file", "--ignore-file"]),
};

const GREP_FLAGS: FlagAllowlist = {
  shortBool: "inIvEFwxcHlLoqrRshb",
  shortValue: "eABCm",
  shortPath: "f",
  longBool: new Set([
    "--ignore-case",
    "--line-number",
    "--invert-match",
    "--extended-regexp",
    "--fixed-strings",
    "--basic-regexp",
    "--word-regexp",
    "--line-regexp",
    "--count",
    "--with-filename",
    "--no-filename",
    "--files-with-matches",
    "--files-without-match",
    "--only-matching",
    "--quiet",
    "--silent",
    "--recursive",
    "--no-messages",
    "--binary-files",
  ]),
  longValue: new Set([
    "--regexp",
    "--after-context",
    "--before-context",
    "--context",
    "--max-count",
    "--include",
    "--exclude",
    "--exclude-dir",
    "--color",
  ]),
  longPath: new Set(["--file"]),
};

const FD_FLAGS: FlagAllowlist = {
  shortBool: "HIiLsFgupqa01",
  shortValue: "etdEc",
  longBool: new Set([
    "--hidden",
    "--no-ignore",
    "--no-ignore-vcs",
    "--ignore-case",
    "--case-sensitive",
    "--follow",
    "--fixed-strings",
    "--glob",
    "--full-path",
    "--absolute-path",
    "--list-details",
    "--unrestricted",
    "--strip-cwd-prefix",
    "--quiet",
    "--print0",
  ]),
  longValue: new Set(["--extension", "--type", "--max-depth", "--min-depth", "--exclude", "--color", "--max-results"]),
  longPath: new Set(["--search-path"]),
};

const FIND_BOOL_FLAGS = new Set([
  "-not",
  "-and",
  "-or",
  "-a",
  "-o",
  "-empty",
  "-prune",
  "-print",
  "-print0",
  "-ls",
  "-depth",
  "-xdev",
  "-mount",
  "-readable",
  "-writable",
  "-executable",
]);

const FIND_VALUE_FLAGS = new Set([
  "-name",
  "-iname",
  "-path",
  "-ipath",
  "-wholename",
  "-iwholename",
  "-regex",
  "-iregex",
  "-type",
  "-maxdepth",
  "-mindepth",
  "-size",
  "-mtime",
  "-mmin",
  "-ctime",
  "-atime",
  "-newer",
  "-perm",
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
    onPositional(arg: string, afterDoubleDash: boolean): boolean;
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
    if (!handlers.onPositional(arg, afterDoubleDash)) {
      return false;
    }
  }
  return true;
}

function validateAllowedFlag(
  flag: { name: string; value: string | null; raw: string },
  nextValue: () => string | undefined,
  allow: FlagAllowlist,
  cmdCwd: string,
  root: string,
  onFlagSeen?: (name: string) => void,
): boolean {
  const { name, value, raw } = flag;

  if (raw.startsWith("--")) {
    if (allow.longBool.has(name)) {
      if (value !== null) return false;
      onFlagSeen?.(name);
      return true;
    }
    if (allow.longOptionalValue?.has(name)) {
      onFlagSeen?.(name);
      return true;
    }
    if (allow.longValue?.has(name)) {
      const val = value ?? nextValue();
      if (val === undefined) return false;
      onFlagSeen?.(name);
      return true;
    }
    if (allow.longPath?.has(name)) {
      const val = value ?? nextValue();
      if (!val || !isSafePathArg(val, cmdCwd, root)) return false;
      onFlagSeen?.(name);
      return true;
    }
    return false;
  }

  if (allow.allowNumericDash && /^-\d+$/.test(raw)) {
    return true;
  }

  if (raw.length < 2) return false;
  const body = raw.slice(1);
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (allow.shortBool.includes(ch)) {
      onFlagSeen?.(`-${ch}`);
      continue;
    }
    if (allow.shortOptionalValue?.includes(ch)) {
      onFlagSeen?.(`-${ch}`);
      const rest = body.slice(i + 1);
      if (rest.length > 0 && /^\d+%?$/.test(rest)) return true;
      continue;
    }
    if (allow.shortValue?.includes(ch)) {
      const attached = body.slice(i + 1);
      const val = attached.length > 0 ? attached : nextValue();
      if (val === undefined) return false;
      onFlagSeen?.(`-${ch}`);
      return true;
    }
    if (allow.shortPath?.includes(ch)) {
      const attached = body.slice(i + 1);
      const val = attached.length > 0 ? attached : nextValue();
      if (!val || !isSafePathArg(val, cmdCwd, root)) return false;
      onFlagSeen?.(`-${ch}`);
      return true;
    }
    return false;
  }
  return true;
}

function isSafeGitPositional(arg: string, afterDoubleDash: boolean, effectiveCwd: string, root: string): boolean {
  if (afterDoubleDash) {
    return isSafePathArg(arg, effectiveCwd, root);
  }
  const looksLikePathEscape =
    arg.startsWith("/") || arg.startsWith("~") || /(?:^|[/\\])\.\.(?:[/\\]|$)/.test(arg);
  return !looksLikePathEscape || isSafePathArg(arg, effectiveCwd, root);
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

  const allow = GIT_SUBCOMMAND_FLAGS[sub];
  if (!allow) {
    return false;
  }

  return walkCommandArgs(tokens, i, {
    onFlag: (flag, nextValue) => validateAllowedFlag(flag, nextValue, allow, effectiveCwd, root),
    onPositional: (arg, afterDoubleDash) => isSafeGitPositional(arg, afterDoubleDash, effectiveCwd, root),
  });
}

function isReadOnlySearchOrListCommand(tokens: string[], cmdCwd: string, root: string): boolean {
  const cmd = tokens[0];

  if (cmd === "ls" || cmd === "cat" || cmd === "head" || cmd === "tail" || cmd === "wc") {
    const allow = SIMPLE_CMD_FLAGS[cmd];
    return walkCommandArgs(tokens, 1, {
      onFlag: (flag, nextValue) => validateAllowedFlag(flag, nextValue, allow, cmdCwd, root),
      onPositional: (arg) => isSafePathArg(arg, cmdCwd, root),
    });
  }

  if (cmd === "find") {
    let inPaths = true;
    for (let i = 1; i < tokens.length; i++) {
      const arg = tokens[i];
      if (inPaths) {
        if (arg.startsWith("-") || arg === "!" || arg === "(" || arg === ")") {
          inPaths = false;
        } else {
          if (!isSafePathArg(arg, cmdCwd, root)) return false;
          continue;
        }
      }
      if (arg === "!" || arg === "(" || arg === ")" || FIND_BOOL_FLAGS.has(arg)) {
        continue;
      }
      if (FIND_VALUE_FLAGS.has(arg)) {
        const val = tokens[++i];
        if (val === undefined) return false;
        if (arg === "-newer" && !isSafePathArg(val, cmdCwd, root)) return false;
        continue;
      }
      return false;
    }
    return true;
  }

  if (cmd === "rg" || cmd === "grep") {
    const allow = cmd === "rg" ? RG_FLAGS : GREP_FLAGS;
    let needsPattern = true;
    return walkCommandArgs(tokens, 1, {
      onFlag: (flag, nextValue) =>
        validateAllowedFlag(flag, nextValue, allow, cmdCwd, root, (seen) => {
          if (seen === "--files" || seen === "-e" || seen === "--regexp" || seen === "-f" || seen === "--file") {
            needsPattern = false;
          }
        }),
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
      onFlag: (flag, nextValue) => validateAllowedFlag(flag, nextValue, FD_FLAGS, cmdCwd, root),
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

const CLAUDE_ASK_OPTIONS = {
  settings: { permissions: { ask: ["Edit", "Write", "NotebookEdit", "Bash"] } },
};
const CODEX_ASK_OPTIONS = {
  sandbox_mode: "read-only",
  approval_policy: "on-request",
};

function isAutoMode(mode: AgentMode): boolean {
  if (mode.isUnattended) return false;
  const id = mode.id.toLowerCase();
  if (id === "auto" || id === "auto-review" || id === "auto_review") return true;
  return mode.label !== undefined && /^auto([\s_-]?(mode|review))?$/i.test(mode.label.trim());
}

function isAcceptEditsMode(mode: AgentMode): boolean {
  if (mode.isUnattended) return false;
  const id = mode.id.toLowerCase();
  if (id === "acceptedits" || id === "accept-edits" || id === "accept_edits") return true;
  return mode.label !== undefined && /accept.*edit/i.test(mode.label);
}

function pickEditMode(
  base: string,
  modes: readonly AgentMode[],
  defaultModeId?: string | null,
): { modeId?: string; fallbackModeId?: string } {
  const safeModes = modes.filter((mode) => !mode.isUnattended);

  if (base === "claude") {
    if (modes.length === 0) {
      return { modeId: "auto", fallbackModeId: "acceptEdits" };
    }
    const autoMode = safeModes.find((mode) => mode.id === "auto") ?? safeModes.find(isAutoMode);
    const acceptMode = safeModes.find((mode) => mode.id === "acceptEdits") ?? safeModes.find(isAcceptEditsMode);
    if (autoMode) {
      return { modeId: autoMode.id, ...(acceptMode ? { fallbackModeId: acceptMode.id } : { fallbackModeId: "acceptEdits" }) };
    }
    return { modeId: acceptMode?.id ?? "acceptEdits" };
  }

  if (base === "codex") {
    const autoReview = safeModes.find((mode) => mode.id === "auto-review");
    const autoMode = safeModes.find((mode) => mode.id === "auto");
    if (autoReview) {
      return { modeId: autoReview.id, fallbackModeId: autoMode?.id ?? "auto" };
    }
    return { modeId: autoMode?.id ?? "auto" };
  }

  const autoMode = safeModes.find((mode) => mode.id === "auto-review") ?? safeModes.find(isAutoMode);
  const acceptMode = safeModes.find(isAcceptEditsMode);
  if (autoMode) {
    return { modeId: autoMode.id, ...(acceptMode ? { fallbackModeId: acceptMode.id } : {}) };
  }
  if (acceptMode) {
    return { modeId: acceptMode.id };
  }
  if (defaultModeId) {
    const def = safeModes.find((mode) => mode.id === defaultModeId);
    if (def && def.id.toLowerCase() !== "plan") {
      return { modeId: def.id };
    }
  }
  const nonPlan = safeModes.find((mode) => mode.id.toLowerCase() !== "plan") ?? safeModes[0];
  return nonPlan ? { modeId: nonPlan.id } : {};
}

export interface LaunchEntry {
  provider: string;
  extends?: string;
  modes?: AgentMode[];
  defaultModeId?: string | null;
}

export interface LaunchConfig {
  config: { modeId?: string; options?: Record<string, unknown> };
  fallbackModeId?: string;
  askEnforced: boolean;
}

export function pickLaunch(entry: LaunchEntry, mode: ThreadMode = "ask"): LaunchConfig {
  const base = entry.extends ?? entry.provider;
  const modes = entry.modes ?? [];

  if (mode === "edit") {
    const picked = pickEditMode(base, modes, entry.defaultModeId);
    return {
      config: picked.modeId !== undefined ? { modeId: picked.modeId } : {},
      ...(picked.fallbackModeId !== undefined ? { fallbackModeId: picked.fallbackModeId } : {}),
      askEnforced: base === "claude" || base === "codex",
    };
  }

  if (base === "claude") {
    return {
      config: {
        modeId: "default",
        options: CLAUDE_ASK_OPTIONS,
      },
      askEnforced: true,
    };
  }

  if (base === "codex") {
    return {
      config: {
        modeId: "auto",
        options: CODEX_ASK_OPTIONS,
      },
      askEnforced: true,
    };
  }

  if (entry.defaultModeId) {
    const defaultMode = modes.find((m) => m.id === entry.defaultModeId);
    if (!defaultMode?.isUnattended) {
      return { config: { modeId: entry.defaultModeId }, askEnforced: false };
    }
  }

  const safeMode = modes.find((m) => !m.isUnattended);
  if (safeMode) {
    return { config: { modeId: safeMode.id }, askEnforced: false };
  }

  return { config: {}, askEnforced: false };
}

/** Options patch passed to `applyConfig` so switching Ask <-> Edit applies or clears Ask-only restrictions. */
export function modeOptionsPatch(entry: Pick<LaunchEntry, "provider" | "extends">, mode: ThreadMode): Record<string, unknown> | undefined {
  const base = entry.extends ?? entry.provider;
  if (base === "claude") {
    return mode === "ask" ? CLAUDE_ASK_OPTIONS : { settings: null };
  }
  if (base === "codex") {
    return mode === "ask" ? CODEX_ASK_OPTIONS : { sandbox_mode: null, approval_policy: null };
  }
  return undefined;
}

export function needsModeSync(
  agent: { currentModeId: string | null; options?: Record<string, unknown> | null },
  entry: LaunchEntry,
  mode: ThreadMode,
): boolean {
  const launch = pickLaunch(entry, mode);
  if (launch.config.modeId !== undefined) {
    const matchesPrimary = agent.currentModeId === launch.config.modeId;
    const matchesFallback = launch.fallbackModeId !== undefined && agent.currentModeId === launch.fallbackModeId;
    if (!matchesPrimary && !matchesFallback) return true;
  }
  const base = entry.extends ?? entry.provider;
  const opts = agent.options ?? null;
  if (base === "claude") {
    const hasAskSettings = opts !== null && opts.settings !== undefined && opts.settings !== null;
    return mode === "ask" ? !hasAskSettings : hasAskSettings;
  }
  if (base === "codex") {
    const hasReadOnly = opts?.sandbox_mode === "read-only";
    return mode === "ask" ? !hasReadOnly : hasReadOnly;
  }
  return false;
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
