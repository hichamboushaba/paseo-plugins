import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, readFile, readlink, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { changedFiles, findRepo, git, safePath } from "./git.js";
import type { Repo } from "./git.js";

export interface Baseline {
  root: string;
  head: string | null;
  files: Record<string, SavedFile>;
}

export interface SavedFile {
  content: string | null;
  mode: number | null;
  restorable: boolean;
}

export interface EditRecord {
  root: string;
  head: string | null;
  mixed: boolean;
  undone: boolean;
  files: { path: string; before: SavedFile; afterHash: string | null; additions: number; deletions: number }[];
}

interface Inspected {
  saved: SavedFile;
  hash: string | null;
}

const MAX_RESTORABLE_BYTES = 512 * 1024;
const NOT_RESTORABLE = (filePath: string) => `${filePath} cannot be restored.`;

export async function captureBaseline(repo: Repo): Promise<Baseline> {
  const files: Record<string, SavedFile> = {};
  for (const entry of await changedFiles(repo.root)) {
    files[entry.path] = (await inspect(repo.root, entry.path)).saved;
  }
  return { root: repo.root, head: repo.head, files };
}

export async function finishEdit(baseline: Baseline, mixed: boolean): Promise<EditRecord | null> {
  const paths = new Set([
    ...Object.keys(baseline.files),
    ...(await changedFiles(baseline.root)).map((entry) => entry.path),
  ]);
  const files: EditRecord["files"] = [];
  for (const filePath of paths) {
    const now = await inspect(baseline.root, filePath);
    const before = Object.hasOwn(baseline.files, filePath)
      ? baseline.files[filePath]
      : await committedSnapshot(baseline.root, baseline.head, filePath);
    if (before.content === now.saved.content) continue;
    const counts =
      before.restorable && now.saved.restorable
        ? lineCounts(before.content ?? "", now.saved.content ?? "")
        : { additions: 0, deletions: 0 };
    files.push({ path: filePath, before, afterHash: now.hash, ...counts });
  }
  return files.length > 0 ? { root: baseline.root, head: baseline.head, mixed, undone: false, files } : null;
}

export async function undoBlocked(record: EditRecord): Promise<string | null> {
  if (record.undone) return "This edit was already undone.";
  if (record.mixed) return "Another agent was working during this edit.";
  const repo = await findRepo(record.root);
  if ((repo?.head ?? null) !== record.head) return "A commit was made after this edit started.";
  for (const file of record.files) {
    if (!file.before.restorable) return NOT_RESTORABLE(file.path);
    let abs: string;
    try {
      abs = await safePath(record.root, file.path);
    } catch {
      return NOT_RESTORABLE(file.path);
    }
    if ((await currentHash(abs)) !== file.afterHash) return `${file.path} changed after this edit.`;
  }
  return null;
}

export async function undoEdit(record: EditRecord): Promise<string[]> {
  const reason = await undoBlocked(record);
  if (reason !== null) throw new Error(reason);
  const restored: string[] = [];
  for (const file of record.files) {
    const abs = await safePath(record.root, file.path);
    if (file.before.content === null) {
      await unlink(abs);
    } else {
      await mkdir(path.dirname(abs), { recursive: true });
      await writeFile(abs, file.before.content, "utf8");
      if (file.before.mode !== null) await chmod(abs, file.before.mode);
    }
    restored.push(file.path);
  }
  record.undone = true;
  return restored;
}

function missing(): SavedFile {
  return { content: null, mode: null, restorable: true };
}

function sha256(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

async function inspect(root: string, filePath: string): Promise<Inspected> {
  const abs = path.join(root, filePath);
  const info = await lstat(abs).catch(() => null);
  if (info === null) return { saved: missing(), hash: null };
  if (!info.isFile()) {
    const hash = sha256(info.isSymbolicLink() ? await readlink(abs) : "");
    return { saved: { content: `sha256:${hash}`, mode: null, restorable: false }, hash };
  }
  const bytes = await readFile(abs);
  const hash = sha256(bytes);
  const text = decodeUtf8(bytes);
  const restorable = text !== null && bytes.length <= MAX_RESTORABLE_BYTES && !text.includes("\0");
  return {
    saved: {
      content: text !== null && restorable ? text : `sha256:${hash}`,
      mode: info.mode & 0o777,
      restorable,
    },
    hash,
  };
}

async function committedSnapshot(root: string, head: string | null, filePath: string): Promise<SavedFile> {
  if (head === null) return missing();
  const listing = (await git(root, ["--literal-pathspecs", "ls-tree", head, "--", filePath])).trim();
  if (listing === "") return missing();
  const modeText = listing.split(" ")[0];
  const regular = modeText !== "120000" && modeText !== "160000";
  const text = await git(root, ["cat-file", "--filters", `${head}:${filePath}`]);
  const restorable = regular && !text.includes("\0") && !text.includes("\uFFFD") && Buffer.byteLength(text) <= MAX_RESTORABLE_BYTES;
  return {
    content: restorable ? text : `sha256:${sha256(text)}`,
    mode: regular ? parseInt(modeText, 8) & 0o777 : null,
    restorable,
  };
}

async function currentHash(abs: string): Promise<string | null> {
  const bytes = await readFile(abs).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  });
  return bytes === null ? null : sha256(bytes);
}

function decodeUtf8(bytes: Buffer): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function lineCounts(before: string, after: string): { additions: number; deletions: number } {
  const oldLines = before === "" ? [] : before.split("\n");
  const newLines = after === "" ? [] : after.split("\n");
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return { additions: newEnd - start, deletions: oldEnd - start };
}
