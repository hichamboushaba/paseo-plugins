import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import type { Thread } from "../shared/contracts.js";

export interface StoredThread extends Thread {
  askEnforced: boolean;
  sync: { epoch: string; seq: number; turns: number } | null;
  refreshQueued: boolean;
}

export interface Store {
  list(workspaceId: string): StoredThread[];
  get(threadId: string): StoredThread | undefined;
  byAgent(agentId: string): StoredThread | undefined;
  put(thread: StoredThread): Promise<void>;
  remove(threadId: string): Promise<void>;
  readUndo<T>(threadId: string): Promise<T | null>;
  writeUndo(threadId: string, value: unknown): Promise<void>;
}

let tempCounter = 0;

function isNodeError(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function assertValidThreadId(threadId: string): void {
  if (!threadId || threadId === "." || threadId === ".." || /[\\/\0]/.test(threadId)) {
    throw new Error(`Invalid thread ID: ${JSON.stringify(threadId)}`);
  }
}

function undoFilePath(undoDir: string, threadId: string): string {
  assertValidThreadId(threadId);
  const fullPath = join(undoDir, `${threadId}.json`);
  const rel = relative(undoDir, fullPath);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.includes("/") || rel.includes("\\")) {
    throw new Error(`Invalid thread ID: ${JSON.stringify(threadId)}`);
  }
  return fullPath;
}

async function writeJsonAtomic(filePath: string, value: unknown): Promise<void> {
  const dir = join(filePath, "..");
  await mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${++tempCounter}.tmp`;
  try {
    await writeFile(tempPath, JSON.stringify(value, null, 2), "utf8");
    await rename(tempPath, filePath);
  } catch (error) {
    await unlink(tempPath).catch(() => undefined);
    throw error;
  }
}

async function loadThreads(dataDir: string, threadsPath: string): Promise<StoredThread[]> {
  let raw: string;
  try {
    raw = await readFile(threadsPath, "utf8");
  } catch (error) {
    if (isNodeError(error, "ENOENT")) {
      return [];
    }
    const backupPath = join(dataDir, `threads.corrupt-${Date.now()}.json`);
    await rename(threadsPath, backupPath).catch(() => undefined);
    console.error(`Failed to read ${threadsPath}; moved aside to ${backupPath}.`, error);
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error("threads.json root value must be an array");
    }
    return parsed as StoredThread[];
  } catch (error) {
    const backupPath = join(dataDir, `threads.corrupt-${Date.now()}.json`);
    await rename(threadsPath, backupPath);
    console.error(`Corrupt ${threadsPath}; renamed to ${backupPath}.`, error);
    return [];
  }
}

export async function openStore(dataDir: string): Promise<Store> {
  await mkdir(dataDir, { recursive: true });
  const threadsPath = join(dataDir, "threads.json");
  const undoDir = join(dataDir, "undo");

  const initial = await loadThreads(dataDir, threadsPath);
  const byId = new Map<string, StoredThread>();
  const idByAgent = new Map<string, string>();

  for (const thread of initial) {
    byId.set(thread.id, thread);
    idByAgent.set(thread.agentId, thread.id);
  }

  let writeQueue: Promise<void> = Promise.resolve();
  const enqueue = <T>(work: () => Promise<T>): Promise<T> => {
    const next = writeQueue.then(work, work);
    writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  return {
    list(workspaceId: string): StoredThread[] {
      const result: StoredThread[] = [];
      for (const thread of byId.values()) {
        if (thread.workspaceId === workspaceId) {
          result.push(thread);
        }
      }
      return result;
    },

    get(threadId: string): StoredThread | undefined {
      return byId.get(threadId);
    },

    byAgent(agentId: string): StoredThread | undefined {
      const threadId = idByAgent.get(agentId);
      return threadId !== undefined ? byId.get(threadId) : undefined;
    },

    put(thread: StoredThread): Promise<void> {
      const previous = byId.get(thread.id);
      if (previous && previous.agentId !== thread.agentId) {
        idByAgent.delete(previous.agentId);
      }
      byId.set(thread.id, thread);
      idByAgent.set(thread.agentId, thread.id);
      return enqueue(() => writeJsonAtomic(threadsPath, [...byId.values()]));
    },

    async remove(threadId: string): Promise<void> {
      const undoPath = undoFilePath(undoDir, threadId);
      const existing = byId.get(threadId);
      if (existing) {
        byId.delete(threadId);
        idByAgent.delete(existing.agentId);
      }
      return enqueue(async () => {
        await writeJsonAtomic(threadsPath, [...byId.values()]);
        try {
          await unlink(undoPath);
        } catch (error) {
          if (!isNodeError(error, "ENOENT")) {
            throw error;
          }
        }
      });
    },

    async readUndo<T>(threadId: string): Promise<T | null> {
      const undoPath = undoFilePath(undoDir, threadId);
      try {
        const raw = await readFile(undoPath, "utf8");
        return JSON.parse(raw) as T;
      } catch (error) {
        if (isNodeError(error, "ENOENT")) {
          return null;
        }
        throw error;
      }
    },

    async writeUndo(threadId: string, value: unknown): Promise<void> {
      const undoPath = undoFilePath(undoDir, threadId);
      return enqueue(() => writeJsonAtomic(undoPath, value));
    },
  };
}
