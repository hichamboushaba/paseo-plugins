import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LinearApiError,
  createComment,
  fetchCatalog,
  fetchIssueDetail,
  fetchIssues,
  fetchTeamFacets,
  parseGitHubPrUrl,
  transitionToInProgress,
  updateIssue,
  type IssueListFilters,
  type LinearOptions,
} from "./linear.js";

interface Call {
  query: string;
  variables: Record<string, any>;
}

/** Fake Linear endpoint: records every GraphQL call and answers with `respond`. */
function fakeLinear(respond: (call: Call) => unknown): { options: LinearOptions; calls: Call[] } {
  const calls: Call[] = [];
  const fetchStub = (async (_url: string | URL | Request, init?: RequestInit) => {
    const call = JSON.parse(String(init?.body)) as Call;
    calls.push(call);
    return new Response(JSON.stringify(respond(call)), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { options: { fetch: fetchStub, endpoint: "https://linear.test/graphql" }, calls };
}

function statusLinear(status: number): LinearOptions {
  return {
    fetch: (async () => new Response("", { status })) as typeof fetch,
    endpoint: "https://linear.test/graphql",
  };
}

const emptyIssues = { data: { issues: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } };

function filters(overrides: Partial<IssueListFilters> = {}): IssueListFilters {
  return {
    assigneeScope: "all",
    search: "",
    teamId: null,
    cycleFilter: "any",
    labelId: null,
    includeClosed: true,
    sortField: "updated",
    after: null,
    ...overrides,
  };
}

async function filterFor(overrides: Partial<IssueListFilters>): Promise<Record<string, unknown>> {
  const { options, calls } = fakeLinear(() => emptyIssues);
  await fetchIssues("lin_test_key", filters(overrides), options);
  return calls[0].variables.filter;
}

function rawIssue(overrides: Record<string, unknown> = {}) {
  return {
    id: "issue-1",
    identifier: "WOO-1234",
    title: "Checkout breaks on coupons",
    url: "https://linear.app/acme/issue/WOO-1234",
    branchName: "hicham/woo-1234-checkout-breaks",
    priority: 2,
    priorityLabel: "High",
    dueDate: null,
    updatedAt: "2026-12-01T10:00:00.000Z",
    createdAt: "2026-11-01T10:00:00.000Z",
    state: { id: "s-todo", name: "Todo", type: "unstarted", color: "#999999", position: 1 },
    team: { id: "team-woo", key: "WOO", name: "WooCommerce" },
    assignee: null,
    project: null,
    cycle: null,
    labels: { nodes: [] },
    attachments: { nodes: [] },
    ...overrides,
  };
}

describe("parseGitHubPrUrl", () => {
  it("parses a pull request URL and accepts trailing path segments", () => {
    assert.deepEqual(parseGitHubPrUrl("https://github.com/owner/repo/pull/123"), { repo: "owner/repo", number: 123 });
    assert.deepEqual(parseGitHubPrUrl("https://github.com/owner/repo/pull/123/files"), {
      repo: "owner/repo",
      number: 123,
    });
  });

  it("returns null for URLs that are not pull requests", () => {
    assert.equal(parseGitHubPrUrl("https://github.com/owner/repo/issues/123"), null);
    assert.equal(parseGitHubPrUrl("https://linear.app/acme/issue/WOO-1"), null);
  });
});

describe("fetchIssues filter construction", () => {
  it("limits to the viewer's issues for mine scope", async () => {
    const filter = await filterFor({ assigneeScope: "mine" });
    assert.deepEqual(filter.assignee, { isMe: { eq: true } });
  });

  it("adds no assignee clause for all scope", async () => {
    const filter = await filterFor({ assigneeScope: "all" });
    assert.equal("assignee" in filter, false);
  });

  it("selects unassigned issues for unassigned scope", async () => {
    const filter = await filterFor({ assigneeScope: "unassigned" });
    assert.deepEqual(filter.assignee, { null: true });
  });

  it("excludes completed, canceled, and duplicate issues unless closed issues are shown", async () => {
    assert.deepEqual((await filterFor({ includeClosed: false })).state, {
      type: { nin: ["completed", "canceled", "duplicate"] },
    });
    assert.equal("state" in (await filterFor({ includeClosed: true })), false);
  });

  it("accepts duplicate state types and normalizes unknown Linear state types", async () => {
    const nodes = [
      rawIssue({ id: "dup", state: { id: "s-d", name: "Duplicate", type: "duplicate", color: "#999", position: 9 } }),
      rawIssue({ id: "future", state: { id: "s-f", name: "Paused", type: "paused", color: "#999", position: 10 } }),
    ];
    const { options } = fakeLinear(() => ({
      data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } },
    }));
    const result = await fetchIssues("lin_test_key", filters({ includeClosed: true }), options);
    assert.equal(result.issues[0].state.type, "duplicate");
    assert.equal(result.issues[1].state.type, "unstarted");
  });

  it("maps current, next, previous, none, and specific cycles", async () => {
    assert.deepEqual((await filterFor({ cycleFilter: "current" })).cycle, { isActive: { eq: true } });
    assert.deepEqual((await filterFor({ cycleFilter: "next" })).cycle, { isNext: { eq: true } });
    assert.deepEqual((await filterFor({ cycleFilter: "previous" })).cycle, { isPrevious: { eq: true } });
    assert.deepEqual((await filterFor({ cycleFilter: "none" })).cycle, { null: true });
    assert.deepEqual((await filterFor({ cycleFilter: "cycle:cyc-42" })).cycle, { id: { eq: "cyc-42" } });
    assert.equal("cycle" in (await filterFor({ cycleFilter: "any" })), false);
  });

  it("filters by team and label", async () => {
    const filter = await filterFor({ teamId: "team-woo", labelId: "label-bug" });
    assert.deepEqual(filter.team, { id: { eq: "team-woo" } });
    assert.deepEqual(filter.labels, { some: { id: { eq: "label-bug" } } });
  });

  it("matches a label by name across teams when the filter names it", async () => {
    const filter = await filterFor({ labelId: "name:Kiwi" });
    assert.deepEqual(filter.labels, { some: { name: { eq: "Kiwi" } } });
  });

  it("matches a plain text search against title or description", async () => {
    const filter = await filterFor({ search: "  coupon  " });
    assert.deepEqual(filter.or, [
      { title: { containsIgnoreCase: "coupon" } },
      { description: { containsIgnoreCase: "coupon" } },
    ]);
  });

  it("finds an issue key by team key and number, ignoring the other filters", async () => {
    const filter = await filterFor({
      search: "woo-1234",
      assigneeScope: "mine",
      includeClosed: false,
      teamId: "team-eng",
    });
    assert.deepEqual(filter, {
      or: [
        { team: { key: { eqIgnoreCase: "woo" } }, number: { eq: 1234 } },
        { title: { containsIgnoreCase: "woo-1234" } },
        { description: { containsIgnoreCase: "woo-1234" } },
      ],
    });
  });

  it("still matches descriptions for text that only looks like an issue key", async () => {
    const filter = await filterFor({ search: "http-500" });
    assert.deepEqual(filter.or, [
      { team: { key: { eqIgnoreCase: "http" } }, number: { eq: 500 } },
      { title: { containsIgnoreCase: "http-500" } },
      { description: { containsIgnoreCase: "http-500" } },
    ]);
  });

  it("treats a number too large for Linear as plain text search", async () => {
    const filter = await filterFor({ search: "WOO-2147483648" });
    assert.deepEqual(filter.or, [
      { title: { containsIgnoreCase: "WOO-2147483648" } },
      { description: { containsIgnoreCase: "WOO-2147483648" } },
    ]);
  });

  it("orders by createdAt only when sorting by created", async () => {
    const { options, calls } = fakeLinear(() => emptyIssues);
    await fetchIssues("lin_test_key", filters({ sortField: "created" }), options);
    await fetchIssues("lin_test_key", filters({ sortField: "due" }), options);
    assert.equal(calls[0].variables.orderBy, "createdAt");
    assert.equal(calls[1].variables.orderBy, "updatedAt");
  });

  it("sorts the fetched page by priority with no-priority issues last", async () => {
    const nodes = [
      rawIssue({ id: "none", identifier: "WOO-1", priority: 0, priorityLabel: "No priority" }),
      rawIssue({ id: "low", identifier: "WOO-2", priority: 4, priorityLabel: "Low" }),
      rawIssue({ id: "urgent", identifier: "WOO-3", priority: 1, priorityLabel: "Urgent" }),
    ];
    const { options } = fakeLinear(() => ({
      data: { issues: { nodes, pageInfo: { hasNextPage: true, endCursor: "cursor-2" } } },
    }));
    const result = await fetchIssues("lin_test_key", filters({ sortField: "priority" }), options);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["urgent", "low", "none"],
    );
    assert.deepEqual({ hasNextPage: result.hasNextPage, endCursor: result.endCursor }, {
      hasNextPage: true,
      endCursor: "cursor-2",
    });
  });

  it("sorts the fetched page by due date with missing dates last", async () => {
    const nodes = [
      rawIssue({ id: "none", identifier: "WOO-1", dueDate: null }),
      rawIssue({ id: "late", identifier: "WOO-2", dueDate: "2027-02-01" }),
      rawIssue({ id: "soon", identifier: "WOO-3", dueDate: "2027-01-05" }),
    ];
    const { options } = fakeLinear(() => ({
      data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } },
    }));
    const result = await fetchIssues("lin_test_key", filters({ sortField: "due" }), options);
    assert.deepEqual(
      result.issues.map((issue) => issue.id),
      ["soon", "late", "none"],
    );
  });

  it("extracts linked GitHub pull requests", async () => {
    const nodes = [
      rawIssue({
        attachments: {
          nodes: [
            { id: "att-1", url: "https://github.com/acme/web/pull/42", title: "Fix coupons", metadata: { status: "open" } },
            { id: "att-2", url: "https://example.com/doc", title: "Doc", metadata: null },
          ],
        },
      }),
    ];
    const { options } = fakeLinear(() => ({
      data: { issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } },
    }));
    const [issue] = (await fetchIssues("lin_test_key", filters(), options)).issues;
    assert.deepEqual(issue.linkedPrs, [
      { id: "att-1", title: "Fix coupons", url: "https://github.com/acme/web/pull/42", number: 42, repo: "acme/web", status: "open" },
    ]);
  });

  it("reports a rejected API key with a clear message", async () => {
    await assert.rejects(
      fetchIssues("lin_bad", filters(), statusLinear(401)),
      (error: unknown) =>
        error instanceof LinearApiError && error.message === "Linear rejected the API key" && error.status === 401,
    );
  });

  it("reports a rate limit with a clear message", async () => {
    await assert.rejects(
      fetchIssues("lin_test_key", filters(), statusLinear(429)),
      (error: unknown) => error instanceof LinearApiError && error.message === "Linear rate limit reached",
    );
  });
});

describe("fetchIssueDetail", () => {
  it("normalizes relations, sorts comments oldest first, and keeps the parent and children", async () => {
    const detail = {
      ...rawIssue({
        description: "Coupons fail on the second order.",
        parent: {
          id: "parent-1",
          identifier: "WOO-1000",
          title: "Checkout epic",
          priorityLabel: "Medium",
          assignee: null,
          state: { id: "s-p", name: "In Progress", type: "started", color: "#f00", position: 2 },
        },
        children: {
          nodes: [
            {
              id: "child-1",
              identifier: "WOO-1235",
              title: "Log coupon errors",
              priorityLabel: "Low",
              assignee: { name: "Ana" },
              state: { id: "s-d", name: "Done", type: "completed", color: "#0f0", position: 5 },
            },
          ],
        },
        relations: {
          nodes: [
            {
              id: "rel-out",
              type: "blocks",
              relatedIssue: {
                id: "issue-9",
                identifier: "WOO-9",
                title: "Payment retry",
                priorityLabel: "High",
                assignee: null,
                state: { id: "s-t", name: "Todo", type: "unstarted", color: "#999", position: 1 },
              },
            },
          ],
        },
        inverseRelations: {
          nodes: [
            {
              id: "rel-in",
              type: "blocks",
              issue: {
                id: "issue-7",
                identifier: "WOO-7",
                title: "Cart totals",
                priorityLabel: "Urgent",
                assignee: null,
                state: { id: "s-b", name: "Backlog", type: "backlog", color: "#888", position: 0 },
              },
            },
          ],
        },
        attachments: {
          nodes: [{ id: "att-1", url: "https://github.com/acme/web/pull/42", title: "Fix coupons", metadata: { status: "merged" } }],
        },
        comments: {
          nodes: [
            { id: "c-2", body: "Second", createdAt: "2026-12-03T00:00:00.000Z", user: { name: "ana", displayName: "Ana" }, botActor: null },
            { id: "c-1", body: "First", createdAt: "2026-12-01T00:00:00.000Z", user: null, botActor: { name: "GitHub" } },
          ],
        },
      }),
    };
    const { options, calls } = fakeLinear(() => ({ data: { issue: detail } }));

    const result = await fetchIssueDetail("lin_test_key", "WOO-1234", options);

    assert.equal(calls[0].variables.id, "WOO-1234");
    assert.equal(result.description, "Coupons fail on the second order.");
    assert.equal(result.parent?.identifier, "WOO-1000");
    assert.equal(result.parent?.stateName, "In Progress");
    assert.equal(result.children[0].assigneeName, "Ana");
    assert.deepEqual(
      result.relations.map((rel) => [rel.direction, rel.issue.identifier]),
      [
        ["outgoing", "WOO-9"],
        ["incoming", "WOO-7"],
      ],
    );
    assert.deepEqual(
      result.comments.map((comment) => [comment.authorName, comment.body]),
      [
        ["GitHub", "First"],
        ["Ana", "Second"],
      ],
    );
    assert.equal(result.linkedPrs[0].status, "merged");
  });

  it("fails with a clear error when the issue does not exist", async () => {
    const { options } = fakeLinear(() => ({ data: { issue: null } }));
    await assert.rejects(fetchIssueDetail("lin_test_key", "WOO-404", options), /Linear issue not found/);
  });
});

describe("createComment", () => {
  it("returns the saved comment with the author name", async () => {
    const { options, calls } = fakeLinear(() => ({
      data: {
        commentCreate: {
          success: true,
          comment: {
            id: "c-new",
            body: "Looking into it",
            createdAt: "2026-12-04T00:00:00.000Z",
            user: { name: "hicham", displayName: "Hicham" },
            botActor: null,
          },
        },
      },
    }));

    const comment = await createComment("lin_test_key", "issue-1", "Looking into it", options);

    assert.deepEqual(calls[0].variables.input, { issueId: "issue-1", body: "Looking into it" });
    assert.deepEqual(comment, {
      id: "c-new",
      body: "Looking into it",
      createdAt: "2026-12-04T00:00:00.000Z",
      authorName: "Hicham",
    });
  });
});

describe("transitionToInProgress", () => {
  function transitionLinear(opts: { currentType: string; states: Array<{ id: string; name: string; type: string; position: number }> }) {
    return fakeLinear((call) => {
      if (call.query.includes("issueUpdate")) {
        return { data: { issueUpdate: { success: true, issue: { id: "issue-1", state: { name: "In Progress" } } } } };
      }
      return {
        data: {
          issue: {
            id: "issue-1",
            state: { id: "s-cur", name: "Todo", type: opts.currentType },
            team: { states: { nodes: opts.states } },
          },
        },
      };
    });
  }

  it("leaves an issue alone when it is already started, completed, or canceled", async () => {
    const { options, calls } = transitionLinear({ currentType: "started", states: [] });
    const result = await transitionToInProgress("lin_test_key", "issue-1", options);

    assert.deepEqual(result, { changed: false, stateName: "Todo", warning: null });
    assert.equal(calls.some((call) => call.query.includes("issueUpdate")), false);
  });

  it("prefers the state named In Progress over other started states", async () => {
    const { options, calls } = transitionLinear({
      currentType: "unstarted",
      states: [
        { id: "s-review", name: "In Review", type: "started", position: 1 },
        { id: "s-progress", name: "in progress", type: "started", position: 3 },
      ],
    });

    const result = await transitionToInProgress("lin_test_key", "issue-1", options);

    assert.deepEqual(result, { changed: true, stateName: "in progress", warning: null });
    const update = calls.find((call) => call.query.includes("issueUpdate"));
    assert.equal(update?.variables.input.stateId, "s-progress");
  });

  it("falls back to the lowest-position started state when no state is named In Progress", async () => {
    const { options, calls } = transitionLinear({
      currentType: "backlog",
      states: [
        { id: "s-doing", name: "Doing", type: "started", position: 5 },
        { id: "s-review", name: "Review", type: "started", position: 2 },
      ],
    });

    const result = await transitionToInProgress("lin_test_key", "issue-1", options);

    assert.deepEqual(result, { changed: true, stateName: "Review", warning: null });
    assert.equal(calls.find((call) => call.query.includes("issueUpdate"))?.variables.input.stateId, "s-review");
  });

  it("warns instead of failing when the team has no started state", async () => {
    const { options } = transitionLinear({
      currentType: "unstarted",
      states: [{ id: "s-todo", name: "Todo", type: "unstarted", position: 0 }],
    });

    assert.deepEqual(await transitionToInProgress("lin_test_key", "issue-1", options), {
      changed: false,
      stateName: null,
      warning: "Team has no started workflow state",
    });
  });

  it("returns a warning instead of throwing when Linear refuses the write", async () => {
    const options: LinearOptions = {
      endpoint: "https://linear.test/graphql",
      fetch: (async (_url: string | URL | Request, init?: RequestInit) => {
        const call = JSON.parse(String(init?.body)) as Call;
        if (call.query.includes("issueUpdate")) return new Response("", { status: 403 });
        return new Response(
          JSON.stringify({
            data: {
              issue: {
                id: "issue-1",
                state: { id: "s-cur", name: "Todo", type: "unstarted" },
                team: {
                  states: { nodes: [{ id: "s-progress", name: "In Progress", type: "started", position: 1 }] },
                },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }) as typeof fetch,
    };

    assert.deepEqual(await transitionToInProgress("lin_test_key", "issue-1", options), {
      changed: false,
      stateName: null,
      warning: "Linear rejected the API key",
    });
  });
});

const noMorePages = { hasNextPage: false, endCursor: null };

function pageOf<T>(nodes: T[], endCursor: string | null = null) {
  return { nodes, pageInfo: endCursor ? { hasNextPage: true, endCursor } : noMorePages };
}

function catalogCycle(id: string, number: number) {
  return { id, number, name: null, isActive: true, isNext: false, isPrevious: false, startsAt: null, endsAt: null };
}

function memberTeam(id: string, key: string, name: string, cycles: ReturnType<typeof catalogCycle>[] = []) {
  return { team: { id, key, name, cycles: pageOf(cycles) } };
}

function callsFor(calls: Call[], operation: string): Call[] {
  return calls.filter((call) => call.query.includes(operation));
}

describe("fetchCatalog", () => {
  it("reads every team page and lists member teams first, each group sorted by name", async () => {
    const { options, calls } = fakeLinear((call) => {
      if (call.query.includes("IssueDeskCatalogViewer")) {
        return {
          data: {
            viewer: {
              id: "u-1",
              name: "hicham",
              displayName: "Hicham",
              teamMemberships: pageOf([memberTeam("t-b", "BBB", "Beta", [catalogCycle("c-b", 2)]), memberTeam("t-a", "AAA", "Alpha")]),
            },
          },
        };
      }
      if (call.query.includes("IssueDeskCatalogTeams")) {
        return call.variables.after === null
          ? { data: { teams: pageOf([{ id: "t-z", key: "ZZZ", name: "Zeta" }, { id: "t-b", key: "BBB", name: "Beta" }], "p2") } }
          : { data: { teams: pageOf([{ id: "t-g", key: "GGG", name: "Gamma" }, { id: "t-a", key: "AAA", name: "Alpha" }]) } };
      }
      return { data: { issueLabels: pageOf([]) } };
    });

    const catalog = await fetchCatalog("lin_test_key", options);

    assert.deepEqual(
      catalog.teams.map((team) => [team.name, team.isMember]),
      [
        ["Alpha", true],
        ["Beta", true],
        ["Gamma", false],
        ["Zeta", false],
      ],
    );
    assert.deepEqual(
      callsFor(calls, "IssueDeskCatalogTeams").map((call) => call.variables.after),
      [null, "p2"],
    );
    assert.deepEqual(catalog.cycles, [{ ...catalogCycle("c-b", 2), teamId: "t-b", teamKey: "BBB" }]);
    assert.deepEqual(catalog.viewer, { id: "u-1", name: "hicham", displayName: "Hicham" });
  });

  it("lists a member team even when the paged team list leaves it out", async () => {
    const { options } = fakeLinear((call) => {
      if (call.query.includes("IssueDeskCatalogViewer")) {
        return { data: { viewer: { id: "u-1", name: "h", displayName: "H", teamMemberships: pageOf([memberTeam("t-d", "DDD", "Delta")]) } } };
      }
      if (call.query.includes("IssueDeskCatalogTeams")) {
        return { data: { teams: pageOf([{ id: "t-z", key: "ZZZ", name: "Zeta" }]) } };
      }
      return { data: { issueLabels: pageOf([]) } };
    });

    const catalog = await fetchCatalog("lin_test_key", options);

    assert.deepEqual(
      catalog.teams.map((team) => [team.name, team.isMember]),
      [
        ["Delta", true],
        ["Zeta", false],
      ],
    );
  });

  it("stops reading workspace labels at the page cap when Linear keeps reporting more", async () => {
    const { options, calls } = fakeLinear((call) => {
      if (call.query.includes("IssueDeskCatalogViewer")) {
        return { data: { viewer: { id: "u-1", name: "h", displayName: "H", teamMemberships: pageOf([]) } } };
      }
      if (call.query.includes("IssueDeskCatalogTeams")) return { data: { teams: pageOf([]) } };
      const n = callsFor(calls, "IssueDeskCatalogLabels").length;
      return { data: { issueLabels: pageOf([{ id: `l-${n}`, name: `Label ${n}`, color: "#000", team: null }], "more") } };
    });

    const catalog = await fetchCatalog("lin_test_key", options);

    assert.equal(callsFor(calls, "IssueDeskCatalogLabels").length, 12);
    assert.equal(catalog.labels.length, 12);
    assert.ok(catalog.labels.every((label) => label.teamId === null));
  });

  it("reads workspace labels and member-team labels, each once, with team and group context", async () => {
    const { options, calls } = fakeLinear((call) => {
      if (call.query.includes("IssueDeskCatalogViewer")) {
        return {
          data: {
            viewer: {
              id: "u-1",
              name: "h",
              displayName: "H",
              teamMemberships: pageOf([memberTeam("t-b", "BBB", "Beta"), memberTeam("t-a", "AAA", "Alpha")]),
            },
          },
        };
      }
      if (call.query.includes("IssueDeskCatalogTeams")) return { data: { teams: pageOf([]) } };
      if (call.query.includes("IssueDeskCatalogLabels")) {
        return {
          data: {
            issueLabels: pageOf([
              { id: "l-bug", name: "Bug", color: "#f00", team: null, parent: null },
              { id: "l-feat", name: "Feature", color: "#0f0", team: null, parent: { name: "Product" } },
            ]),
          },
        };
      }
      return {
        data: {
          issueLabels: pageOf([
            { id: "l-kiwi", name: "Kiwi", color: "#00f", team: { id: "t-b", key: "BBB" }, parent: { name: "Mobile" } },
            { id: "l-api", name: "API", color: "#ff0", team: { id: "t-a", key: "AAA" }, parent: null },
            { id: "l-bug", name: "Bug", color: "#f00", team: null, parent: null },
          ]),
        },
      };
    });

    const catalog = await fetchCatalog("lin_test_key", options);

    const [memberCall] = callsFor(calls, "IssueDeskMemberTeamLabels");
    assert.deepEqual(memberCall.variables, { teamIds: ["t-b", "t-a"], after: null });
    for (const call of callsFor(calls, "IssueDeskCatalogLabels").concat(callsFor(calls, "IssueDeskMemberTeamLabels"))) {
      assert.ok(call.query.includes("isGroup: { eq: false }"), "label queries should leave out label groups");
    }
    assert.deepEqual(catalog.labels, [
      { id: "l-api", name: "API", color: "#ff0", teamId: "t-a", teamKey: "AAA", groupName: null },
      { id: "l-bug", name: "Bug", color: "#f00", teamId: null, teamKey: null, groupName: null },
      { id: "l-feat", name: "Feature", color: "#0f0", teamId: null, teamKey: null, groupName: "Product" },
      { id: "l-kiwi", name: "Kiwi", color: "#00f", teamId: "t-b", teamKey: "BBB", groupName: "Mobile" },
    ]);
  });

  it("skips the member-team label query when the viewer belongs to no teams", async () => {
    const { options, calls } = fakeLinear((call) => {
      if (call.query.includes("IssueDeskCatalogViewer")) {
        return { data: { viewer: { id: "u-1", name: "h", displayName: "H", teamMemberships: pageOf([]) } } };
      }
      if (call.query.includes("IssueDeskCatalogTeams")) return { data: { teams: pageOf([]) } };
      return { data: { issueLabels: pageOf([]) } };
    });

    await fetchCatalog("lin_test_key", options);

    assert.equal(callsFor(calls, "IssueDeskMemberTeamLabels").length, 0);
  });
});

function facetState(id: string, name: string, type: string, position: number) {
  return { id, name, type, color: "#888888", position };
}

/** Answers the facets query with `team`, and every label query with no labels. */
function facetsLinear(team: unknown) {
  return fakeLinear((call) =>
    call.query.includes("IssueDeskTeamLabels") ? { data: { issueLabels: pageOf([]) } } : { data: { team } },
  );
}

describe("fetchTeamFacets", () => {
  it("reads the team's facets and every page of its labels, with team and group context, sorted by name", async () => {
    const { options, calls } = fakeLinear((call) => {
      if (call.query.includes("IssueDeskTeamFacets")) {
        return {
          data: {
            team: {
              id: "t-c",
              key: "CCC",
              cycles: pageOf([catalogCycle("c-1", 3)]),
              states: pageOf([]),
              members: pageOf([]),
            },
          },
        };
      }
      if (call.variables.after === "p2") {
        return {
          data: {
            issueLabels: pageOf([
              { id: "l-1", name: "API", color: "#0f0", team: { id: "t-c", key: "CCC" }, parent: { name: "Mobile" } },
            ]),
          },
        };
      }
      return {
        data: {
          issueLabels: pageOf(
            [{ id: "l-2", name: "Bug", color: "#f00", team: { id: "t-c", key: "CCC" }, parent: null }],
            "p2",
          ),
        },
      };
    });

    const facets = await fetchTeamFacets("lin_test_key", "t-c", options);

    assert.deepEqual(
      calls.map((call) => call.variables),
      [{ id: "t-c" }, { id: "t-c", after: null }, { id: "t-c", after: "p2" }],
    );
    const [facetsCall, firstLabelPage, secondLabelPage] = calls;
    assert.ok(facetsCall.query.includes("IssueDeskTeamFacets"));
    assert.ok(!facetsCall.query.includes("labels"), "the facets query should not select labels");
    for (const labelCall of [firstLabelPage, secondLabelPage]) {
      assert.ok(labelCall.query.includes("IssueDeskTeamLabels"));
      assert.ok(labelCall.query.includes("team: { id: { eq: $id } }"), "labels are scoped to the team id");
      assert.ok(labelCall.query.includes("isGroup: { eq: false }"), "labels leave out label groups");
    }
    assert.deepEqual(facets.cycles, [{ ...catalogCycle("c-1", 3), teamId: "t-c", teamKey: "CCC" }]);
    assert.deepEqual(facets.labels, [
      { id: "l-1", name: "API", color: "#0f0", teamId: "t-c", teamKey: "CCC", groupName: "Mobile" },
      { id: "l-2", name: "Bug", color: "#f00", teamId: "t-c", teamKey: "CCC", groupName: null },
    ]);
  });

  it("sorts states in workflow order, then by position, then by name, and normalizes unknown types", async () => {
    const { options } = facetsLinear({
      id: "t-c",
      key: "CCC",
      cycles: pageOf([]),
      states: pageOf([
        facetState("s-done", "Done", "completed", 3),
        facetState("s-prog", "In Progress", "started", 1),
        facetState("s-todo", "Todo", "unstarted", 0),
        facetState("s-triage", "Triage", "triage", 5),
        facetState("s-paused", "Paused", "paused", 0),
        facetState("s-review", "Review", "started", 1),
      ]),
      members: pageOf([]),
    });

    const facets = await fetchTeamFacets("lin_test_key", "t-c", options);

    assert.deepEqual(
      facets.states.map((state) => [state.name, state.type]),
      [
        ["Triage", "triage"],
        ["Paused", "unstarted"],
        ["Todo", "unstarted"],
        ["In Progress", "started"],
        ["Review", "started"],
        ["Done", "completed"],
      ],
    );
  });

  it("lists only active members once each, sorted by display name", async () => {
    const { options, calls } = facetsLinear({
      id: "t-c",
      key: "CCC",
      cycles: pageOf([]),
      states: pageOf([]),
      members: pageOf([
        { id: "u-z", name: "zed", displayName: "Zed", active: true },
        { id: "u-old", name: "old", displayName: "Former", active: false },
        { id: "u-a", name: "ana", displayName: "Ana", active: true },
        { id: "u-a", name: "ana", displayName: "Ana", active: true },
      ]),
    });

    const facets = await fetchTeamFacets("lin_test_key", "t-c", options);

    assert.ok(calls[0].query.includes("members(first: 100, filter: { active: { eq: true } })"));
    assert.deepEqual(facets.members, [
      { id: "u-a", name: "ana", displayName: "Ana" },
      { id: "u-z", name: "zed", displayName: "Zed" },
    ]);
  });

  it("reports a team that Linear does not return", async () => {
    const { options } = facetsLinear(null);
    await assert.rejects(fetchTeamFacets("lin_test_key", "t-missing", options), /Linear team not found/);
  });
});

describe("updateIssue", () => {
  const progressState = { id: "s-prog", name: "In Progress", type: "started", color: "#f2c94c", position: 2 };
  const ana = { id: "u-a", name: "ana", displayName: "Ana" };

  function updateLinear(issue: Record<string, unknown> | null, success = true) {
    return fakeLinear(() => ({ data: { issueUpdate: { success, issue } } }));
  }

  it("moves the issue to a new state and leaves the assignee alone", async () => {
    const { options, calls } = updateLinear({ id: "issue-1", state: progressState, assignee: null });

    const result = await updateIssue("lin_test_key", { issueId: "issue-1", stateId: "s-prog" }, options);

    assert.deepEqual(calls[0].variables, { id: "issue-1", input: { stateId: "s-prog" } });
    assert.deepEqual(result, { id: "issue-1", state: progressState, assignee: null });
  });

  it("assigns the issue to a user", async () => {
    const { options, calls } = updateLinear({ id: "issue-1", state: progressState, assignee: ana });

    const result = await updateIssue("lin_test_key", { issueId: "issue-1", assigneeId: "u-a" }, options);

    assert.deepEqual(calls[0].variables.input, { assigneeId: "u-a" });
    assert.deepEqual(result.assignee, ana);
  });

  it("unassigns the issue when the assignee is null", async () => {
    const { options, calls } = updateLinear({ id: "issue-1", state: progressState, assignee: null });

    const result = await updateIssue("lin_test_key", { issueId: "issue-1", assigneeId: null }, options);

    assert.deepEqual(calls[0].variables.input, { assigneeId: null });
    assert.equal(result.assignee, null);
  });

  it("sends the state and assignee together when both are given", async () => {
    const { options, calls } = updateLinear({ id: "issue-1", state: progressState, assignee: ana });

    await updateIssue("lin_test_key", { issueId: "issue-1", stateId: "s-prog", assigneeId: "u-a" }, options);

    assert.deepEqual(calls[0].variables.input, { stateId: "s-prog", assigneeId: "u-a" });
  });

  it("normalizes a state type this plugin does not know", async () => {
    const { options } = updateLinear({
      id: "issue-1",
      state: { id: "s-x", name: "Paused", type: "paused", color: "#999", position: 4 },
      assignee: null,
    });

    const result = await updateIssue("lin_test_key", { issueId: "issue-1", stateId: "s-x" }, options);

    assert.equal(result.state.type, "unstarted");
  });

  it("throws when Linear reports the update did not succeed", async () => {
    const { options } = updateLinear(null, false);

    await assert.rejects(
      updateIssue("lin_test_key", { issueId: "issue-1", stateId: "s-prog" }, options),
      (error: unknown) => error instanceof LinearApiError && error.message === "Linear did not update the issue",
    );
  });

  it("throws a LinearApiError when Linear rejects the key with 403", async () => {
    await assert.rejects(
      updateIssue("lin_test_key", { issueId: "issue-1", assigneeId: null }, statusLinear(403)),
      (error: unknown) => error instanceof LinearApiError && error.status === 403,
    );
  });
});
