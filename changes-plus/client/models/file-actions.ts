import type { DiffFile } from "../../shared/contracts.js";

export interface ResolvedDiffFilePaths {
  /** Path to pass to `paseo/file` (workspace-relative when inside the workspace, else absolute). */
  openPath: string;
  /** Workspace-relative path safe for `paseo/files` `reveal`, or null when outside the workspace. */
  revealPath: string | null;
  /** Absolute path on the host for Copy path, or null when no root directory is known. */
  absolutePath: string | null;
  /** Workspace-relative path when inside the workspace, otherwise the git repo-relative path. */
  relativePath: string;
}

export type FileMenuActionId =
  | "open-file"
  | "open-to-side"
  | "reveal-in-files"
  | "copy-path"
  | "copy-relative-path";

export type FileMenuGroup = "open" | "reference";

export interface FileMenuItem {
  id: FileMenuActionId;
  group: FileMenuGroup;
  label: string;
  icon: string;
  separatorBefore: boolean;
}

function isWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || value.includes("\\");
}

function trimTrailingSeparators(value: string): string {
  if (/^[a-zA-Z]:[\\/]+$/.test(value)) return value.slice(0, 3);
  if (/^\/+$/.test(value)) return "/";
  return value.replace(/[\\/]+$/, "");
}

function toPosix(value: string): string {
  return trimTrailingSeparators(value).replace(/\\/g, "/");
}

function joinHostPath(base: string, relPosix: string): string {
  const cleanBase = trimTrailingSeparators(base);
  const windows = isWindowsPath(cleanBase);
  const sep = windows ? "\\" : "/";
  const rel = windows ? relPosix.replace(/\//g, "\\") : relPosix;
  if (cleanBase.endsWith("/") || cleanBase.endsWith("\\")) return `${cleanBase}${rel}`;
  return `${cleanBase}${sep}${rel}`;
}

function isSafeRelativePath(rel: string): boolean {
  if (rel === "" || rel.startsWith("/") || /^[a-zA-Z]:/.test(rel)) return false;
  return rel.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

function workspaceRelativePath(
  filePath: string,
  repoRoot: string | null,
  workspaceDirectory: string | null,
): string | null {
  if (!isSafeRelativePath(filePath)) return null;
  if (repoRoot === null || workspaceDirectory === null) return filePath;

  const repoPosix = toPosix(repoRoot);
  const workspacePosix = toPosix(workspaceDirectory);
  const windows = isWindowsPath(repoRoot) || isWindowsPath(workspaceDirectory);
  const repoKey = windows ? repoPosix.toLowerCase() : repoPosix;
  const workspaceKey = windows ? workspacePosix.toLowerCase() : workspacePosix;

  if (repoKey === workspaceKey) return filePath;

  const repoPrefix = repoKey.endsWith("/") ? repoKey : `${repoKey}/`;
  if (!workspaceKey.startsWith(repoPrefix)) return null;

  const subdir = workspacePosix.slice(repoPrefix.length);
  const subdirKey = `${windows ? subdir.toLowerCase() : subdir}/`;
  const fileKey = windows ? filePath.toLowerCase() : filePath;
  if (!fileKey.startsWith(subdirKey)) return null;

  const rel = filePath.slice(subdir.length + 1);
  return isSafeRelativePath(rel) ? rel : null;
}

export function resolveDiffFilePaths(input: {
  filePath: string;
  repoRoot: string | null;
  workspaceDirectory: string | null;
}): ResolvedDiffFilePaths {
  const { filePath, repoRoot, workspaceDirectory } = input;
  const baseRoot = repoRoot ?? workspaceDirectory;
  const absolutePath = baseRoot !== null && baseRoot !== "" ? joinHostPath(baseRoot, filePath) : null;
  const workspaceRel = workspaceRelativePath(filePath, repoRoot, workspaceDirectory);
  return {
    openPath: workspaceRel ?? absolutePath ?? filePath,
    revealPath: workspaceRel,
    absolutePath,
    relativePath: workspaceRel ?? filePath,
  };
}

export function buildFileMenuItems(input: {
  file: Pick<DiffFile, "status">;
  paths: ResolvedDiffFilePaths;
  canOpenToSide: boolean;
}): FileMenuItem[] {
  const { file, paths, canOpenToSide } = input;
  const exists = file.status !== "deleted";
  const raw: Omit<FileMenuItem, "separatorBefore">[] = [];

  if (exists) {
    raw.push({ id: "open-file", group: "open", label: "Open file", icon: "FileText" });
    if (canOpenToSide) {
      raw.push({ id: "open-to-side", group: "open", label: "Open to the side", icon: "ArrowRightToLine" });
    }
    if (paths.revealPath !== null) {
      raw.push({ id: "reveal-in-files", group: "open", label: "Reveal in Files", icon: "FolderTree" });
    }
  }

  if (paths.absolutePath !== null) {
    raw.push({ id: "copy-path", group: "reference", label: "Copy path", icon: "Copy" });
  }
  raw.push({ id: "copy-relative-path", group: "reference", label: "Copy relative path", icon: "Copy" });

  return raw.map((item, index) => ({
    ...item,
    separatorBefore: index > 0 && item.group !== raw[index - 1].group,
  }));
}
