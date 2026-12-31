export type WatchEvent = { changed: "diff" | "threads" };

export interface Watcher {
  subscribe(workspaceId: string, directory: string, push: (event: WatchEvent) => void): () => void;
  emit(workspaceId: string, changed: "diff" | "threads"): void;
  stop(): void;
}

interface WorkspaceWatch {
  directory: string;
  subscribers: Set<(event: WatchEvent) => void>;
  timer: ReturnType<typeof setInterval>;
  inFlight: boolean;
  lastFingerprint: string | null;
}

function fanOut(subscribers: Set<(event: WatchEvent) => void>, event: WatchEvent): void {
  for (const push of [...subscribers]) {
    push(event);
  }
}

export function createWatcher(
  fingerprint: (directory: string) => Promise<string>,
  intervalMs = 3000,
): Watcher {
  const workspaces = new Map<string, WorkspaceWatch>();

  async function poll(workspaceId: string, entry: WorkspaceWatch): Promise<void> {
    if (entry.inFlight) return;
    entry.inFlight = true;
    try {
      const next = await fingerprint(entry.directory);
      if (workspaces.get(workspaceId) !== entry) return;
      if (entry.lastFingerprint === null) {
        entry.lastFingerprint = next;
        return;
      }
      if (next !== entry.lastFingerprint) {
        entry.lastFingerprint = next;
        fanOut(entry.subscribers, { changed: "diff" });
      }
    } catch (error) {
      console.error(`diff-threads watch poll failed for workspace ${workspaceId}:`, error);
    } finally {
      entry.inFlight = false;
    }
  }

  return {
    subscribe(workspaceId, directory, push) {
      let entry = workspaces.get(workspaceId);
      if (!entry) {
        const created: WorkspaceWatch = {
          directory,
          subscribers: new Set(),
          timer: setInterval(() => {
            void poll(workspaceId, created);
          }, intervalMs),
          inFlight: false,
          lastFingerprint: null,
        };
        entry = created;
        workspaces.set(workspaceId, entry);
      } else {
        entry.directory = directory;
      }
      entry.subscribers.add(push);

      let active = true;
      return () => {
        if (!active) return;
        active = false;
        const current = workspaces.get(workspaceId);
        if (!current) return;
        current.subscribers.delete(push);
        if (current.subscribers.size === 0) {
          clearInterval(current.timer);
          workspaces.delete(workspaceId);
        }
      };
    },

    emit(workspaceId, changed) {
      const entry = workspaces.get(workspaceId);
      if (!entry) return;
      fanOut(entry.subscribers, { changed });
    },

    stop() {
      for (const entry of workspaces.values()) {
        clearInterval(entry.timer);
        entry.subscribers.clear();
      }
      workspaces.clear();
    },
  };
}
