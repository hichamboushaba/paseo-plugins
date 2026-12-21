import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs, type Stats } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { ManagedProviderId } from "../shared/providers.js";
import type { ResolvedProfilePaths } from "../shared/types.js";
import { copyClaudeSession } from "./claude-session.js";

const execFileAsync = promisify(execFile);
const SQLITE_HEADER = "SQLite format 3\0";

export interface ProviderSessionCopyResult {
  /** False when the source has no saved session, so a restart elsewhere would start without history. */
  found: boolean;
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

function assertSafeSessionId(sessionId: string): void {
  if (
    sessionId === "" ||
    sessionId === "." ||
    sessionId === ".." ||
    sessionId.includes("/") ||
    sessionId.includes("\\") ||
    sessionId.includes("\0")
  ) {
    throw new Error(`Invalid session id "${sessionId}".`);
  }
}

async function copyOneFile(src: string, dst: string): Promise<boolean> {
  const srcStat = await lstatOrNull(src);
  if (srcStat === null || !srcStat.isFile()) return false;
  await fs.mkdir(path.dirname(dst), { recursive: true, mode: 0o700 });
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
  return true;
}

function sameSizeAndMtime(a: Stats | null, b: Stats | null): boolean {
  return a !== null && b !== null && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * Copies a file, retrying once if the source changed underneath the copy (a provider still flushing its session).
 * Returns false only when the source is not a readable file.
 */
async function copyFileStable(src: string, dst: string): Promise<boolean> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const before = await lstatOrNull(src);
    if (before === null || !before.isFile()) return false;
    if (!(await copyOneFile(src, dst))) return false;
    const after = await lstatOrNull(src);
    if (sameSizeAndMtime(before, after)) return true;
  }
  return true;
}

/** Finds `sessions/YYYY/MM/DD/rollout-<timestamp>-<sessionId>.jsonl` under a Codex home. */
async function findCodexRollout(codexDir: string, sessionId: string): Promise<string | null> {
  const root = path.join(codexDir, "sessions");
  const suffix = `-${sessionId}.jsonl`;
  let best: { file: string; mtimeMs: number } | null = null;
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop() as { dir: string; depth: number };
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) continue;
      throw error;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && depth < 4) {
        stack.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && entry.name.startsWith("rollout-") && entry.name.endsWith(suffix)) {
        const stat = await lstatOrNull(full);
        if (stat !== null && (best === null || stat.mtimeMs > best.mtimeMs)) {
          best = { file: full, mtimeMs: stat.mtimeMs };
        }
      }
    }
  }
  return best?.file ?? null;
}

async function copyCodexRollout(
  sourceCodexDir: string,
  targetCodexDir: string,
  sessionId: string,
): Promise<ProviderSessionCopyResult> {
  const source = await findCodexRollout(sourceCodexDir, sessionId);
  if (source === null) return { found: false };
  const rel = path.relative(path.resolve(sourceCodexDir), path.resolve(source));
  if (path.resolve(sourceCodexDir) === path.resolve(targetCodexDir)) return { found: true };
  const copied = await copyFileStable(source, path.join(targetCodexDir, rel));
  return { found: copied };
}

/** True when checkpointing folded the WAL into the database (or there was nothing to fold). */
async function checkpointSqlite(dbFile: string): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync("sqlite3", [dbFile, "PRAGMA wal_checkpoint(TRUNCATE);"], {
      timeout: 5_000,
    });
    // The row is `busy|log|checkpointed`; a busy reader reports 1 in the first field, not via the exit code.
    return stdout.trim().split("|")[0] !== "1";
  } catch {
    return false;
  }
}

async function checkSqliteIntegrity(dbFile: string): Promise<void> {
  let header: Buffer;
  try {
    const handle = await fs.open(dbFile, "r");
    try {
      header = Buffer.alloc(16);
      await handle.read(header, 0, 16, 0);
    } finally {
      await handle.close();
    }
  } catch {
    return;
  }
  if (header.toString("utf8") !== SQLITE_HEADER) return;
  try {
    const { stdout } = await execFileAsync("sqlite3", [dbFile, "PRAGMA integrity_check;"], { timeout: 5_000 });
    if (stdout.trim() !== "ok") {
      throw new Error("Copied Antigravity conversation failed its integrity check.");
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes("integrity check")) throw error;
    // No sqlite3 CLI: the copy itself is the best verification available here.
  }
}

/**
 * Copies an Antigravity conversation's SQLite files between data dirs. The WAL is checkpointed first when the
 * `sqlite3` CLI is available (best effort), so the `.db` alone carries the history. The `-shm` is never copied:
 * SQLite rebuilds it, and a copied one can be stale. A stale target `-wal`/`-journal` is removed when the source
 * has none, so the pair can never mix generations.
 */
/** Antigravity session ids arrive wrapped as `plugin:{"version":1,"data":{"sessionId":"<conversation id>"}}`. */
function antigravityConversationId(sessionId: string): string {
  if (!sessionId.startsWith("plugin:")) return sessionId;
  try {
    const parsed: unknown = JSON.parse(sessionId.slice("plugin:".length));
    const inner =
      parsed !== null && typeof parsed === "object" && "data" in parsed
        ? (parsed.data as { sessionId?: unknown } | null)?.sessionId
        : undefined;
    return typeof inner === "string" && inner !== "" ? inner : sessionId;
  } catch {
    return sessionId;
  }
}

async function copyAntigravityConversation(
  sourceDataDir: string,
  targetDataDir: string,
  rawSessionId: string,
): Promise<ProviderSessionCopyResult> {
  const sessionId = antigravityConversationId(rawSessionId);
  assertSafeSessionId(sessionId);
  const sourceDir = path.join(sourceDataDir, "conversations");
  const sourceDb = path.join(sourceDir, `${sessionId}.db`);
  const stat = await lstatOrNull(sourceDb);
  if (stat === null || !stat.isFile()) return { found: false };
  const targetDir = path.join(targetDataDir, "conversations");
  if (path.resolve(sourceDir) === path.resolve(targetDir)) return { found: true };

  await checkpointSqlite(sourceDb);
  const copiedDb = await copyFileStable(sourceDb, path.join(targetDir, `${sessionId}.db`));
  if (!copiedDb) return { found: false };
  for (const suffix of ["-wal", "-journal"]) {
    const copied = await copyFileStable(`${sourceDb}${suffix}`, path.join(targetDir, `${sessionId}.db${suffix}`));
    if (!copied) {
      await fs.rm(path.join(targetDir, `${sessionId}.db${suffix}`), { force: true });
    }
  }
  await fs.rm(path.join(targetDir, `${sessionId}.db-shm`), { force: true });
  await checkSqliteIntegrity(path.join(targetDir, `${sessionId}.db`));
  return { found: true };
}

/**
 * Copies one chat's saved session from its current profile's folders to the target profile's, per provider.
 * Never copies credentials or settings, and never removes the source copy.
 */
export async function copyProviderSession(input: {
  provider: ManagedProviderId;
  sourcePaths: ResolvedProfilePaths;
  targetPaths: ResolvedProfilePaths;
  cwd: string;
  sessionId: string;
  platform?: NodeJS.Platform;
}): Promise<ProviderSessionCopyResult> {
  if (input.provider !== "antigravity") assertSafeSessionId(input.sessionId);
  if (input.provider === "claude") {
    const result = await copyClaudeSession({
      sourceConfigDir: input.sourcePaths.claudeDir,
      targetConfigDir: input.targetPaths.claudeDir,
      cwd: input.cwd,
      sessionId: input.sessionId,
      platform: input.platform,
    });
    return { found: result.transcriptFound };
  }
  if (input.provider === "codex") {
    return copyCodexRollout(input.sourcePaths.codexDir, input.targetPaths.codexDir, input.sessionId);
  }
  return copyAntigravityConversation(input.sourcePaths.agyDataDir, input.targetPaths.agyDataDir, input.sessionId);
}
