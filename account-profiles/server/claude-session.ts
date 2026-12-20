import { randomUUID } from "node:crypto";
import { promises as fs, type Dirent, type Stats } from "node:fs";
import path from "node:path";

// Matches Paseo's packages/server/src/server/agent/providers/claude/project-dir.ts verbatim.
const PROJECT_DIR_LENGTH_CAP = 200;

function hashSuffix(input: string): string {
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString(36);
}

export function encodeClaudeProjectDir(canonicalPath: string): string {
  const replaced = canonicalPath.replace(/[^a-zA-Z0-9]/g, "-");
  if (replaced.length <= PROJECT_DIR_LENGTH_CAP) return replaced;
  return `${replaced.slice(0, PROJECT_DIR_LENGTH_CAP)}-${hashSuffix(canonicalPath)}`;
}

async function canonicalizePath(input: string, platform: NodeJS.Platform): Promise<string> {
  let resolved = input;
  try {
    resolved = await fs.realpath(input);
  } catch {
    resolved = input;
  }
  return platform === "darwin" ? resolved.normalize("NFC") : resolved;
}

export async function claudeProjectDir(
  cwd: string,
  configDir: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const canonical = await canonicalizePath(cwd, platform);
  return path.join(configDir, "projects", encodeClaudeProjectDir(canonical));
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

async function lstatOrNull(target: string): Promise<Stats | null> {
  try {
    return await fs.lstat(target);
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function listDirOrEmpty(dir: string): Promise<Dirent[]> {
  try {
    return await fs.readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

function assertSafeSessionId(sessionId: string): void {
  if (
    sessionId === "" ||
    sessionId === "." ||
    sessionId === ".." ||
    sessionId.includes("/") ||
    sessionId.includes("\\") ||
    sessionId.includes("\0")
  ) {
    throw new Error(`Invalid Claude session id "${sessionId}".`);
  }
}

interface CopyLog {
  copied: string[];
  skipped: string[];
}

export interface SessionCopyResult extends CopyLog {
  /** False when the source has no transcript for the session, so a resume elsewhere would start without history. */
  transcriptFound: boolean;
}

/** Creates missing folders as private and leaves existing ones alone, since the target may be the user's own ~/.claude. */
async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
}

/**
 * The `projects/` folder that holds a session's transcript, or null when there is none. Claude keeps appending to the
 * folder the session started in, which differs from the cwd's own folder once the project has moved.
 */
async function findTranscriptFolder(configDir: string, cwdFolder: string, sessionId: string): Promise<string | null> {
  const projectsDir = path.join(configDir, "projects");
  const others = (await listDirOrEmpty(projectsDir)).map((entry) => entry.name).filter((name) => name !== cwdFolder);
  for (const folder of [cwdFolder, ...others]) {
    const transcript = await lstatOrNull(path.join(projectsDir, folder, `${sessionId}.jsonl`));
    if (transcript?.isFile()) return folder;
  }
  return null;
}

async function copyFileIfNewer(
  src: string,
  dst: string,
  srcStat: Stats,
  result: CopyLog,
  label: string,
): Promise<void> {
  const dstStat = await lstatOrNull(dst);
  if (dstStat !== null) {
    if (dstStat.isSymbolicLink() || dstStat.isDirectory()) {
      result.skipped.push(label);
      return;
    }
    if (dstStat.mtimeMs > srcStat.mtimeMs) {
      result.skipped.push(label);
      return;
    }
  }
  await ensureDir(path.dirname(dst));
  const staging = `${dst}.${randomUUID()}.tmp`;
  try {
    await fs.copyFile(src, staging);
    await fs.chmod(staging, 0o600);
    await fs.utimes(staging, srcStat.atime, srcStat.mtime);
    await fs.rename(staging, dst);
  } catch (error) {
    await fs.rm(staging, { force: true });
    throw error;
  }
  result.copied.push(label);
}

async function copyEntryIfNewer(
  src: string,
  dst: string,
  result: CopyLog,
  label: string,
): Promise<void> {
  const srcStat = await lstatOrNull(src);
  if (srcStat === null || srcStat.isSymbolicLink()) return;
  if (srcStat.isFile()) {
    await copyFileIfNewer(src, dst, srcStat, result, label);
    return;
  }
  if (!srcStat.isDirectory()) return;
  await ensureDir(dst);
  const entries = await listDirOrEmpty(src);
  for (const entry of entries) {
    await copyEntryIfNewer(
      path.join(src, entry.name),
      path.join(dst, entry.name),
      result,
      path.join(label, entry.name),
    );
  }
}

async function copyPrefixMatches(
  srcRoot: string,
  dstRoot: string,
  subdir: string,
  sessionId: string,
  result: CopyLog,
): Promise<void> {
  const srcDir = path.join(srcRoot, subdir);
  const entries = await listDirOrEmpty(srcDir);
  for (const entry of entries) {
    if (!entry.name.startsWith(sessionId)) continue;
    const rel = path.join(subdir, entry.name);
    await copyEntryIfNewer(path.join(srcDir, entry.name), path.join(dstRoot, rel), result, rel);
  }
}

/**
 * Copies a single Claude Code session's transcript and companion per-session data from one
 * config dir to another. Never moves, never symlinks, and never touches credentials or settings.
 */
export async function copyClaudeSession(input: {
  sourceConfigDir: string;
  targetConfigDir: string;
  cwd: string;
  sessionId: string;
  platform?: NodeJS.Platform;
}): Promise<SessionCopyResult> {
  assertSafeSessionId(input.sessionId);
  const platform = input.platform ?? process.platform;
  const sourceDir = path.resolve(input.sourceConfigDir);
  const targetDir = path.resolve(input.targetConfigDir);

  const cwdFolder = encodeClaudeProjectDir(await canonicalizePath(input.cwd, platform));
  const folder = await findTranscriptFolder(sourceDir, cwdFolder, input.sessionId);
  const result: SessionCopyResult = { copied: [], skipped: [], transcriptFound: folder !== null };
  if (folder === null || sourceDir === targetDir) return result;

  const entries = [
    path.join("projects", folder, `${input.sessionId}.jsonl`),
    // Subagent transcripts and saved tool output that the main transcript points to.
    path.join("projects", folder, input.sessionId),
    path.join("file-history", input.sessionId),
  ];
  for (const entry of entries) {
    await copyEntryIfNewer(path.join(sourceDir, entry), path.join(targetDir, entry), result, entry);
  }
  await copyPrefixMatches(sourceDir, targetDir, "todos", input.sessionId, result);
  await copyPrefixMatches(sourceDir, targetDir, "session-env", input.sessionId, result);

  return result;
}
