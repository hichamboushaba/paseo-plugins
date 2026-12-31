import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { CatalogLabel, IssuePerson, IssueState, IssueSummary, ProjectGitInfo } from "../shared/types.js";
import {
  assigneeOptions,
  availableCheckoutModes,
  buildWorkspaceCreateInput,
  computeStatusTabs,
  cycleLabel,
  dedupeCatalogLabels,
  defaultCheckoutMode,
  defaultModelId,
  dueDateTone,
  filterIssuesByStatusTab,
  filtersForTeam,
  formatDueDate,
  formatRelativeTime,
  groupIssuesByState,
  launchSummary,
  partitionPickerOptions,
  placeAnchoredPopover,
  relationLabel,
  resolveProfile,
  type AgentProfile,
  type LaunchTarget,
  type WorkspaceCreateInput,
} from "./helpers.js";

const TODO: IssueState = { id: "s-todo", name: "Todo", type: "unstarted", color: "", position: 1 };
const PROGRESS: IssueState = { id: "s-prog", name: "In Progress", type: "started", color: "", position: 2 };
const REVIEW: IssueState = { id: "s-rev", name: "In Review", type: "started", color: "", position: 3 };
const DONE: IssueState = { id: "s-done", name: "Done", type: "completed", color: "", position: 0 };

function issue(identifier: string, state: IssueState): IssueSummary {
  return {
    id: `id-${identifier}`,
    identifier,
    title: `Title ${identifier}`,
    url: `https://linear.app/acme/issue/${identifier}`,
    branchName: `me/${identifier.toLowerCase()}`,
    priority: 0,
    priorityLabel: "No priority",
    dueDate: null,
    updatedAt: "2026-03-01T00:00:00.000Z",
    createdAt: "2026-03-01T00:00:00.000Z",
    state,
    team: { id: "t", key: "ENG", name: "Engineering" },
    assignee: null,
    project: null,
    cycle: null,
    labels: [],
    linkedPrs: [],
  };
}

describe("partitionPickerOptions", () => {
  const any = { value: "any", label: "Any" };
  const bug = { value: "bug", label: "Bug" };
  const crash = { value: "crash", label: "Crash", detail: "Mobile" };
  const options = [any, bug, crash];

  it("moves the selected option out of the list and above it", () => {
    assert.deepEqual(partitionPickerOptions(options, "crash", { pinSelected: true, clearValue: "any", query: " " }), {
      pinned: crash,
      items: [any, bug],
    });
  });

  it("does not pin the clear value or a value without an option", () => {
    for (const value of ["any", "deleted"]) {
      assert.deepEqual(partitionPickerOptions(options, value, { pinSelected: true, clearValue: "any", query: "" }), {
        pinned: null,
        items: options,
      });
    }
  });

  it("pins an empty value when nothing clears the picker", () => {
    const fallback = { value: "", label: "Provider default" };
    assert.deepEqual(partitionPickerOptions([bug, fallback], "", { pinSelected: true, query: "" }), {
      pinned: fallback,
      items: [bug],
    });
  });

  it("keeps the order when pinning is off", () => {
    assert.deepEqual(partitionPickerOptions(options, "crash", { pinSelected: false, query: "" }), {
      pinned: null,
      items: options,
    });
  });

  it("searches labels and details, and keeps the selected option among the matches", () => {
    const search = (query: string) =>
      partitionPickerOptions(options, "crash", { pinSelected: true, clearValue: "any", query });
    assert.deepEqual(search(" MOBILE "), { pinned: null, items: [crash] });
    assert.deepEqual(search("bug"), { pinned: null, items: [bug] });
    assert.deepEqual(search("zzz"), { pinned: null, items: [] });
  });
});

describe("groupIssuesByState", () => {
  it("orders columns by state type, then position, and keeps issue order", () => {
    const groups = groupIssuesByState([
      issue("ENG-1", DONE),
      issue("ENG-2", REVIEW),
      issue("ENG-3", PROGRESS),
      issue("ENG-4", TODO),
      issue("ENG-5", PROGRESS),
    ]);
    assert.deepEqual(
      groups.map((group) => [group.state.name, group.count, group.issues.map((entry) => entry.identifier)]),
      [
        ["Todo", 1, ["ENG-4"]],
        ["In Progress", 2, ["ENG-3", "ENG-5"]],
        ["In Review", 1, ["ENG-2"]],
        ["Done", 1, ["ENG-1"]],
      ],
    );
  });

  it("orders states with the same type and position by name", () => {
    const beta = { ...PROGRESS, id: "b", name: "Beta" };
    const alpha = { ...PROGRESS, id: "a", name: "Alpha" };
    const names = groupIssuesByState([issue("ENG-1", beta), issue("ENG-2", alpha)]).map((group) => group.key);
    assert.deepEqual(names, ["Alpha", "Beta"]);
  });

  it("merges the same state name from different teams and keeps the earliest position", () => {
    const otherTeam = { ...PROGRESS, id: "s-other", position: 0 };
    const groups = groupIssuesByState([issue("ENG-1", PROGRESS), issue("OPS-1", otherTeam)]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0].count, 2);
    assert.equal(groups[0].state.position, 0);
  });
});

describe("status tabs", () => {
  const issues = [issue("ENG-1", DONE), issue("ENG-2", TODO), issue("ENG-3", TODO)];

  it("puts All first, then states in workflow order with counts", () => {
    assert.deepEqual(
      computeStatusTabs(issues).map((tab) => [tab.stateName, tab.label, tab.count]),
      [
        [null, "All", 3],
        ["Todo", "Todo", 2],
        ["Done", "Done", 1],
      ],
    );
  });

  it("returns only All when nothing is loaded", () => {
    assert.deepEqual(computeStatusTabs([]).map((tab) => tab.count), [0]);
  });

  it("filters by state name and returns everything for All", () => {
    assert.equal(filterIssuesByStatusTab(issues, null).length, 3);
    assert.deepEqual(
      filterIssuesByStatusTab(issues, "Todo").map((entry) => entry.identifier),
      ["ENG-2", "ENG-3"],
    );
  });
});

describe("labels", () => {
  it("prefers the cycle name over its number", () => {
    assert.equal(cycleLabel({ name: "Launch", number: 4 }), "Launch");
    assert.equal(cycleLabel({ name: null, number: 4 }), "Cycle 4");
  });

  it("names relations from this issue's side", () => {
    assert.equal(relationLabel({ type: "blocks", direction: "outgoing" }), "Blocks");
    assert.equal(relationLabel({ type: "blocks", direction: "incoming" }), "Blocked by");
    assert.equal(relationLabel({ type: "duplicate", direction: "outgoing" }), "Duplicate of");
    assert.equal(relationLabel({ type: "duplicate", direction: "incoming" }), "Duplicated by");
    assert.equal(relationLabel({ type: "related", direction: "incoming" }), "Related");
    assert.equal(relationLabel({ type: "similar", direction: "outgoing" }), "Similar");
  });
});

function catalogLabel(id: string, name: string, teamId: string | null, groupName: string | null = null): CatalogLabel {
  return { id, name, color: "#f00", teamId, groupName };
}

describe("dedupeCatalogLabels", () => {
  it("lists a label name that four teams each have once", () => {
    const kiwi = ["WOOPRD", "WOOSHIP", "WOOMOB", "APIWOO"].map((team, index) =>
      catalogLabel(`kiwi-${index}`, "Kiwi", `team-${team}`, "Teams (Temp)"),
    );
    const result = dedupeCatalogLabels(kiwi, null);
    assert.equal(result.length, 1);
    assert.equal(result[0].name, "Kiwi");
    assert.equal(result[0].groupName, "Teams (Temp)");
  });

  it("shows the chosen team's copy of a label over a workspace label of the same name", () => {
    const labels = [catalogLabel("workspace-kiwi", "Kiwi", null), catalogLabel("shipping-kiwi", "Kiwi", "t-ship", "Teams (Temp)")];
    assert.equal(dedupeCatalogLabels(labels, "t-ship")[0].id, "shipping-kiwi");
  });

  it("hides another team's labels and lists team labels before workspace labels, alphabetically", () => {
    const labels = [
      catalogLabel("zeta", "Zeta", null),
      catalogLabel("other", "Other", "t-other"),
      catalogLabel("beta", "Beta", "t-ship"),
      catalogLabel("alpha", "Alpha", "t-ship"),
      catalogLabel("gamma", "Gamma", null),
    ];
    assert.deepEqual(
      dedupeCatalogLabels(labels, "t-ship").map((label) => label.name),
      ["Alpha", "Beta", "Gamma", "Zeta"],
    );
  });
});

describe("filtersForTeam", () => {
  const catalog = [catalogLabel("ws", "Bug", null), catalogLabel("ship-bug", "Bug", "t-ship")];

  it("drops a specific cycle and another team's label", () => {
    assert.deepEqual(filtersForTeam("t2", { cycle: "cycle:c1", labelId: "ship-bug" }, [catalogLabel("ship-bug", "Bug", "t1")]), {
      teamId: "t2",
      cycle: "any",
      labelId: null,
    });
  });

  it("keeps a relative cycle and a workspace label", () => {
    assert.deepEqual(filtersForTeam("t2", { cycle: "current", labelId: "ws" }, catalog), {
      teamId: "t2",
      cycle: "current",
      labelId: "ws",
    });
  });

  it("keeps a label that belongs to the chosen team", () => {
    assert.equal(filtersForTeam("t-ship", { cycle: "any", labelId: "ship-bug" }, catalog).labelId, "ship-bug");
  });

  it("drops a label whose team is not known yet when switching to a team", () => {
    assert.equal(filtersForTeam("t2", { cycle: "any", labelId: "l1" }, []).labelId, null);
  });

  it("drops a team's label that was only loaded for another team when switching to Any", () => {
    const loaded = [catalogLabel("l1", "Bug", "t1")];
    assert.equal(filtersForTeam(null, { cycle: "any", labelId: "l1" }, [], loaded).labelId, null);
  });

  it("keeps a workspace label when switching to Any", () => {
    assert.equal(filtersForTeam(null, { cycle: "any", labelId: "ws" }, catalog).labelId, "ws");
  });

  it("keeps a member team's label when switching to Any, because it is in the catalog", () => {
    assert.equal(filtersForTeam(null, { cycle: "any", labelId: "ship-bug" }, catalog).labelId, "ship-bug");
  });

  it("keeps a label name when switching to a team that has a copy of it", () => {
    const labels = [catalogLabel("woosh-kiwi", "Kiwi", "t-ship"), catalogLabel("apiwoo-kiwi", "Other", "t-api")];
    const loaded = [catalogLabel("woomob-kiwi", "Kiwi", "t-mob")];
    assert.equal(filtersForTeam("t-ship", { cycle: "any", labelId: "name:Kiwi" }, labels, loaded).labelId, "name:Kiwi");
  });

  it("keeps a label name when switching to Any", () => {
    const loaded = [catalogLabel("woomob-kiwi", "Kiwi", "t-mob")];
    assert.equal(filtersForTeam(null, { cycle: "any", labelId: "name:Kiwi" }, [], loaded).labelId, "name:Kiwi");
  });

  it("drops a label name that exists only in a team other than the chosen one", () => {
    const loaded = [catalogLabel("mob-backlog", "kiwi-backlog", "t-mob")];
    assert.equal(filtersForTeam("t-api", { cycle: "any", labelId: "name:kiwi-backlog" }, catalog, loaded).labelId, null);
  });
});

describe("assigneeOptions", () => {
  const ana: IssuePerson = { id: "ana", name: "Ana Perez", displayName: "ana" };
  const me: IssuePerson = { id: "me", name: "Maya Ross", displayName: "maya" };
  const sam: IssuePerson = { id: "sam", name: "Sam", displayName: "Sam" };

  it("lists the viewer once, then Unassigned, then the other members", () => {
    assert.deepEqual(assigneeOptions(me, [ana, me, sam], me), [
      { value: "me", label: "maya", detail: "You" },
      { value: "", label: "Unassigned" },
      { value: "ana", label: "ana", detail: "Ana Perez" },
      { value: "sam", label: "Sam", detail: undefined },
    ]);
  });

  it("adds an assignee who is not in the member list", () => {
    assert.deepEqual(
      assigneeOptions(null, [ana], sam).map((option) => option.value),
      ["", "ana", "sam"],
    );
  });
});

describe("dates", () => {
  const now = new Date(2026, 2, 15, 12, 0, 0);
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const minute = 60_000;

  it("formats relative times", () => {
    assert.equal(formatRelativeTime(ago(10_000), now), "just now");
    assert.equal(formatRelativeTime(ago(-5 * minute), now), "just now");
    assert.equal(formatRelativeTime(ago(5 * minute), now), "5m ago");
    assert.equal(formatRelativeTime(ago(3 * 60 * minute), now), "3h ago");
    assert.equal(formatRelativeTime(ago(2 * 24 * 60 * minute), now), "2d ago");
  });

  it("falls back to a date after 30 days, with the year when it differs", () => {
    assert.equal(formatRelativeTime(new Date(2026, 0, 4, 12).toISOString(), now), "Jan 4");
    assert.equal(formatRelativeTime(new Date(2025, 10, 4, 12).toISOString(), now), "Nov 4, 2025");
  });

  it("returns an empty string for an unreadable time", () => {
    assert.equal(formatRelativeTime("nope", now), "");
  });

  it("tones due dates by calendar day", () => {
    assert.equal(dueDateTone("2026-03-14", now), "danger");
    assert.equal(dueDateTone("2026-03-15", now), "warning");
    assert.equal(dueDateTone("2026-03-18", now), "warning");
    assert.equal(dueDateTone("2026-03-19", now), "muted");
    assert.equal(dueDateTone("someday", now), "muted");
  });

  it("does not call a date overdue late on the day itself", () => {
    assert.equal(dueDateTone("2026-03-15", new Date(2026, 2, 15, 23, 59)), "warning");
  });

  it("formats due dates", () => {
    assert.equal(formatDueDate("2026-03-15", now), "Today");
    assert.equal(formatDueDate("2026-03-16", now), "Tomorrow");
    assert.equal(formatDueDate("2026-03-14", now), "Yesterday");
    assert.equal(formatDueDate("2026-04-02", now), "Apr 2");
    assert.equal(formatDueDate("2027-04-02", now), "Apr 2, 2027");
    assert.equal(formatDueDate("someday", now), "someday");
  });
});

describe("checkout modes", () => {
  const plain: ProjectGitInfo = {
    isGitRepo: true,
    defaultBranch: "main",
    branches: ["main"],
    originRepo: "acme/shop",
    issueBranchLocal: false,
    issueBranchOrigin: false,
    matchedPr: null,
  };
  const pr = { id: "p", title: "PR", url: "", number: 42, repo: "acme/shop", status: "open" };

  it("offers only a new branch in a plain repository", () => {
    assert.deepEqual(availableCheckoutModes(plain), ["new"]);
    assert.equal(defaultCheckoutMode("implement", plain), "new");
    assert.equal(defaultCheckoutMode("review", plain), "new");
  });

  it("reviews the pull request and implements on the existing branch", () => {
    const both = { ...plain, matchedPr: pr, issueBranchOrigin: true };
    assert.deepEqual(availableCheckoutModes(both), ["pr", "branch", "new"]);
    assert.equal(defaultCheckoutMode("review", both), "pr");
    assert.equal(defaultCheckoutMode("implement", both), "branch");
  });

  it("reviews the issue branch when there is no pull request", () => {
    assert.equal(defaultCheckoutMode("review", { ...plain, issueBranchLocal: true }), "branch");
  });

  it("does not check out a pull request for Implement by itself", () => {
    assert.equal(defaultCheckoutMode("implement", { ...plain, matchedPr: pr }), "new");
  });

  it("ignores a matched pull request without a number", () => {
    assert.deepEqual(availableCheckoutModes({ ...plain, matchedPr: { ...pr, number: null } }), ["new"]);
  });
});

describe("agent defaults", () => {
  const profiles: AgentProfile[] = [
    { id: "a", name: "A", provider: "claude" },
    { id: "b", name: "B", provider: "codex" },
  ];

  it("takes the first candidate that still exists, then the first profile", () => {
    assert.equal(resolveProfile(profiles, [null, "gone", "b", "a"])?.id, "b");
    assert.equal(resolveProfile(profiles, [null, undefined])?.id, "a");
    assert.equal(resolveProfile([], ["a"]), null);
  });

  it("picks the flagged model, then the first", () => {
    assert.equal(defaultModelId([{ id: "x" }, { id: "y", isDefault: true }]), "y");
    assert.equal(defaultModelId([{ id: "x" }, { id: "y" }]), "x");
    assert.equal(defaultModelId([]), null);
  });
});

describe("launchSummary", () => {
  const summary = (target: LaunchTarget, workspaceName?: string) =>
    launchSummary({ projectName: "mobile-ios", target, workspaceName, agentName: "Worker" });

  it("names where the agent works", () => {
    assert.equal(summary({ kind: "pr", number: 1408 }), "mobile-ios · PR #1408 · Worker");
    assert.equal(summary({ kind: "branch", branchName: "eng-1" }), "mobile-ios · eng-1 · Worker");
    assert.equal(
      summary({ kind: "new-branch", branchName: "eng-1", baseBranch: "main" }),
      "mobile-ios · new branch eng-1 · Worker",
    );
    assert.equal(summary({ kind: "directory" }), "mobile-ios · project folder · Worker");
    assert.equal(summary({ kind: "workspace", workspaceId: "w1" }, "Orders"), "mobile-ios · Orders · Worker");
  });
});

describe("buildWorkspaceCreateInput", () => {
  const base: WorkspaceCreateInput = {
    action: "implement",
    issue: { id: "i1", identifier: "ENG-1", title: "Fix cart", url: "https://linear.app/i/ENG-1" },
    project: { id: "p1", rootPath: "/repos/shop" },
    target: { kind: "directory" },
    agent: { kind: "manual", provider: "codex", model: "gpt", modeId: "", thinkingOptionId: "" },
    prompt: "Do it",
  };
  const metadata = {
    "issue-desk.issue": { id: "i1", identifier: "ENG-1", title: "Fix cart", url: "https://linear.app/i/ENG-1" },
  };

  function sourceFor(target: LaunchTarget) {
    const payload = buildWorkspaceCreateInput({ ...base, target });
    assert.equal(payload.kind, "create");
    return payload.kind === "create" ? payload.workspace.source : null;
  }

  it("checks out a pull request in a worktree", () => {
    assert.deepEqual(sourceFor({ kind: "pr", number: 42 }), {
      kind: "worktree",
      cwd: "/repos/shop",
      projectId: "p1",
      action: "checkout",
      checkoutSource: { kind: "change_request", forge: "github", number: 42 },
      githubPrNumber: 42,
    });
  });

  it("checks out an existing branch in a worktree", () => {
    assert.deepEqual(sourceFor({ kind: "branch", branchName: "me/eng-1" }), {
      kind: "worktree",
      cwd: "/repos/shop",
      projectId: "p1",
      action: "checkout",
      refName: "me/eng-1",
    });
  });

  it("branches off the chosen base", () => {
    assert.deepEqual(sourceFor({ kind: "new-branch", branchName: "me/eng-1", baseBranch: "develop" }), {
      kind: "worktree",
      cwd: "/repos/shop",
      projectId: "p1",
      action: "branch-off",
      branchName: "me/eng-1",
      baseBranch: "develop",
    });
  });

  it("leaves the base out when none is known", () => {
    const source = sourceFor({ kind: "new-branch", branchName: "me/eng-1", baseBranch: "" });
    assert.equal(source !== null && "baseBranch" in source, false);
  });

  it("opens the project folder", () => {
    assert.deepEqual(sourceFor({ kind: "directory" }), {
      kind: "directory",
      path: "/repos/shop",
      projectId: "p1",
    });
  });

  it("titles and stamps both the workspace and the agent", () => {
    const payload = buildWorkspaceCreateInput({ ...base, action: "review" });
    assert.equal(payload.kind, "create");
    if (payload.kind !== "create") return;
    assert.equal(payload.workspace.title, "Review ENG-1: Fix cart");
    assert.deepEqual(payload.workspace.metadata, metadata);
    assert.deepEqual(payload.agent, {
      config: { provider: "codex/gpt" },
      title: "Review ENG-1: Fix cart",
      prompt: "Do it",
      metadata,
    });
  });

  it("creates only an agent in an existing workspace", () => {
    const payload = buildWorkspaceCreateInput({ ...base, target: { kind: "workspace", workspaceId: "w1" } });
    assert.equal(payload.kind, "existing");
    assert.equal(payload.kind === "existing" && payload.workspaceId, "w1");
    assert.equal("workspace" in payload, false);
  });

  it("passes the manual mode and thinking option when set", () => {
    const { agent } = buildWorkspaceCreateInput({
      ...base,
      agent: { kind: "manual", provider: "claude", model: "opus", modeId: "plan", thinkingOptionId: "high" },
    });
    assert.deepEqual(agent.config, { provider: "claude/opus", modeId: "plan", thinkingOptionId: "high" });
  });

  it("keeps slashes in a manual model ID", () => {
    const { agent } = buildWorkspaceCreateInput({
      ...base,
      agent: { kind: "manual", provider: "opencode", model: "openai/gpt", modeId: "", thinkingOptionId: "" },
    });
    assert.equal(agent.config.provider, "opencode/openai/gpt");
  });

  it("copies every launch value from a profile", () => {
    const { agent } = buildWorkspaceCreateInput({
      ...base,
      agent: {
        kind: "profile",
        defaultModel: "ignored",
        profile: {
          id: "a",
          name: "Deep",
          provider: "claude",
          model: "opus",
          modeId: "plan",
          thinkingOptionId: "high",
          featureValues: { fast_mode: false },
          options: { effort: "max" },
          systemPrompt: "Be brief",
          notes: "not sent",
        },
      },
    });
    assert.deepEqual(agent.config, {
      provider: "claude/opus",
      modeId: "plan",
      thinkingOptionId: "high",
      featureValues: { fast_mode: false },
      options: { effort: "max" },
      systemPrompt: "Be brief",
    });
  });

  it("uses the provider's default model for a profile without one, and fails when there is none", () => {
    const profile: AgentProfile = { id: "a", name: "Plain", provider: "codex" };
    const { agent } = buildWorkspaceCreateInput({
      ...base,
      agent: { kind: "profile", profile, defaultModel: "gpt" },
    });
    assert.deepEqual(agent.config, { provider: "codex/gpt" });
    assert.throws(
      () => buildWorkspaceCreateInput({ ...base, agent: { kind: "profile", profile, defaultModel: null } }),
      /has no model/,
    );
  });
});

describe("placeAnchoredPopover", () => {
  const stage = { x: 0, y: 0, width: 1000, height: 800 };
  const size = { width: 300, maxHeight: 400 };

  it("goes below the anchor, aligned with its left edge", () => {
    assert.deepEqual(placeAnchoredPopover({ x: 100, y: 50, width: 80, height: 28 }, stage, size), {
      side: "below",
      left: 100,
      top: 84,
      width: 300,
      maxHeight: 400,
    });
  });

  it("stays inside the right edge", () => {
    assert.equal(placeAnchoredPopover({ x: 900, y: 50, width: 80, height: 28 }, stage, size).left, 688);
  });

  it("stays below with less height while there is enough room", () => {
    const placement = placeAnchoredPopover({ x: 100, y: 500, width: 80, height: 28 }, stage, size);
    assert.equal(placement.side, "below");
    assert.equal(placement.maxHeight, 254);
  });

  it("goes above, fixed at its bottom edge, when there is little room below", () => {
    assert.deepEqual(placeAnchoredPopover({ x: 100, y: 700, width: 80, height: 28 }, stage, size), {
      side: "above",
      left: 100,
      bottom: 106,
      width: 300,
      maxHeight: 400,
    });
  });

  it("narrows to fit a narrow stage", () => {
    const placement = placeAnchoredPopover({ x: 100, y: 50, width: 80, height: 28 }, { ...stage, width: 280 }, size);
    assert.equal(placement.width, 256);
    assert.equal(placement.left, 12);
  });

  it("measures from the stage's origin", () => {
    const placement = placeAnchoredPopover(
      { x: 300, y: 150, width: 80, height: 28 },
      { ...stage, x: 200, y: 100 },
      size,
    );
    assert.equal(placement.left, 100);
    assert.equal(placement.top, 84);
  });
});
