import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildGitHubSearchQuery,
  createGitHubProvider,
  GITHUB_PICKER_STATES,
  GitHubApiError,
  parseGitHubIssueLookup,
  resolveGitHubRepos,
  sanitizeSearchText,
  suggestGitHubBranchName,
  toGitHubState,
  type GitHubOptions,
} from "./github.js";
import type { IssueListFilters, ProviderRequestContext } from "./types.js";

interface Call {
  query: string;
  variables: Record<string, any>;
}

function fakeGitHub(
  respond: (call: Call) => { body: unknown; status?: number; headers?: Record<string, string> },
): { options: GitHubOptions; calls: Call[] } {
  const calls: Call[] = [];
  const fetchStub = (async (_url: string | URL | Request, init?: RequestInit) => {
    const call = JSON.parse(String(init?.body)) as Call;
    calls.push(call);
    const { body, status = 200, headers = {} } = respond(call);
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  }) as typeof fetch;
  return { options: { fetch: fetchStub, endpoint: "https://github.test/graphql" }, calls };
}

function filters(overrides: Partial<IssueListFilters> = {}): IssueListFilters {
  return {
    assigneeScope: "all",
    search: "",
    containerId: null,
    periodFilter: "any",
    labelName: null,
    includeClosed: false,
    sortField: "updated",
    after: null,
    ...overrides,
  };
}

function rawGitHubIssue(overrides: Record<string, unknown> = {}) {
  return {
    __typename: "Issue",
    id: "I_kwDO1",
    number: 42,
    title: "Fix checkout crash",
    url: "https://github.com/acme/web/issues/42",
    state: "OPEN",
    stateReason: null,
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-12-01T10:00:00Z",
    viewerCanAssign: true,
    viewerCanClose: true,
    viewerCanReopen: true,
    repository: { nameWithOwner: "acme/web", name: "web" },
    assignedActors: {
      nodes: [
        { __typename: "User", id: "U_1", login: "alice", name: "Alice" },
        { __typename: "Bot", id: "BOT_1", login: "copilot-swe-agent" },
      ],
    },
    milestone: { id: "MI_1", title: "v2.0", dueOn: "2026-12-20T00:00:00Z" },
    labels: { nodes: [{ id: "L_1", name: "bug", color: "d73a4a" }] },
    linkedBranches: { nodes: [] },
    closedByPullRequestsReferences: {
      nodes: [
        {
          id: "PR_1",
          number: 99,
          title: "Fix crash",
          url: "https://github.com/acme/web/pull/99",
          state: "MERGED",
          repository: { nameWithOwner: "acme/web" },
        },
      ],
    },
    ...overrides,
  };
}

describe("GitHub helpers", () => {
  it("parses GitHub issue URLs, canonical owner/repo#N, and scoped #N", () => {
    assert.deepEqual(parseGitHubIssueLookup("https://github.com/acme/web/issues/42", null), {
      owner: "acme",
      name: "web",
      number: 42,
    });
    assert.deepEqual(parseGitHubIssueLookup("acme/web#42", null), { owner: "acme", name: "web", number: 42 });
    assert.deepEqual(parseGitHubIssueLookup("#42", "acme/web"), { owner: "acme", name: "web", number: 42 });
    assert.equal(parseGitHubIssueLookup("#42", null), null);
    assert.equal(parseGitHubIssueLookup("https://github.com/acme/web/pull/42", null), null);
  });

  it("strips scope-widening qualifiers from user search text", () => {
    assert.equal(sanitizeSearchText("repo:other/repo is:pr org:foo crash login"), "crash login");
  });

  it("builds a single search query with is:issue, ignores out-of-scope containerId, and returns null when no repos are in scope", () => {
    assert.equal(buildGitHubSearchQuery(filters(), []), null);

    // Out-of-scope containerId (for example after removing an extra repo) falls back to scopedRepos.
    const outOfScope = buildGitHubSearchQuery(filters({ containerId: "vercel/next.js" }), ["acme/web"]);
    assert.equal(outOfScope, "repo:acme/web is:issue is:open sort:updated-desc");

    const q = buildGitHubSearchQuery(
      filters({
        assigneeScope: "mine",
        labelName: "good first issue",
        periodFilter: "period:v2.0",
        search: "crash",
        sortField: "created",
      }),
      ["acme/web", "acme/api"],
    );
    assert.equal(
      q,
      'repo:acme/web repo:acme/api is:issue is:open assignee:@me label:"good first issue" milestone:"v2.0" crash sort:created-desc',
    );
  });

  it("maps GitHub state and stateReason onto IssueState and omits Duplicate from picker options", () => {
    assert.equal(toGitHubState("OPEN", null).id, "open");
    assert.equal(toGitHubState("CLOSED", "COMPLETED").id, "closed:completed");
    assert.equal(toGitHubState("CLOSED", "NOT_PLANNED").id, "closed:not_planned");
    assert.equal(toGitHubState("CLOSED", "DUPLICATE").id, "closed:duplicate");
    assert.deepEqual(
      GITHUB_PICKER_STATES.map((s) => s.id),
      ["open", "closed:completed", "closed:not_planned"],
    );
  });

  it("suggests clean branch names when no linked branch exists", () => {
    assert.equal(suggestGitHubBranchName(42, "Fix Login: Crash on Safari!"), "issue-42-fix-login-crash-on-safari");
  });
});

describe("resolveGitHubRepos", () => {
  it("follows renames, routes forks with disabled issues to parent, and warns on inaccessible repos", async () => {
    const { options } = fakeGitHub(() => ({
      body: {
        data: {
          r0: { nameWithOwner: "react/react", hasIssuesEnabled: true, isFork: false, isArchived: false, parent: null },
          r1: {
            nameWithOwner: "me/paseo",
            hasIssuesEnabled: false,
            isFork: true,
            isArchived: false,
            parent: { nameWithOwner: "getpaseo/paseo", hasIssuesEnabled: true, isArchived: false },
          },
          r2: null,
        },
        errors: [{ type: "NOT_FOUND", message: "Could not resolve to a Repository", path: ["r2"] }],
      },
    }));

    const result = await resolveGitHubRepos(
      "gho_token",
      [
        { repo: "facebook/react", isPaseoProject: true },
        { repo: "me/paseo", isPaseoProject: true },
        { repo: "acme/missing", isPaseoProject: false },
      ],
      options,
    );

    assert.deepEqual(
      result.repos.map((r) => [r.repo, r.isPaseoProject]),
      [
        ["getpaseo/paseo", true],
        ["react/react", true],
      ],
    );
    assert.equal(result.originToCanonical["facebook/react"], "react/react");
    assert.equal(result.originToCanonical["me/paseo"], "getpaseo/paseo");
    assert.match(result.warning ?? "", /acme\/missing/);
  });
});

describe("GitHub IssueProvider", () => {
  const ctx: ProviderRequestContext = {
    token: "gho_token",
    repos: [{ repo: "acme/web", isPaseoProject: true }],
  };

  it("fetches issues with repo#42 cardIdentifier, owner/repo#42 canonical identifier, bots, and merged PRs", async () => {
    const { options, calls } = fakeGitHub(() => ({
      body: {
        data: {
          search: {
            nodes: [rawGitHubIssue()],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    }));
    const provider = createGitHubProvider(options);
    const page = await provider.fetchIssues(filters(), ctx);

    assert.ok(calls[0].query.includes("includeClosedPrs: true"));
    assert.ok(calls[0].query.includes("stateReason(enableDuplicate: true)"));
    assert.equal(page.issues.length, 1);
    const [issue] = page.issues;
    assert.equal(issue.identifier, "acme/web#42");
    assert.equal(issue.cardIdentifier, "web#42");
    assert.equal(issue.dueDate, null);
    assert.equal(issue.period?.label, "v2.0 (due 2026-12-20)");
    assert.deepEqual(
      issue.assignees.map((a) => [a.displayName, Boolean(a.isBot)]),
      [
        ["alice", false],
        ["copilot-swe-agent", true],
      ],
    );
    assert.equal(issue.linkedPrs[0].status, "merged");
    assert.equal(issue.labels[0].color, "#d73a4a");
  });

  it("uses exact repository.issue lookup for canonical refs and falls back to search if not found", async () => {
    const { options, calls } = fakeGitHub((call) => {
      if (call.query.includes("IssueDeskGitHubIssueByNumber")) {
        return { body: { data: { repository: { issue: rawGitHubIssue({ number: 7 }) } } } };
      }
      return { body: { data: { search: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } };
    });
    const provider = createGitHubProvider(options);
    const page = await provider.fetchIssues(filters({ search: "acme/web#7" }), ctx);

    assert.equal(calls.length, 1);
    assert.equal(page.issues[0].identifier, "acme/web#7");
  });

  it("returns empty page without calling GitHub when no repositories are in scope", async () => {
    const { options, calls } = fakeGitHub(() => ({ body: { data: {} } }));
    const provider = createGitHubProvider(options);
    const page = await provider.fetchIssues(filters(), { token: "gho_token", repos: [] });

    assert.equal(calls.length, 0);
    assert.deepEqual(page.issues, []);
  });

  it("fetches detail with parent, subIssues, blockedBy/blocking, linkedBranch, and comment associations", async () => {
    const { options } = fakeGitHub(() => ({
      body: {
        data: {
          node: {
            ...rawGitHubIssue({
              linkedBranches: {
                nodes: [{ ref: { name: "fix/issue-42", repository: { nameWithOwner: "acme/web" } } }],
              },
            }),
            body: "Detailed body",
            parent: {
              id: "I_P",
              number: 10,
              title: "Parent epic",
              state: "OPEN",
              stateReason: null,
              repository: { nameWithOwner: "acme/web" },
              assignedActors: { nodes: [] },
            },
            subIssues: {
              nodes: [
                {
                  id: "I_C",
                  number: 43,
                  title: "Sub-task",
                  state: "CLOSED",
                  stateReason: "COMPLETED",
                  repository: { nameWithOwner: "acme/web" },
                  assignedActors: { nodes: [] },
                },
              ],
            },
            blocking: {
              nodes: [
                {
                  id: "I_OUT",
                  number: 44,
                  title: "Downstream",
                  state: "OPEN",
                  stateReason: null,
                  repository: { nameWithOwner: "acme/web" },
                  assignedActors: { nodes: [] },
                },
              ],
            },
            blockedBy: {
              nodes: [
                {
                  id: "I_IN",
                  number: 41,
                  title: "Blocker",
                  state: "OPEN",
                  stateReason: null,
                  repository: { nameWithOwner: "acme/web" },
                  assignedActors: { nodes: [] },
                },
              ],
            },
            comments: {
              nodes: [
                {
                  id: "C_1",
                  body: "Looks good",
                  createdAt: "2026-12-02T00:00:00Z",
                  authorAssociation: "MEMBER",
                  author: { login: "alice" },
                },
              ],
            },
          },
        },
      },
    }));

    const provider = createGitHubProvider(options);
    const detail = await provider.fetchIssueDetail("I_kwDO1", ctx);

    assert.equal(detail.branchName, "fix/issue-42");
    assert.equal(detail.parent?.identifier, "acme/web#10");
    assert.equal(detail.children[0].identifier, "acme/web#43");
    assert.deepEqual(
      detail.relations.map((r) => [r.direction, r.type, r.issue.identifier]),
      [
        ["outgoing", "blocks", "acme/web#44"],
        ["incoming", "blocks", "acme/web#41"],
      ],
    );
    assert.equal(detail.comments[0].authorAssociation, "MEMBER");
  });

  it("mutates assignees with delta mutations and warns if GitHub silently ignores an assignee", async () => {
    const { options, calls } = fakeGitHub((call) => {
      if (call.query.includes("addAssigneesToAssignable")) {
        return {
          body: {
            data: {
              addAssigneesToAssignable: {
                assignable: {
                  id: "I_1",
                  state: "OPEN",
                  stateReason: null,
                  assignedActors: { nodes: [{ __typename: "Bot", id: "BOT_1", login: "copilot" }] },
                },
              },
            },
          },
        };
      }
      return { body: { data: {} } };
    });

    const provider = createGitHubProvider(options);
    const result = await provider.updateIssue({ issueId: "I_1", addAssigneeIds: ["U_2"] }, ctx);

    assert.equal(calls.length, 1);
    assert.ok(calls[0].query.includes("addAssigneesToAssignable"));
    assert.match(result.warning ?? "", /did not add/i);
    assert.equal(result.assignees[0].displayName, "copilot");
  });

  it("supports close, reopen, remove-assignee, searchMembers, paginated labels, and partial read warnings", async () => {
    const { options, calls } = fakeGitHub((call) => {
      if (call.query.includes("closeIssue")) {
        return {
          body: {
            data: {
              closeIssue: {
                issue: { id: "I_1", state: "CLOSED", stateReason: "NOT_PLANNED", assignedActors: { nodes: [] } },
              },
            },
          },
        };
      }
      if (call.query.includes("reopenIssue")) {
        return {
          body: {
            data: {
              reopenIssue: {
                issue: { id: "I_1", state: "OPEN", stateReason: "REOPENED", assignedActors: { nodes: [] } },
              },
            },
          },
        };
      }
      if (call.query.includes("removeAssigneesFromAssignable")) {
        return {
          body: {
            data: {
              removeAssigneesFromAssignable: {
                assignable: { id: "I_1", state: "OPEN", stateReason: null, assignedActors: { nodes: [] } },
              },
            },
          },
        };
      }
      if (call.query.includes("IssueDeskGitHubSearchAssignableUsers")) {
        return {
          body: {
            data: {
              repository: {
                assignableUsers: { nodes: [{ id: "U_9", login: "zoe", name: "Zoe" }] },
              },
            },
          },
        };
      }
      if (call.query.includes("IssueDeskGitHubRepoFacets")) {
        return {
          body: {
            data: {
              repository: {
                labels: {
                  nodes: [{ id: "L_1", name: "bug", color: "f00" }],
                  pageInfo: { hasNextPage: true, endCursor: "c1" },
                },
                milestones: { nodes: [] },
                assignableUsers: { nodes: [], pageInfo: { hasNextPage: true } },
              },
            },
          },
        };
      }
      if (call.query.includes("IssueDeskGitHubRepoLabelsPage")) {
        return {
          body: {
            data: {
              repository: {
                labels: {
                  nodes: [{ id: "L_2", name: "api", color: "0f0" }],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            },
          },
        };
      }
      if (call.query.includes("IssueDeskGitHubSearch")) {
        return {
          body: {
            data: { search: { nodes: [rawGitHubIssue()], pageInfo: { hasNextPage: false, endCursor: null } } },
            errors: [{ message: "SAML protected repo omitted" }],
          },
        };
      }
      return { body: { data: {} } };
    });

    const provider = createGitHubProvider(options);

    const closed = await provider.updateIssue({ issueId: "I_1", stateId: "closed:not_planned" }, ctx);
    assert.equal(closed.state.id, "closed:not_planned");

    const reopened = await provider.updateIssue({ issueId: "I_1", stateId: "open" }, ctx);
    assert.equal(reopened.state.id, "open");

    const removed = await provider.updateIssue({ issueId: "I_1", removeAssigneeIds: ["U_1"] }, ctx);
    assert.deepEqual(removed.assignees, []);

    const members = await provider.searchMembers?.("acme/web", "zoe", ctx);
    assert.deepEqual(members, [{ id: "U_9", name: "Zoe", displayName: "zoe" }]);

    const facets = await provider.fetchContainerFacets("acme/web", ctx);
    assert.deepEqual(
      facets.labels.map((l) => l.name),
      ["api", "bug"],
    );
    assert.equal(facets.hasMoreMembers, true);

    const page = await provider.fetchIssues(filters(), ctx);
    assert.match(page.warning ?? "", /SAML protected repo omitted/);
    assert.ok(calls.some((c) => c.query.includes("IssueDeskGitHubRepoLabelsPage")));
  });

  it("distinguishes 401 auth errors from 403 rate limits and SSO errors", async () => {
    const provider401 = createGitHubProvider(
      fakeGitHub(() => ({ status: 401, body: { message: "Bad credentials" } })).options,
    );
    await assert.rejects(
      provider401.fetchViewer("bad"),
      (err: unknown) => err instanceof GitHubApiError && err.isAuthError && err.status === 401,
    );

    const providerRate = createGitHubProvider(
      fakeGitHub(() => ({
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
        body: { message: "API rate limit exceeded" },
      })).options,
    );
    await assert.rejects(
      providerRate.fetchViewer("tok"),
      (err: unknown) => err instanceof GitHubApiError && !err.isAuthError && /rate limit/i.test(err.message),
    );

    const providerSso = createGitHubProvider(
      fakeGitHub(() => ({
        status: 403,
        body: { message: "Resource protected by organization SAML enforcement" },
      })).options,
    );
    await assert.rejects(
      providerSso.fetchViewer("tok"),
      (err: unknown) => err instanceof GitHubApiError && !err.isAuthError && /SSO/i.test(err.message),
    );
  });
});
