import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { execCommand } from "@getpaseo/plugin/server";
import type { CommitSummary, DiffFile, DiffResult, DiffScope } from "../shared/contracts.js";
import { parsePatch } from "./diff-parser.js";

export interface Repo {
  root: string;
  head: string | null;
  branch: string | null;
}

type Plan =
  | { notice: string; baseLabel: string | null; commits: CommitSummary[] }
  | { notice: null; baseLabel: string; from: string; to: string | null; untracked: boolean; commits: CommitSummary[] };

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILE_LINES = 5000;
const MAX_TOTAL_LINES = 25000;
const MAX_EXPAND_LINES = 200;
const BINARY_SNIFF_BYTES = 8192;
const NOT_A_REPO = "This workspace is not a Git repository.";
const NO_COMMITS = "This repository has no commits yet.";

export async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execCommand("git", args, {
    cwd,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" },
    maxBuffer: 32 * 1024 * 1024,
    timeout: 15_000,
  });
  return stdout;
}

export async function findRepo(directory: string): Promise<Repo | null> {
  let root: string;
  try {
    root = (await git(directory, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    return null;
  }
  const head = await resolveCommit(root, "HEAD");
  const branch = await git(root, ["symbolic-ref", "--short", "-q", "HEAD"]).then(
    (out) => out.trim() || null,
    () => null,
  );
  return { root, head, branch };
}

export async function getDiff(directory: string, baseBranch: string | null, scope: DiffScope): Promise<DiffResult> {
  const repo = await findRepo(directory);
  if (!repo) {
    return { notice: NOT_A_REPO, repoRoot: null, branch: null, baseBranch: null, baseLabel: null, files: [], commits: [] };
  }
  const { root, head, branch } = repo;
  const resolvedBase = head === null ? null : await resolveBase(root, baseBranch);
  const resolvedBaseLabel = resolvedBase?.label ?? null;
  const mergeBase = head !== null && resolvedBase !== null ? await mergeBaseOf(root, resolvedBase.sha, head) : null;
  const commits = await branchCommits(root, head, resolvedBase, mergeBase);
  const plan =
    scope.kind === "uncommitted"
      ? planUncommitted(head, commits)
      : scope.kind === "base"
        ? planBase(head, resolvedBase, mergeBase, commits)
        : await planCommit(root, head, scope.sha, commits);
  if (plan.notice !== null) {
    return {
      notice: plan.notice,
      repoRoot: root,
      branch,
      baseBranch: resolvedBaseLabel,
      baseLabel: plan.baseLabel,
      files: [],
      commits: plan.commits,
    };
  }

  let files: DiffFile[];
  try {
    files = parsePatch(await diffPatch(root, plan.from, plan.to));
  } catch (error) {
    if (isMaxBuffer(error)) {
      return {
        notice: "This diff is too large to show.",
        repoRoot: root,
        branch,
        baseBranch: resolvedBaseLabel,
        baseLabel: plan.baseLabel,
        files: [],
        commits: plan.commits,
      };
    }
    throw error;
  }
  if (plan.untracked) files.push(...(await untrackedFiles(root)));
  const truncated = limitFiles(files);
  const notice = truncated
    ? "Some files were omitted because the diff exceeded the 25,000-line limit."
    : null;
  return { notice, repoRoot: root, branch, baseBranch: resolvedBaseLabel, baseLabel: plan.baseLabel, files, commits: plan.commits };
}

export async function expandContext(
  directory: string,
  scope: DiffScope,
  filePath: string,
  start: number,
  end: number,
): Promise<{ lines: string[]; endOfFile: boolean }> {
  const repo = await findRepo(directory);
  if (!repo) throw new Error(NOT_A_REPO);
  const first = Math.max(1, start);
  const last = Math.min(end, first + MAX_EXPAND_LINES - 1);
  const all = splitLines(await readText(repo.root, scope, filePath));
  return { lines: all.slice(first - 1, last), endOfFile: last >= all.length };
}

export async function safePath(root: string, filePath: string): Promise<string> {
  const segments = filePath.split(/[\\/]/);
  if (
    filePath === "" ||
    path.isAbsolute(filePath) ||
    filePath.includes("\0") ||
    segments.some((segment) => segment === ".." || segment === ".git")
  ) {
    throw new Error(`Invalid path: ${filePath}`);
  }
  const realRoot = await realpath(root);
  const target = path.join(realRoot, filePath);
  let probe = target;
  let realProbe = await realpath(probe).catch(() => null);
  while (realProbe === null) {
    probe = path.dirname(probe);
    realProbe = await realpath(probe).catch(() => null);
  }
  const resolved = path.join(realProbe, path.relative(probe, target));
  const inside = path.relative(realRoot, resolved);
  if (inside === "" || inside.split(path.sep)[0] === ".." || path.isAbsolute(inside)) {
    throw new Error(`Path leaves the repository: ${filePath}`);
  }
  const info = await lstat(target).catch(() => null);
  if (info?.isSymbolicLink()) throw new Error(`Symbolic links are not allowed: ${filePath}`);
  return resolved;
}

export async function fingerprint(directory: string): Promise<string> {
  const repo = await findRepo(directory);
  if (!repo) return "no-repo";
  const parts = [repo.head ?? "no-head"];
  for (const entry of await changedFiles(repo.root)) {
    const info = await lstat(path.join(repo.root, entry.path)).catch(() => null);
    const stamp = info ? `${info.size}:${info.mtimeMs}` : "missing";
    parts.push(`${entry.status} ${entry.path} ${stamp}`);
  }
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}

export async function changedFiles(root: string): Promise<{ status: string; path: string }[]> {
  const tokens = (await git(root, ["status", "--porcelain=v1", "-z", "-uall"])).split("\0");
  const entries: { status: string; path: string }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.length < 4) continue;
    const status = token.slice(0, 2);
    entries.push({ status, path: token.slice(3) });
    if (/[RC]/.test(status)) {
      i += 1;
      entries.push({ status, path: tokens[i] });
    }
  }
  return entries;
}

async function resolveCommit(root: string, ref: string): Promise<string | null> {
  try {
    return (await git(root, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`])).trim();
  } catch {
    return null;
  }
}

async function mergeBaseOf(root: string, a: string, b: string): Promise<string | null> {
  try {
    return (await git(root, ["merge-base", a, b])).trim();
  } catch {
    return null;
  }
}

function shortRefName(ref: string): string {
  if (ref.startsWith("refs/remotes/")) return ref.slice("refs/remotes/".length);
  if (ref.startsWith("refs/heads/")) return ref.slice("refs/heads/".length);
  return ref;
}

async function resolveBase(root: string, baseBranch: string | null): Promise<{ label: string; sha: string } | null> {
  const provided = baseBranch
    ? [
        baseBranch,
        ...(baseBranch.startsWith("origin/") || baseBranch.startsWith("refs/") ? [] : [`origin/${baseBranch}`]),
      ]
    : [];
  for (const name of [...provided, "origin/HEAD", "main", "master"]) {
    const sha = await resolveCommit(root, name);
    if (sha !== null) return { label: shortRefName(name), sha };
  }
  return null;
}

const MAX_COMMIT_BODY_CHARS = 4000;

async function commitLog(root: string, args: string[]): Promise<CommitSummary[]> {
  const out = await git(root, ["log", "-z", "--format=%H%x1f%s%x1f%an%x1f%aI%x1f%b", ...args]);
  return out
    .split("\0")
    .map((record) => record.replace(/^\n+/, ""))
    .filter((record) => record !== "")
    .map((record) => {
      const [sha, subject, author, date, ...bodyParts] = record.split("\x1f");
      const rawBody = bodyParts.join("\x1f").trim();
      const body =
        rawBody.length > MAX_COMMIT_BODY_CHARS ? `${rawBody.slice(0, MAX_COMMIT_BODY_CHARS - 1)}…` : rawBody;
      return { sha, subject, body, author, date };
    });
}

async function branchCommits(
  root: string,
  head: string | null,
  base: { label: string; sha: string } | null,
  mergeBase: string | null,
): Promise<CommitSummary[]> {
  if (head === null) return [];
  if (base !== null && mergeBase !== null) {
    return commitLog(root, ["-n", "40", `${mergeBase}..${head}`]);
  }
  return commitLog(root, ["-n", "20", head]);
}

function planUncommitted(head: string | null, commits: CommitSummary[]): Plan {
  return {
    notice: null,
    baseLabel: "HEAD",
    from: head ?? EMPTY_TREE,
    to: null,
    untracked: true,
    commits,
  };
}

function planBase(
  head: string | null,
  base: { label: string; sha: string } | null,
  mergeBase: string | null,
  commits: CommitSummary[],
): Plan {
  if (head === null) return { notice: NO_COMMITS, baseLabel: null, commits: [] };
  if (base === null) {
    return { notice: "Could not find the base branch.", baseLabel: null, commits };
  }
  if (mergeBase === null) {
    return {
      notice: `This branch shares no history with ${base.label}.`,
      baseLabel: base.label,
      commits,
    };
  }
  return {
    notice: null,
    baseLabel: base.label,
    from: mergeBase,
    to: null,
    untracked: true,
    commits,
  };
}

async function planCommit(
  root: string,
  head: string | null,
  sha: string,
  commits: CommitSummary[],
): Promise<Plan> {
  if (head === null) return { notice: NO_COMMITS, baseLabel: null, commits: [] };
  const commit = await resolveCommit(root, sha);
  if (commit === null) return { notice: "This commit no longer exists.", baseLabel: null, commits };
  const parent = await resolveCommit(root, `${commit}^1`);
  return {
    notice: null,
    baseLabel: parent ? parent.slice(0, 7) : "root",
    from: parent ?? EMPTY_TREE,
    to: commit,
    untracked: false,
    commits,
  };
}

async function diffPatch(root: string, from: string, to: string | null): Promise<string> {
  const args = [
    "-c",
    "core.quotepath=false",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-relative",
    "--submodule=short",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "-M",
    "-U3",
    from,
  ];
  if (to !== null) args.push(to);
  args.push("--");
  return git(root, args);
}

async function untrackedFiles(root: string): Promise<DiffFile[]> {
  const listed = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0");
  const files: DiffFile[] = [];
  for (const rel of listed) {
    if (rel === "" || rel.endsWith("/")) continue;
    const file = await readUntracked(root, rel);
    if (file) files.push(file);
  }
  return files;
}

async function readUntracked(root: string, rel: string): Promise<DiffFile | null> {
  let abs: string;
  try {
    abs = await safePath(root, rel);
  } catch {
    return null;
  }
  const info = await lstat(abs);
  if (!info.isFile()) return null;
  const base: DiffFile = { path: rel, oldPath: null, status: "untracked", additions: 0, deletions: 0, content: "text", hunks: [] };
  if (info.size > MAX_FILE_BYTES) return { ...base, content: "too_large" };
  const bytes = await readFile(abs);
  if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return { ...base, content: "binary" };
  const lines = splitLines(bytes.toString("utf8"));
  if (lines.length === 0) return base;
  return {
    ...base,
    additions: lines.length,
    hunks: [
      {
        oldStart: 0,
        oldCount: 0,
        newStart: 1,
        newCount: lines.length,
        lines: lines.map((text, index) => ({ type: "add" as const, oldLine: null, newLine: index + 1, text })),
      },
    ],
  };
}

export function limitFiles(files: DiffFile[]): boolean {
  let total = 0;
  let truncated = false;
  for (const file of files) {
    if (file.content !== "text") continue;
    const lines = file.hunks.reduce((count, hunk) => count + hunk.lines.length, 0);
    if (lines > MAX_FILE_LINES) {
      file.content = "too_large";
      file.hunks = [];
    } else if (total >= MAX_TOTAL_LINES) {
      file.content = "truncated";
      file.hunks = [];
      truncated = true;
    } else {
      total += lines;
    }
  }
  return truncated;
}

async function readText(root: string, scope: DiffScope, filePath: string): Promise<string> {
  if (scope.kind !== "commit") return readFile(await safePath(root, filePath), "utf8");
  const sha = await resolveCommit(root, scope.sha);
  if (sha === null) throw new Error("This commit no longer exists.");
  return git(root, ["cat-file", "blob", `${sha}:${filePath}`]);
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function isMaxBuffer(error: unknown): boolean {
  return (error as { code?: unknown }).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
}
