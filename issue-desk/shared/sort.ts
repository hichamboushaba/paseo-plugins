import type { IssueSummary, SortField } from "./types.js";

function priorityRank(priority: number): number {
  // Linear: 1 urgent, 2 high, 3 medium, 4 low, 0 no priority (last).
  return priority === 0 ? 5 : priority;
}

/**
 * Linear only orders by createdAt/updatedAt, so priority and due date are sorted here.
 * Call it on every merged page, or the order breaks at each page boundary.
 */
export function sortIssues(issues: readonly IssueSummary[], sortField: SortField): IssueSummary[] {
  if (sortField === "priority") {
    return [...issues].sort(
      (a, b) =>
        priorityRank(a.priority) - priorityRank(b.priority) || b.updatedAt.localeCompare(a.updatedAt),
    );
  }
  if (sortField === "due") {
    return [...issues].sort((a, b) => {
      if (a.dueDate === b.dueDate) return 0;
      if (a.dueDate === null) return 1;
      if (b.dueDate === null) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    });
  }
  return [...issues];
}
