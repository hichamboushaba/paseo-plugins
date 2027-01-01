import type {
  CatalogLabel,
  CatalogPeriod,
  ContainerFacets,
  FilterCatalog,
  IssueComment,
  IssueContainer,
  IssueDetail,
  IssueLabel,
  IssuePerson,
  IssueRef,
  IssueRelation,
  IssueState,
  IssueSummary,
  LinkedPr,
} from "../../shared/types.js";
import type {
  IssueListFilters,
  IssuePage,
  IssueProvider,
  IssueUpdateInput,
  IssueUpdateResult,
  ProviderRequestContext,
  ResolvedGitHubRepo,
} from "./types.js";

const GITHUB_ENDPOINT = "https://api.github.com/graphql";
const REQUEST_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 50;
const REPO_LABELS_MAX_PAGES = 10;

// @types/node 22 does not declare AbortSignal.timeout under this tsconfig's lib, but Node 22 provides it.
const timeoutSignal = (ms: number): AbortSignal =>
  (AbortSignal as unknown as { timeout(ms: number): AbortSignal }).timeout(ms);

export interface GitHubOptions {
  fetch?: typeof fetch;
  endpoint?: string;
}

export class GitHubApiError extends Error {
  readonly status: number | null;
  readonly isAuthError: boolean;

  constructor(message: string, status: number | null, isAuthError = false) {
    super(message);
    this.name = "GitHubApiError";
    this.status = status;
    this.isAuthError = isAuthError;
  }
}

export const GITHUB_STATE_OPEN: IssueState = {
  id: "open",
  name: "Open",
  type: "unstarted",
  color: "#3fb950",
  position: 0,
};

export const GITHUB_STATE_COMPLETED: IssueState = {
  id: "closed:completed",
  name: "Closed",
  type: "completed",
  color: "#a371f7",
  position: 1,
};

export const GITHUB_STATE_NOT_PLANNED: IssueState = {
  id: "closed:not_planned",
  name: "Not planned",
  type: "canceled",
  color: "#8b949e",
  position: 2,
};

export const GITHUB_STATE_DUPLICATE: IssueState = {
  id: "closed:duplicate",
  name: "Duplicate",
  type: "duplicate",
  color: "#8b949e",
  position: 3,
};

/** Selectable states in the status picker. Closing as Duplicate needs a target issue, so it is shown but not offered. */
export const GITHUB_PICKER_STATES: readonly IssueState[] = [
  GITHUB_STATE_OPEN,
  GITHUB_STATE_COMPLETED,
  GITHUB_STATE_NOT_PLANNED,
];

interface GraphQLErrorItem {
  type?: string;
  message: string;
  path?: (string | number)[];
}

interface RawActor {
  __typename?: string;
  id?: string;
  login?: string;
  name?: string | null;
}

interface RawLabel {
  id: string;
  name: string;
  color: string;
}

interface RawMilestone {
  id: string;
  title: string;
  dueOn: string | null;
}

interface RawPr {
  id: string;
  number: number;
  title: string;
  url: string;
  state: string;
  repository: { nameWithOwner: string } | null;
}

interface RawLinkedBranch {
  ref: {
    name: string;
    repository: { nameWithOwner: string } | null;
  } | null;
}

interface RawRefIssue {
  id: string;
  number: number;
  title: string;
  state: string;
  stateReason?: string | null;
  repository: { nameWithOwner: string };
  assignedActors?: { nodes: (RawActor | null)[] } | null;
}

interface RawComment {
  id: string;
  body: string;
  createdAt: string;
  authorAssociation?: string | null;
  author: { login: string } | null;
}

interface RawIssueBase {
  __typename?: string;
  id: string;
  number: number;
  title: string;
  url: string;
  state: string;
  stateReason?: string | null;
  createdAt: string;
  updatedAt: string;
  viewerCanAssign?: boolean;
  viewerCanClose?: boolean;
  viewerCanReopen?: boolean;
  repository: { nameWithOwner: string; name: string };
  assignedActors?: { nodes: (RawActor | null)[] } | null;
  milestone: RawMilestone | null;
  labels: { nodes: (RawLabel | null)[] } | null;
  linkedBranches?: { nodes: (RawLinkedBranch | null)[] } | null;
  closedByPullRequestsReferences?: { nodes: (RawPr | null)[] } | null;
}

interface RawIssueDetail extends RawIssueBase {
  body: string;
  parent: RawRefIssue | null;
  subIssues: { nodes: (RawRefIssue | null)[] } | null;
  blockedBy: { nodes: (RawRefIssue | null)[] } | null;
  blocking: { nodes: (RawRefIssue | null)[] } | null;
  comments: { nodes: (RawComment | null)[] } | null;
}

const ASSIGNEE_FIELDS = `
  __typename
  ... on User { id login name }
  ... on Bot { id login }
  ... on Mannequin { id login name }
  ... on Organization { id login name }
`;

const ISSUE_BASE_FIELDS = `
  __typename
  id number title url state
  stateReason(enableDuplicate: true)
  createdAt updatedAt
  viewerCanAssign viewerCanClose viewerCanReopen
  repository { nameWithOwner name }
  assignedActors(first: 20) { nodes { ${ASSIGNEE_FIELDS} } }
  milestone { id title dueOn }
  labels(first: 25) { nodes { id name color } }
  linkedBranches(first: 10) { nodes { ref { name repository { nameWithOwner } } } }
  closedByPullRequestsReferences(first: 25, includeClosedPrs: true) {
    nodes { id number title url state repository { nameWithOwner } }
  }
`;

const REF_ISSUE_FIELDS = `
  id number title state
  stateReason(enableDuplicate: true)
  repository { nameWithOwner }
  assignedActors(first: 1) { nodes { ${ASSIGNEE_FIELDS} } }
`;

const COMMENT_FIELDS = `
  id body createdAt authorAssociation
  author { login }
`;

const VIEWER_QUERY = `
  query IssueDeskGitHubViewer {
    viewer { id login name }
  }
`;

const SEARCH_ISSUES_QUERY = `
  query IssueDeskGitHubSearch($query: String!, $first: Int!, $after: String) {
    search(type: ISSUE, query: $query, first: $first, after: $after) {
      nodes {
        ... on Issue { ${ISSUE_BASE_FIELDS} }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const REPO_ISSUE_BY_NUMBER_QUERY = `
  query IssueDeskGitHubIssueByNumber($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) { ${ISSUE_BASE_FIELDS} }
    }
  }
`;

const ISSUE_DETAIL_QUERY = `
  query IssueDeskGitHubIssueDetail($id: ID!) {
    node(id: $id) {
      ... on Issue {
        ${ISSUE_BASE_FIELDS}
        body
        parent { ${REF_ISSUE_FIELDS} }
        subIssues(first: 50) { nodes { ${REF_ISSUE_FIELDS} } }
        blockedBy(first: 50) { nodes { ${REF_ISSUE_FIELDS} } }
        blocking(first: 50) { nodes { ${REF_ISSUE_FIELDS} } }
        comments(last: 100) { nodes { ${COMMENT_FIELDS} } }
      }
    }
  }
`;

const REPO_FACETS_QUERY = `
  query IssueDeskGitHubRepoFacets($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) {
      labels(first: 100, orderBy: { field: NAME, direction: ASC }) {
        nodes { id name color }
        pageInfo { hasNextPage endCursor }
      }
      milestones(first: 50, states: [OPEN], orderBy: { field: DUE_DATE, direction: ASC }) {
        nodes { id title dueOn }
      }
      assignableUsers(first: 100) {
        nodes { id login name }
        pageInfo { hasNextPage }
      }
    }
  }
`;

const REPO_LABELS_PAGE_QUERY = `
  query IssueDeskGitHubRepoLabelsPage($owner: String!, $name: String!, $after: String!) {
    repository(owner: $owner, name: $name) {
      labels(first: 100, after: $after, orderBy: { field: NAME, direction: ASC }) {
        nodes { id name color }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

const SEARCH_ASSIGNABLE_USERS_QUERY = `
  query IssueDeskGitHubSearchAssignableUsers($owner: String!, $name: String!, $query: String!) {
    repository(owner: $owner, name: $name) {
      assignableUsers(first: 50, query: $query) {
        nodes { id login name }
      }
    }
  }
`;

const ADD_COMMENT_MUTATION = `
  mutation IssueDeskGitHubAddComment($subjectId: ID!, $body: String!) {
    addComment(input: { subjectId: $subjectId, body: $body }) {
      commentEdge {
        node { ${COMMENT_FIELDS} }
      }
    }
  }
`;

const CLOSE_ISSUE_MUTATION = `
  mutation IssueDeskGitHubCloseIssue($issueId: ID!, $stateReason: IssueClosedStateReason) {
    closeIssue(input: { issueId: $issueId, stateReason: $stateReason }) {
      issue {
        id state stateReason(enableDuplicate: true)
        assignedActors(first: 20) { nodes { ${ASSIGNEE_FIELDS} } }
      }
    }
  }
`;

const REOPEN_ISSUE_MUTATION = `
  mutation IssueDeskGitHubReopenIssue($issueId: ID!) {
    reopenIssue(input: { issueId: $issueId }) {
      issue {
        id state stateReason(enableDuplicate: true)
        assignedActors(first: 20) { nodes { ${ASSIGNEE_FIELDS} } }
      }
    }
  }
`;

const ADD_ASSIGNEES_MUTATION = `
  mutation IssueDeskGitHubAddAssignees($assignableId: ID!, $assigneeIds: [ID!]!) {
    addAssigneesToAssignable(input: { assignableId: $assignableId, assigneeIds: $assigneeIds }) {
      assignable {
        ... on Issue {
          id state stateReason(enableDuplicate: true)
          assignedActors(first: 20) { nodes { ${ASSIGNEE_FIELDS} } }
        }
      }
    }
  }
`;

const REMOVE_ASSIGNEES_MUTATION = `
  mutation IssueDeskGitHubRemoveAssignees($assignableId: ID!, $assigneeIds: [ID!]!) {
    removeAssigneesFromAssignable(input: { assignableId: $assignableId, assigneeIds: $assigneeIds }) {
      assignable {
        ... on Issue {
          id state stateReason(enableDuplicate: true)
          assignedActors(first: 20) { nodes { ${ASSIGNEE_FIELDS} } }
        }
      }
    }
  }
`;

async function request<T>(
  token: string,
  query: string,
  variables: Record<string, unknown>,
  options: GitHubOptions & { allowPartial?: boolean } = {},
): Promise<{ data: T; errors: GraphQLErrorItem[] }> {
  const send = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(options.endpoint ?? GITHUB_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "user-agent": "paseo-issue-desk",
      },
      body: JSON.stringify({ query, variables }),
      signal: timeoutSignal(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new GitHubApiError("GitHub did not respond within 15 seconds", null);
    }
    throw error;
  }

  const payload = (await response.json().catch(() => null)) as {
    data?: T | null;
    errors?: GraphQLErrorItem[];
    message?: string;
  } | null;

  if (response.status === 401) {
    throw new GitHubApiError("GitHub rejected the token", 401, true);
  }
  if (response.status === 429) {
    throw new GitHubApiError("GitHub rate limit reached. Try again later.", 429);
  }
  if (response.status === 403) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    const retryAfter = response.headers.get("retry-after");
    const msg = payload?.message ?? "";
    if (remaining === "0" || retryAfter || /rate limit/i.test(msg)) {
      throw new GitHubApiError("GitHub rate limit reached. Try again later.", 403);
    }
    if (/saml|sso/i.test(msg)) {
      throw new GitHubApiError("GitHub requires SSO authorization for this token.", 403);
    }
    throw new GitHubApiError(msg || "GitHub denied access (missing token permission).", 403);
  }

  const errors = payload?.errors ?? [];
  const rateLimited = errors.find((e) => e.type === "RATE_LIMITED" || /rate limit/i.test(e.message));
  if (rateLimited && !payload?.data) {
    throw new GitHubApiError("GitHub rate limit reached. Try again later.", response.status);
  }

  if (!response.ok) {
    throw new GitHubApiError(payload?.message || `GitHub request failed with HTTP ${response.status}`, response.status);
  }
  if (!payload?.data) {
    const message = errors.length > 0 ? errors.map((e) => e.message).join("; ") : "GitHub returned no data";
    throw new GitHubApiError(message, response.status);
  }
  if (!options.allowPartial && errors.length > 0) {
    throw new GitHubApiError(errors.map((e) => e.message).join("; "), response.status);
  }

  return { data: payload.data, errors };
}

export function splitRepoSlug(slug: string): { owner: string; name: string } | null {
  const trimmed = slug.trim().replace(/^\/+|\/+$/g, "");
  const match = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(trimmed);
  if (!match) return null;
  return { owner: match[1], name: match[2] };
}

export function toGitHubState(state: string, stateReason?: string | null): IssueState {
  if (state.toUpperCase() === "OPEN") return GITHUB_STATE_OPEN;
  switch (stateReason?.toUpperCase()) {
    case "NOT_PLANNED":
      return GITHUB_STATE_NOT_PLANNED;
    case "DUPLICATE":
      return GITHUB_STATE_DUPLICATE;
    default:
      return GITHUB_STATE_COMPLETED;
  }
}

export function formatMilestoneLabel(milestone: { title: string; dueOn: string | null }): string {
  if (!milestone.dueOn) return milestone.title;
  const date = milestone.dueOn.slice(0, 10);
  return `${milestone.title} (due ${date})`;
}

export function suggestGitHubBranchName(number: number, title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 44)
    .replace(/-+$/, "");
  return slug ? `issue-${number}-${slug}` : `issue-${number}`;
}

function normalizeColor(hex: string): string {
  const trimmed = hex.trim();
  if (!trimmed) return "#8b949e";
  return trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
}

function toPerson(actor: RawActor | null): IssuePerson | null {
  if (!actor || !actor.id) return null;
  const login = actor.login ?? "unknown";
  const isBot = actor.__typename === "Bot";
  const displayName = login;
  const name = actor.name?.trim() || login;
  return { id: actor.id, name, displayName, ...(isBot ? { isBot: true } : {}) };
}

function toAssignees(connection?: { nodes: (RawActor | null)[] } | null): IssuePerson[] {
  const out: IssuePerson[] = [];
  const seen = new Set<string>();
  for (const actor of connection?.nodes ?? []) {
    const person = toPerson(actor);
    if (!person || seen.has(person.id)) continue;
    seen.add(person.id);
    out.push(person);
  }
  return out;
}

function toLabels(connection?: { nodes: (RawLabel | null)[] } | null): IssueLabel[] {
  return (connection?.nodes ?? [])
    .filter((label): label is RawLabel => label !== null)
    .map((label) => ({ id: label.id, name: label.name, color: normalizeColor(label.color) }));
}

function toLinkedPrs(connection?: { nodes: (RawPr | null)[] } | null): LinkedPr[] {
  const seen = new Set<string>();
  const prs: LinkedPr[] = [];
  for (const pr of connection?.nodes ?? []) {
    if (!pr || seen.has(pr.url)) continue;
    seen.add(pr.url);
    prs.push({
      id: pr.id,
      title: pr.title,
      url: pr.url,
      number: pr.number,
      repo: pr.repository?.nameWithOwner ?? null,
      status: pr.state ? pr.state.toLowerCase() : null,
    });
  }
  return prs;
}

function pickBranchName(raw: RawIssueBase): string {
  const repoLower = raw.repository.nameWithOwner.toLowerCase();
  const refs = (raw.linkedBranches?.nodes ?? [])
    .map((item) => item?.ref ?? null)
    .filter((ref): ref is NonNullable<RawLinkedBranch["ref"]> => ref !== null && Boolean(ref.name));
  const sameRepo = refs.find((ref) => ref.repository?.nameWithOwner.toLowerCase() === repoLower);
  const picked = sameRepo ?? refs[0];
  return picked?.name || suggestGitHubBranchName(raw.number, raw.title);
}

function toSummary(raw: RawIssueBase): IssueSummary {
  const repoSlug = raw.repository.nameWithOwner;
  const repoName = raw.repository.name || repoSlug.split("/")[1] || repoSlug;
  const state = toGitHubState(raw.state, raw.stateReason);
  const canChangeState =
    raw.state.toUpperCase() === "OPEN" ? (raw.viewerCanClose ?? false) : (raw.viewerCanReopen ?? false);
  return {
    provider: "github",
    id: raw.id,
    identifier: `${repoSlug}#${raw.number}`,
    cardIdentifier: `${repoName}#${raw.number}`,
    title: raw.title,
    url: raw.url,
    branchName: pickBranchName(raw),
    priority: 0,
    priorityLabel: "",
    dueDate: null,
    updatedAt: raw.updatedAt,
    createdAt: raw.createdAt,
    state,
    container: { id: repoSlug, key: repoSlug, name: repoSlug },
    assignees: toAssignees(raw.assignedActors),
    project: null,
    period: raw.milestone ? { id: raw.milestone.title, label: formatMilestoneLabel(raw.milestone) } : null,
    labels: toLabels(raw.labels),
    linkedPrs: toLinkedPrs(raw.closedByPullRequestsReferences),
    canChangeState,
    canAssign: raw.viewerCanAssign ?? false,
  };
}

function toRef(raw: RawRefIssue): IssueRef {
  const state = toGitHubState(raw.state, raw.stateReason);
  const firstAssignee = toAssignees(raw.assignedActors)[0] ?? null;
  return {
    id: raw.id,
    identifier: `${raw.repository.nameWithOwner}#${raw.number}`,
    title: raw.title,
    stateName: state.name,
    stateType: state.type,
    stateColor: state.color,
    assigneeName: firstAssignee?.displayName ?? null,
  };
}

function toComment(raw: RawComment): IssueComment {
  return {
    id: raw.id,
    body: raw.body,
    createdAt: raw.createdAt,
    authorName: raw.author?.login ?? "ghost",
    authorAssociation: raw.authorAssociation ?? null,
  };
}

export function parseGitHubIssueLookup(
  search: string,
  activeContainerId: string | null,
): { owner: string; name: string; number: number } | null {
  const trimmed = search.trim();
  if (!trimmed) return null;

  // Full GitHub issue URL: https://github.com/owner/repo/issues/123
  const urlMatch = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/issues\/(\d+)(?:[/?#].*)?$/i.exec(trimmed);
  if (urlMatch) {
    const number = Number(urlMatch[3]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { owner: urlMatch[1], name: urlMatch[2], number };
    }
  }

  // Canonical owner/repo#123
  const qualifiedMatch = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/.exec(trimmed);
  if (qualifiedMatch) {
    const number = Number(qualifiedMatch[3]);
    if (Number.isSafeInteger(number) && number > 0) {
      return { owner: qualifiedMatch[1], name: qualifiedMatch[2], number };
    }
  }

  // Short #123 when scoped to a single repository
  if (activeContainerId) {
    const shortMatch = /^#(\d+)$/.exec(trimmed);
    const repo = shortMatch ? splitRepoSlug(activeContainerId) : null;
    if (shortMatch && repo) {
      const number = Number(shortMatch[1]);
      if (Number.isSafeInteger(number) && number > 0) {
        return { owner: repo.owner, name: repo.name, number };
      }
    }
  }

  return null;
}

function quoteSearchValue(value: string): string {
  const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/** Strips qualifiers that could widen the repository scope or pull in PRs from user-typed search text. */
export function sanitizeSearchText(raw: string): string {
  return raw
    .replace(/\b(?:repo|org|user|type|is):\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildGitHubSearchQuery(filters: IssueListFilters, scopedRepos: readonly string[]): string | null {
  if (scopedRepos.length === 0) return null;
  // Ignore a saved/stale containerId that is no longer inside the caller's scoped repositories.
  const matchedScoped = filters.containerId
    ? scopedRepos.find((repo) => repo.toLowerCase() === filters.containerId?.toLowerCase()) ?? null
    : null;
  const repos = matchedScoped ? [matchedScoped] : [...scopedRepos];

  const parts: string[] = [];
  for (const repo of repos) {
    parts.push(`repo:${repo}`);
  }
  parts.push("is:issue");
  if (!filters.includeClosed) parts.push("is:open");
  if (filters.assigneeScope === "mine") parts.push("assignee:@me");
  if (filters.assigneeScope === "unassigned") parts.push("no:assignee");
  if (filters.labelName) parts.push(`label:${quoteSearchValue(filters.labelName)}`);

  const period = filters.periodFilter.trim();
  if (period === "none") {
    parts.push("no:milestone");
  } else if (period && period !== "any") {
    const title = period.startsWith("period:") ? period.slice("period:".length) : period;
    if (title) parts.push(`milestone:${quoteSearchValue(title)}`);
  }

  const text = sanitizeSearchText(filters.search);
  if (text) parts.push(text);

  parts.push(filters.sortField === "created" ? "sort:created-desc" : "sort:updated-desc");
  return parts.join(" ");
}

interface RawResolvedRepoNode {
  nameWithOwner: string;
  hasIssuesEnabled: boolean;
  isFork: boolean;
  isArchived: boolean;
  parent: {
    nameWithOwner: string;
    hasIssuesEnabled: boolean;
    isArchived: boolean;
  } | null;
}

export interface RepoResolutionResult {
  repos: ResolvedGitHubRepo[];
  /** Maps lowercased local git origin -> canonical owner/name (for project matching across renames & forks). */
  originToCanonical: Record<string, string>;
  warning: string | null;
}

/**
 * Resolves discovered and configured repos through GitHub GraphQL `repository(owner, name)`:
 * - Follows renames (e.g. facebook/react -> react/react), since `search` silently returns 0 for old names.
 * - Routes forks with issues disabled to their parent repo when the parent has issues enabled.
 * - Tolerates partial errors so one inaccessible repo warns without blocking the rest.
 */
export async function resolveGitHubRepos(
  token: string,
  candidates: readonly { repo: string; isPaseoProject: boolean }[],
  options: GitHubOptions = {},
): Promise<RepoResolutionResult> {
  const valid: { slug: string; owner: string; name: string; isPaseoProject: boolean }[] = [];
  const invalidSlugs: string[] = [];
  const deduped = new Map<string, { slug: string; owner: string; name: string; isPaseoProject: boolean }>();

  for (const item of candidates) {
    const parsed = splitRepoSlug(item.repo);
    if (!parsed) {
      if (item.repo.trim()) invalidSlugs.push(item.repo.trim());
      continue;
    }
    const key = `${parsed.owner}/${parsed.name}`.toLowerCase();
    const existing = deduped.get(key);
    if (existing) {
      existing.isPaseoProject = existing.isPaseoProject || item.isPaseoProject;
    } else {
      const entry = { slug: `${parsed.owner}/${parsed.name}`, owner: parsed.owner, name: parsed.name, isPaseoProject: item.isPaseoProject };
      deduped.set(key, entry);
      valid.push(entry);
    }
  }

  if (valid.length === 0) {
    return {
      repos: [],
      originToCanonical: {},
      warning: invalidSlugs.length > 0 ? `Ignored invalid GitHub repo names: ${invalidSlugs.join(", ")}` : null,
    };
  }

  const varDefs = valid.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(", ");
  const fields = valid
    .map(
      (_, i) =>
        `r${i}: repository(owner: $o${i}, name: $n${i}) { nameWithOwner hasIssuesEnabled isFork isArchived parent { nameWithOwner hasIssuesEnabled isArchived } }`,
    )
    .join("\n");
  const query = `query IssueDeskResolveRepos(${varDefs}) {\n${fields}\n}`;
  const variables: Record<string, unknown> = {};
  for (let i = 0; i < valid.length; i += 1) {
    variables[`o${i}`] = valid[i].owner;
    variables[`n${i}`] = valid[i].name;
  }

  const { data } = await request<Record<string, RawResolvedRepoNode | null>>(token, query, variables, {
    ...options,
    allowPartial: true,
  });

  const byCanonical = new Map<string, ResolvedGitHubRepo>();
  const originToCanonical: Record<string, string> = {};
  const skipped: string[] = [...invalidSlugs];

  for (let i = 0; i < valid.length; i += 1) {
    const item = valid[i];
    const node = data[`r${i}`];
    if (!node) {
      skipped.push(item.slug);
      continue;
    }
    const target =
      node.isFork && !node.hasIssuesEnabled && node.parent?.hasIssuesEnabled ? node.parent : node;
    const canonical = target.nameWithOwner;
    const canonicalKey = canonical.toLowerCase();
    originToCanonical[item.slug.toLowerCase()] = canonical;

    const existing = byCanonical.get(canonicalKey);
    if (existing) {
      existing.isPaseoProject = existing.isPaseoProject || item.isPaseoProject;
    } else {
      byCanonical.set(canonicalKey, {
        repo: canonical,
        isPaseoProject: item.isPaseoProject,
      });
    }
  }

  const repos = [...byCanonical.values()].sort(
    (a, b) => (a.isPaseoProject ? 0 : 1) - (b.isPaseoProject ? 0 : 1) || a.repo.localeCompare(b.repo),
  );
  const warning =
    skipped.length > 0
      ? `Skipped inaccessible GitHub ${skipped.length === 1 ? "repository" : "repositories"}: ${skipped.join(", ")}`
      : null;

  return { repos, originToCanonical, warning };
}

async function fetchLabelsForRepos(
  token: string,
  repos: readonly ResolvedGitHubRepo[],
  options: GitHubOptions,
): Promise<{ labels: CatalogLabel[]; warning: string | null }> {
  const parsedRepos = repos
    .map((entry) => ({ repo: entry.repo, parsed: splitRepoSlug(entry.repo) }))
    .filter((entry): entry is { repo: string; parsed: { owner: string; name: string } } => entry.parsed !== null);

  if (parsedRepos.length === 0) return { labels: [], warning: null };

  const varDefs = parsedRepos.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(", ");
  const fields = parsedRepos
    .map(
      (_, i) =>
        `r${i}: repository(owner: $o${i}, name: $n${i}) { labels(first: 100, orderBy: { field: NAME, direction: ASC }) { nodes { id name color } } }`,
    )
    .join("\n");
  const query = `query IssueDeskGitHubCatalogLabels(${varDefs}) {\n${fields}\n}`;
  const variables: Record<string, unknown> = {};
  for (let i = 0; i < parsedRepos.length; i += 1) {
    variables[`o${i}`] = parsedRepos[i].parsed.owner;
    variables[`n${i}`] = parsedRepos[i].parsed.name;
  }

  const { data } = await request<Record<string, { labels: { nodes: (RawLabel | null)[] } } | null>>(
    token,
    query,
    variables,
    { ...options, allowPartial: true },
  );

  const labels: CatalogLabel[] = [];
  const skipped: string[] = [];
  for (let i = 0; i < parsedRepos.length; i += 1) {
    const repoNode = data[`r${i}`];
    if (!repoNode) {
      skipped.push(parsedRepos[i].repo);
      continue;
    }
    for (const label of repoNode.labels?.nodes ?? []) {
      if (!label) continue;
      labels.push({
        id: label.id,
        name: label.name,
        color: normalizeColor(label.color),
        containerId: parsedRepos[i].repo,
        groupName: null,
      });
    }
  }

  labels.sort((a, b) => a.name.localeCompare(b.name));
  const warning =
    skipped.length > 0 ? `Could not read labels for: ${skipped.join(", ")}` : null;
  return { labels, warning };
}

export function createGitHubProvider(options: GitHubOptions = {}): IssueProvider {
  return {
    id: "github",

    async fetchViewer(token: string): Promise<IssuePerson> {
      const { data } = await request<{ viewer: { id: string; login: string; name: string | null } }>(
        token,
        VIEWER_QUERY,
        {},
        options,
      );
      return {
        id: data.viewer.id,
        name: data.viewer.name?.trim() || data.viewer.login,
        displayName: data.viewer.login,
      };
    },

    async fetchCatalog(ctx: ProviderRequestContext): Promise<FilterCatalog> {
      const repos = ctx.repos ?? [];
      const [viewer, labelResult] = await Promise.all([
        this.fetchViewer(ctx.token),
        fetchLabelsForRepos(ctx.token, repos, options),
      ]);
      const containers: IssueContainer[] = repos.map((entry) => ({
        id: entry.repo,
        key: entry.repo,
        name: entry.repo,
        isPreferred: entry.isPaseoProject,
      }));
      const warning = [ctx.discoveryWarning, labelResult.warning].filter(Boolean).join(" ") || null;
      return {
        viewer,
        containers,
        periods: [],
        labels: labelResult.labels,
        warning,
      };
    },

    async fetchContainerFacets(containerId: string, ctx: ProviderRequestContext): Promise<ContainerFacets> {
      const parsed = splitRepoSlug(containerId);
      if (!parsed) throw new GitHubApiError(`Invalid GitHub repository: ${containerId}`, null);
      const { data } = await request<{
        repository: {
          labels: {
            nodes: (RawLabel | null)[];
            pageInfo?: { hasNextPage: boolean; endCursor: string | null };
          };
          milestones: { nodes: (RawMilestone | null)[] };
          assignableUsers: {
            nodes: ({ id: string; login: string; name: string | null } | null)[];
            pageInfo: { hasNextPage: boolean };
          };
        } | null;
      }>(ctx.token, REPO_FACETS_QUERY, { owner: parsed.owner, name: parsed.name }, options);

      if (!data.repository) throw new GitHubApiError(`GitHub repository ${containerId} not found`, null);
      const repo = data.repository;

      const allLabelNodes: (RawLabel | null)[] = [...(repo.labels?.nodes ?? [])];
      let hasNextLabels = Boolean(repo.labels?.pageInfo?.hasNextPage);
      let labelCursor = repo.labels?.pageInfo?.endCursor ?? null;
      for (let page = 1; hasNextLabels && labelCursor && page < REPO_LABELS_MAX_PAGES; page += 1) {
        const nextPage = await request<{
          repository: {
            labels: {
              nodes: (RawLabel | null)[];
              pageInfo: { hasNextPage: boolean; endCursor: string | null };
            };
          } | null;
        }>(
          ctx.token,
          REPO_LABELS_PAGE_QUERY,
          { owner: parsed.owner, name: parsed.name, after: labelCursor },
          options,
        );
        const conn = nextPage.data.repository?.labels;
        if (!conn) break;
        allLabelNodes.push(...(conn.nodes ?? []));
        hasNextLabels = Boolean(conn.pageInfo?.hasNextPage);
        labelCursor = conn.pageInfo?.endCursor ?? null;
      }

      const labels: CatalogLabel[] = allLabelNodes
        .filter((l): l is RawLabel => l !== null)
        .map((l) => ({ id: l.id, name: l.name, color: normalizeColor(l.color), containerId, groupName: null }))
        .sort((a, b) => a.name.localeCompare(b.name));

      const periods: CatalogPeriod[] = (repo.milestones?.nodes ?? [])
        .filter((m): m is RawMilestone => m !== null)
        .map((m) => ({
          id: m.title,
          containerId,
          label: formatMilestoneLabel(m),
        }));

      const members: IssuePerson[] = (repo.assignableUsers?.nodes ?? [])
        .filter((u): u is { id: string; login: string; name: string | null } => u !== null)
        .map((u) => ({ id: u.id, name: u.name?.trim() || u.login, displayName: u.login }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));

      return {
        periods,
        labels,
        states: [...GITHUB_PICKER_STATES],
        members,
        hasMoreMembers: repo.assignableUsers?.pageInfo?.hasNextPage ?? false,
      };
    },

    async searchMembers(containerId: string, query: string, ctx: ProviderRequestContext): Promise<IssuePerson[]> {
      const parsed = splitRepoSlug(containerId);
      if (!parsed) throw new GitHubApiError(`Invalid GitHub repository: ${containerId}`, null);
      const { data } = await request<{
        repository: {
          assignableUsers: { nodes: ({ id: string; login: string; name: string | null } | null)[] };
        } | null;
      }>(ctx.token, SEARCH_ASSIGNABLE_USERS_QUERY, { owner: parsed.owner, name: parsed.name, query: query.trim() }, options);

      if (!data.repository) return [];
      return (data.repository.assignableUsers?.nodes ?? [])
        .filter((u): u is { id: string; login: string; name: string | null } => u !== null)
        .map((u) => ({ id: u.id, name: u.name?.trim() || u.login, displayName: u.login }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
    },

    async fetchIssues(filters: IssueListFilters, ctx: ProviderRequestContext): Promise<IssuePage> {
      // Exact lookup for pasted URL, owner/repo#42, or #42 (when scoped to a repo).
      if (!filters.after) {
        const lookup = parseGitHubIssueLookup(filters.search, filters.containerId);
        if (lookup) {
          const { data } = await request<{ repository: { issue: RawIssueBase | null } | null }>(
            ctx.token,
            REPO_ISSUE_BY_NUMBER_QUERY,
            lookup,
            { ...options, allowPartial: true },
          );
          if (data.repository?.issue) {
            return {
              issues: [toSummary(data.repository.issue)],
              hasNextPage: false,
              endCursor: null,
              warning: ctx.discoveryWarning ?? null,
            };
          }
        }
      }

      const scopedRepos = (ctx.repos ?? []).map((entry) => entry.repo);
      const query = buildGitHubSearchQuery(filters, scopedRepos);
      if (!query) {
        return {
          issues: [],
          hasNextPage: false,
          endCursor: null,
          warning: ctx.discoveryWarning ?? null,
        };
      }

      const { data, errors } = await request<{
        search: {
          nodes: (RawIssueBase | null)[];
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
        };
      }>(
        ctx.token,
        SEARCH_ISSUES_QUERY,
        { query, first: PAGE_SIZE, after: filters.after },
        { ...options, allowPartial: true },
      );

      const issues = (data.search.nodes ?? [])
        .filter((node): node is RawIssueBase => node !== null && node.__typename === "Issue" && Boolean(node.id))
        .map(toSummary);

      const partialWarning =
        errors.length > 0 ? `Some GitHub results could not be read: ${errors.map((e) => e.message).join("; ")}` : null;
      const warning = [ctx.discoveryWarning, partialWarning].filter(Boolean).join(" ") || null;

      return {
        issues,
        hasNextPage: data.search.pageInfo.hasNextPage,
        endCursor: data.search.pageInfo.endCursor,
        warning,
      };
    },

    async fetchIssueDetail(id: string, ctx: ProviderRequestContext): Promise<IssueDetail> {
      const { data, errors } = await request<{ node: RawIssueDetail | null }>(
        ctx.token,
        ISSUE_DETAIL_QUERY,
        { id },
        { ...options, allowPartial: true },
      );
      const raw = data.node;
      if (!raw || raw.__typename !== "Issue") {
        throw new GitHubApiError("GitHub issue not found", null);
      }

      const comments = (raw.comments?.nodes ?? [])
        .filter((c): c is RawComment => c !== null)
        .map(toComment)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

      const children = (raw.subIssues?.nodes ?? [])
        .filter((child): child is RawRefIssue => child !== null)
        .map(toRef);

      const relations: IssueRelation[] = [
        ...(raw.blocking?.nodes ?? [])
          .filter((item): item is RawRefIssue => item !== null)
          .map((item) => ({
            id: `blocking:${item.id}`,
            type: "blocks",
            direction: "outgoing" as const,
            issue: toRef(item),
          })),
        ...(raw.blockedBy?.nodes ?? [])
          .filter((item): item is RawRefIssue => item !== null)
          .map((item) => ({
            id: `blocked-by:${item.id}`,
            type: "blocks",
            direction: "incoming" as const,
            issue: toRef(item),
          })),
      ];

      const warning =
        errors.length > 0 ? `Some GitHub issue fields could not be read: ${errors.map((e) => e.message).join("; ")}` : null;

      return {
        ...toSummary(raw),
        description: raw.body || null,
        parent: raw.parent ? toRef(raw.parent) : null,
        children,
        relations,
        comments,
        ...(warning ? { warning } : {}),
      };
    },

    async createComment(issueId: string, body: string, ctx: ProviderRequestContext): Promise<IssueComment> {
      const { data } = await request<{
        addComment: { commentEdge: { node: RawComment | null } | null } | null;
      }>(ctx.token, ADD_COMMENT_MUTATION, { subjectId: issueId, body }, options);
      const node = data.addComment?.commentEdge?.node;
      if (!node) throw new GitHubApiError("GitHub did not save the comment", null);
      return toComment(node);
    },

    async updateIssue(input: IssueUpdateInput, ctx: ProviderRequestContext): Promise<IssueUpdateResult> {
      type MutatedIssue = {
        id: string;
        state: string;
        stateReason?: string | null;
        assignedActors?: { nodes: (RawActor | null)[] } | null;
      };
      let latest: MutatedIssue | null = null;
      const warnings: string[] = [];

      if (input.stateId !== undefined) {
        if (input.stateId === "open") {
          const { data } = await request<{ reopenIssue: { issue: MutatedIssue | null } }>(
            ctx.token,
            REOPEN_ISSUE_MUTATION,
            { issueId: input.issueId },
            options,
          );
          latest = data.reopenIssue?.issue ?? null;
        } else if (input.stateId === "closed:completed" || input.stateId === "closed:not_planned") {
          const stateReason = input.stateId === "closed:not_planned" ? "NOT_PLANNED" : "COMPLETED";
          const { data } = await request<{ closeIssue: { issue: MutatedIssue | null } }>(
            ctx.token,
            CLOSE_ISSUE_MUTATION,
            { issueId: input.issueId, stateReason },
            options,
          );
          latest = data.closeIssue?.issue ?? null;
        } else {
          throw new GitHubApiError(`Unsupported GitHub issue state: ${input.stateId}`, null);
        }
      }

      if (input.addAssigneeIds && input.addAssigneeIds.length > 0) {
        const { data } = await request<{
          addAssigneesToAssignable: { assignable: MutatedIssue | null };
        }>(
          ctx.token,
          ADD_ASSIGNEES_MUTATION,
          { assignableId: input.issueId, assigneeIds: [...input.addAssigneeIds] },
          options,
        );
        latest = data.addAssigneesToAssignable?.assignable ?? latest;
        if (latest) {
          const currentIds = new Set(toAssignees(latest.assignedActors).map((a) => a.id));
          const missed = input.addAssigneeIds.filter((id) => !currentIds.has(id));
          if (missed.length > 0) {
            warnings.push("GitHub did not add one or more assignees (missing permission or user cannot be assigned).");
          }
        }
      }

      if (input.removeAssigneeIds && input.removeAssigneeIds.length > 0) {
        const { data } = await request<{
          removeAssigneesFromAssignable: { assignable: MutatedIssue | null };
        }>(
          ctx.token,
          REMOVE_ASSIGNEES_MUTATION,
          { assignableId: input.issueId, assigneeIds: [...input.removeAssigneeIds] },
          options,
        );
        latest = data.removeAssigneesFromAssignable?.assignable ?? latest;
        if (latest) {
          const currentIds = new Set(toAssignees(latest.assignedActors).map((a) => a.id));
          const stuck = input.removeAssigneeIds.filter((id) => currentIds.has(id));
          if (stuck.length > 0) {
            warnings.push("GitHub did not remove one or more assignees.");
          }
        }
      }

      if (!latest) throw new GitHubApiError("GitHub did not update the issue", null);

      return {
        id: latest.id,
        state: toGitHubState(latest.state, latest.stateReason),
        assignees: toAssignees(latest.assignedActors),
        warning: warnings.length > 0 ? warnings.join(" ") : null,
      };
    },
  };
}
