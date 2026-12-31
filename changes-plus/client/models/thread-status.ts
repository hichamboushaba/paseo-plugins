import type { ThreadView } from "../../shared/contracts.js";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export function threadStatus(thread: ThreadView): { label: string; tone: StatusTone } {
  switch (thread.agentStatus) {
    case "needs_approval":
      return { label: "Needs approval", tone: "warning" };
    case "error":
      return { label: "Failed", tone: "danger" };
    case "running":
      return { label: "Running", tone: "info" };
    case "missing":
      return { label: "Agent missing", tone: "danger" };
    case "idle":
      return thread.status === "resolved"
        ? { label: "Resolved", tone: "success" }
        : { label: "Open", tone: "neutral" };
  }
}

/** The most urgent state among open threads, or null when none needs a look. */
export function threadsAttention(threads: ThreadView[]): { label: string; tone: StatusTone } | null {
  const open = threads.filter((thread) => thread.status === "open");
  const urgent =
    open.find((thread) => thread.agentStatus === "needs_approval") ??
    open.find((thread) => thread.agentStatus === "error") ??
    open.find((thread) => thread.agentStatus === "running");
  return urgent === undefined ? null : threadStatus(urgent);
}
