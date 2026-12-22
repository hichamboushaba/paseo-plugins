// Structural subsets of the `agent.background_work.update` payload and the
// `AgentBackgroundWorkSummary` on `AgentSnapshotPayload` (see `@getpaseo/protocol/messages`).
// `@getpaseo/protocol` is only a transitive dependency, so these stay local rather than imported;
// `tsc` still checks the SDK's real payloads against them wherever they are used.

export interface BackgroundWorkItemLike {
  id: string;
  kind: string;
}

export interface BackgroundWorkUpdateLike {
  agentId: string;
  items: readonly BackgroundWorkItemLike[];
}

export interface BackgroundWorkSummaryLike {
  count: number;
  runningCount?: number;
  heartbeatCount?: number;
}

// Heartbeat items never count as running work that should pin the host awake: a recurring
// heartbeat would otherwise hold the host forever. Their kind is the open string "heartbeat".
export function isHeartbeatItem(item: BackgroundWorkItemLike): boolean {
  return item.kind.toLowerCase() === "heartbeat";
}

export function countNonHeartbeatItems(items: readonly BackgroundWorkItemLike[]): number {
  return items.filter((item) => !isHeartbeatItem(item)).length;
}

// `runningCount` already excludes heartbeats when the daemon splits it out. When it is absent
// but `heartbeatCount` is present, subtract the heartbeats from the total. Older daemons send
// neither, so the total is all there is.
export function nonHeartbeatCountFromSummary(
  summary: BackgroundWorkSummaryLike | null | undefined,
): number {
  if (summary === null || summary === undefined) {
    return 0;
  }
  if (typeof summary.runningCount === "number") {
    return Math.max(0, summary.runningCount);
  }
  return Math.max(0, summary.count - (summary.heartbeatCount ?? 0));
}

export class BackgroundWorkTracker {
  private readonly counts = new Map<string, number>();

  applyUpdate(update: BackgroundWorkUpdateLike): boolean {
    return this.setCount(update.agentId, countNonHeartbeatItems(update.items));
  }

  // `skipDrops` mirrors `HoldTracker.reconcile`: when a push landed while the snapshot was being
  // fetched, the snapshot may predate it. Dropping absent agents is then unsafe, and counts are
  // only ever raised to the snapshot value, never lowered below a fresher push.
  reconcile(
    snapshot: ReadonlyMap<string, number>,
    skipDrops = false,
  ): boolean {
    let changed = false;
    if (!skipDrops) {
      for (const agentId of [...this.counts.keys()]) {
        if (!snapshot.has(agentId)) {
          this.counts.delete(agentId);
          changed = true;
        }
      }
    }
    for (const [agentId, count] of snapshot) {
      const next = skipDrops ? Math.max(this.counts.get(agentId) ?? 0, count) : count;
      if (this.setCount(agentId, next)) {
        changed = true;
      }
    }
    return changed;
  }

  remove(agentId: string): boolean {
    return this.counts.delete(agentId);
  }

  clear(): void {
    this.counts.clear();
  }

  countFor(agentId: string): number {
    return this.counts.get(agentId) ?? 0;
  }

  get totalCount(): number {
    let total = 0;
    for (const count of this.counts.values()) {
      total += count;
    }
    return total;
  }

  get holding(): boolean {
    return this.totalCount > 0;
  }

  agentIds(): string[] {
    return [...this.counts.keys()];
  }

  private setCount(agentId: string, count: number): boolean {
    const normalized = Math.max(0, count);
    if (normalized === 0) {
      return this.counts.delete(agentId);
    }
    if (this.counts.get(agentId) === normalized) {
      return false;
    }
    this.counts.set(agentId, normalized);
    return true;
  }
}
