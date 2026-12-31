import type { DiffFile } from "../../shared/contracts.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const LOCKFILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "Gemfile.lock",
  "poetry.lock",
  "go.sum",
  "composer.lock",
  "Podfile.lock",
]);

const GENERATED_EXT_RE = /\.(min\.js|min\.css|snap|map)$/;
const GENERATED_DIR_RE = /(^|\/)(dist|build)\//;
const AUTO_COLLAPSE_FILE_CHANGES = 400;
const AUTO_COLLAPSE_ALL_FILES = 50;
const AUTO_COLLAPSE_ALL_CHANGES = 10_000;

export function formatRelativeDate(iso: string, nowMs: number = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return iso;

  const diffMs = nowMs - time;
  if (diffMs >= 0 && diffMs < 60_000) return "just now";
  if (diffMs >= 60_000 && diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)}m ago`;
  if (diffMs >= 3_600_000 && diffMs < 86_400_000) return `${Math.floor(diffMs / 3_600_000)}h ago`;
  if (diffMs >= 86_400_000) {
    const days = Math.floor(diffMs / 86_400_000);
    if (days === 1) return "Yesterday";
    if (days < 7) return `${days}d ago`;
  }

  const date = new Date(time);
  const now = new Date(nowMs);
  const monthDay = `${MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}`;
  return date.getUTCFullYear() === now.getUTCFullYear()
    ? monthDay
    : `${monthDay}, ${date.getUTCFullYear()}`;
}

export function isAutoCollapsedFile(file: DiffFile): boolean {
  if (file.status === "deleted") return true;
  if (file.content !== "text") return true;
  const slash = file.path.lastIndexOf("/");
  const baseName = slash === -1 ? file.path : file.path.slice(slash + 1);
  if (LOCKFILES.has(baseName)) return true;
  if (GENERATED_EXT_RE.test(file.path) || GENERATED_DIR_RE.test(file.path)) return true;
  return file.additions + file.deletions > AUTO_COLLAPSE_FILE_CHANGES;
}

export function defaultCollapsedFiles(files: DiffFile[]): Set<string> {
  const totalChanges = files.reduce((sum, file) => sum + file.additions + file.deletions, 0);
  if (files.length > AUTO_COLLAPSE_ALL_FILES || totalChanges > AUTO_COLLAPSE_ALL_CHANGES) {
    return new Set(files.map((file) => file.path));
  }
  const collapsed = new Set<string>();
  for (const file of files) {
    if (isAutoCollapsedFile(file)) collapsed.add(file.path);
  }
  return collapsed;
}

export function filterFilesByFolder(files: DiffFile[], folderPath: string | null): DiffFile[] {
  if (folderPath === null || folderPath === "") return files;
  const normalized = folderPath.replace(/\/+$/, "");
  if (normalized === "") return files;
  const prefix = `${normalized}/`;
  return files.filter((file) => file.path.startsWith(prefix));
}
