import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sortIssues } from "./sort.js";
import type { IssueSummary } from "./types.js";

function issue(overrides: Partial<IssueSummary>): IssueSummary {
  return {
    provider: "linear",
    id: "id",
    identifier: "ENG-1",
    title: "Title",
    url: "https://linear.app/acme/issue/ENG-1",
    branchName: "me/eng-1",
    priority: 0,
    priorityLabel: "No priority",
    dueDate: null,
    updatedAt: "2026-03-01T00:00:00.000Z",
    createdAt: "2026-03-01T00:00:00.000Z",
    state: { id: "s", name: "Todo", type: "unstarted", color: "", position: 1 },
    container: { id: "t", key: "ENG", name: "Engineering" },
    assignees: [],
    project: null,
    period: null,
    labels: [],
    linkedPrs: [],
    canChangeState: true,
    canAssign: true,
    ...overrides,
  };
}

describe("sortIssues across merged pages", () => {
  // Each page is sorted only by Linear's own order, so the merged list must be sorted again.
  const pageOne = [
    issue({ id: "low", priority: 4 }),
    issue({ id: "none", priority: 0 }),
  ];
  const pageTwo = [
    issue({ id: "urgent", priority: 1 }),
    issue({ id: "high", priority: 2 }),
  ];

  it("orders priority across pages with no-priority issues last", () => {
    assert.deepEqual(
      sortIssues([...pageOne, ...pageTwo], "priority").map((entry) => entry.id),
      ["urgent", "high", "low", "none"],
    );
  });

  it("orders due dates across pages with missing dates last", () => {
    const dated = [
      issue({ id: "late", dueDate: "2027-02-01" }),
      issue({ id: "none", dueDate: null }),
      issue({ id: "soon", dueDate: "2027-01-05" }),
    ];
    assert.deepEqual(
      sortIssues(dated, "due").map((entry) => entry.id),
      ["soon", "late", "none"],
    );
  });

  it("keeps Linear's order for updated and created sorts", () => {
    const merged = [...pageOne, ...pageTwo];
    assert.deepEqual(
      sortIssues(merged, "updated").map((entry) => entry.id),
      ["low", "none", "urgent", "high"],
    );
  });
});
