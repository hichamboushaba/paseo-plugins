import type {
  AssigneeScope,
  CatalogCycle,
  CatalogLabel,
  FilterCatalog,
  IssueComment,
  IssueDetail,
  IssueLabel,
  IssuePerson,
  IssueProject,
  IssueRef,
  IssueRelation,
  IssueCycle,
  IssueStateType,
  IssueSummary,
  IssueTeam,
  LinkedPr,
  SortField,
} from "../shared/types.js";

const LINEAR_ENDPOINT = "https://api.linear.app/graphql";
const REQUEST_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 50;
const CLOSED_STATE_TYPES = ["completed", "canceled"];

// @types/node 22 does not declare AbortSignal.timeout under this tsconfig's lib, but Node 22 provides it.
const timeoutSignal = (ms: number): AbortSignal =>
  (AbortSignal as unknown as { timeout(ms: number): AbortSignal }).timeout(ms);

export interface LinearOptions {
  fetch?: typeof fetch;
  endpoint?: string;
}

export class LinearApiError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null) {
    super(message);
    this.name = "LinearApiError";
    this.status = status;
  }
}

export interface IssueListFilters {
  assigneeScope: AssigneeScope;
  search: string;
  teamId: string | null;
  cycleFilter: string;
  labelId: string | null;
  includeClosed: boolean;
  sortField: SortField;
  after: string | null;
}

interface Connection<T> {
  nodes: T[];
}

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

interface RawState {
  id: string;
  name: string;
  type: IssueStateType;
  color: string;
  position: number;
}

interface RawAttachment {
  id: string;
  url: string;
  title: string;
  metadata?: Record<string, unknown> | null;
}

interface RawRef {
  id: string;
  identifier: string;
  title: string;
  priorityLabel: string;
  assignee: { name: string } | null;
  state: RawState;
}

interface RawIssueBase {
  id: string;
  identifier: string;
  title: string;
  url: string;
  branchName: string;
  priority: number;
  priorityLabel: string;
  dueDate: string | null;
  updatedAt: string;
  createdAt: string;
  state: RawState;
  team: IssueTeam;
  assignee: IssuePerson | null;
  project: IssueProject | null;
  cycle: IssueCycle | null;
  labels: Connection<IssueLabel>;
  attachments: Connection<RawAttachment>;
}

interface RawIssueSummary extends RawIssueBase {
  children: Connection<{ id: string }>;
}

interface RawIssueDetail extends RawIssueBase {
  description: string | null;
  parent: RawRef | null;
  children: Connection<RawRef>;
  relations: Connection<{ id: string; type: string; relatedIssue: RawRef }>;
  inverseRelations: Connection<{ id: string; type: string; issue: RawRef }>;
  comments: Connection<{
    id: string;
    body: string;
    createdAt: string;
    user: { name: string; displayName: string } | null;
    botActor: { name: string } | null;
  }>;
}

const ISSUE_BASE_FIELDS = `
  id identifier title url branchName priority priorityLabel dueDate updatedAt createdAt
  state { id name type color position }
  team { id key name }
  assignee { id name displayName }
  project { id name }
  cycle { id number name isActive isNext isPrevious }
  labels(first: 25) { nodes { id name color } }
  attachments(first: 25) { nodes { id url title metadata } }
`;

const REF_FIELDS = `id identifier title priorityLabel assignee { name } state { id name type color position }`;

const VIEWER_QUERY = `query IssueDeskViewer { viewer { id name displayName } }`;

const CATALOG_QUERY = `
  query IssueDeskCatalog {
    viewer { id name displayName }
    teams(first: 100) {
      nodes {
        id key name
        cycles(first: 10, filter: { or: [{ isActive: { eq: true } }, { isNext: { eq: true } }, { isPrevious: { eq: true } }] }) {
          nodes { id number name isActive isNext isPrevious startsAt endsAt }
        }
      }
    }
    issueLabels(first: 250) { nodes { id name color team { id } } }
  }
`;

const ISSUES_QUERY = `
  query IssueDeskIssues($first: Int!, $after: String, $filter: IssueFilter, $orderBy: PaginationOrderBy) {
    issues(first: $first, after: $after, filter: $filter, orderBy: $orderBy) {
      nodes { ${ISSUE_BASE_FIELDS} children(first: 50) { nodes { id } } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const ISSUE_DETAIL_QUERY = `
  query IssueDeskIssueDetail($id: String!) {
    issue(id: $id) {
      ${ISSUE_BASE_FIELDS}
      description
      parent { ${REF_FIELDS} }
      children(first: 50) { nodes { ${REF_FIELDS} } }
      relations(first: 50) { nodes { id type relatedIssue { ${REF_FIELDS} } } }
      inverseRelations(first: 50) { nodes { id type issue { ${REF_FIELDS} } } }
      comments(first: 100) { nodes { id body createdAt user { name displayName } botActor { name } } }
    }
  }
`;

const COMMENT_CREATE_MUTATION = `
  mutation IssueDeskCommentCreate($input: CommentCreateInput!) {
    commentCreate(input: $input) {
      success
      comment { id body createdAt user { name displayName } botActor { name } }
    }
  }
`;

const ISSUE_STATE_QUERY = `
  query IssueDeskIssueState($id: String!) {
    issue(id: $id) {
      id
      state { id name type }
      team { states(first: 100) { nodes { id name type position } } }
    }
  }
`;

const ISSUE_UPDATE_MUTATION = `
  mutation IssueDeskIssueUpdate($id: String!, $input: IssueUpdateInput!) {
    issueUpdate(id: $id, input: $input) {
      success
      issue { id state { name } }
    }
  }
`;

async function request<T>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown>,
  options: LinearOptions,
): Promise<T> {
  const send = options.fetch ?? fetch;
  let response: Response;
  try {
    response = await send(options.endpoint ?? LINEAR_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: apiKey },
      body: JSON.stringify({ query, variables }),
      signal: timeoutSignal(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new LinearApiError("Linear did not respond within 15 seconds", null);
    }
    throw error;
  }

  if (response.status === 401 || response.status === 403) {
    throw new LinearApiError("Linear rejected the API key", response.status);
  }
  if (response.status === 429) {
    throw new LinearApiError("Linear rate limit reached", 429);
  }

  const payload = (await response.json().catch(() => null)) as {
    data?: T | null;
    errors?: { message: string }[];
  } | null;
  if (payload?.errors?.length) {
    throw new LinearApiError(payload.errors.map((error) => error.message).join("; "), response.status);
  }
  if (!response.ok) {
    throw new LinearApiError(`Linear request failed with HTTP ${response.status}`, response.status);
  }
  if (!payload?.data) {
    throw new LinearApiError("Linear returned no data", response.status);
  }
  return payload.data;
}

export function parseGitHubPrUrl(url: string): { repo: string; number: number } | null {
  const match = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(url.trim());
  if (!match) return null;
  return { repo: `${match[1]}/${match[2]}`, number: Number(match[3]) };
}

function linkedPrsFrom(attachments: readonly RawAttachment[]): LinkedPr[] {
  const seen = new Set<string>();
  const prs: LinkedPr[] = [];
  for (const attachment of attachments) {
    const parsed = parseGitHubPrUrl(attachment.url);
    if (!parsed || seen.has(attachment.url)) continue;
    seen.add(attachment.url);
    const status = attachment.metadata?.status;
    prs.push({
      id: attachment.id,
      title: attachment.title,
      url: attachment.url,
      number: parsed.number,
      repo: parsed.repo,
      status: typeof status === "string" ? status : null,
    });
  }
  return prs;
}

function toSummary(raw: RawIssueSummary): IssueSummary {
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: raw.title,
    url: raw.url,
    branchName: raw.branchName,
    priority: raw.priority,
    priorityLabel: raw.priorityLabel,
    dueDate: raw.dueDate,
    updatedAt: raw.updatedAt,
    createdAt: raw.createdAt,
    state: raw.state,
    team: raw.team,
    assignee: raw.assignee,
    project: raw.project,
    cycle: raw.cycle,
    labels: raw.labels.nodes,
    linkedPrs: linkedPrsFrom(raw.attachments.nodes),
    subIssueCount: raw.children.nodes.length,
  };
}

function toRef(raw: RawRef): IssueRef {
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: raw.title,
    stateName: raw.state.name,
    stateType: raw.state.type,
    stateColor: raw.state.color,
    priorityLabel: raw.priorityLabel,
    assigneeName: raw.assignee?.name ?? null,
  };
}

function parseIdentifier(search: string): { teamKey: string; number: number } | null {
  const match = /^([a-z][a-z0-9]*)-(\d+)$/i.exec(search);
  return match ? { teamKey: match[1], number: Number(match[2]) } : null;
}

function cycleClause(cycleFilter: string): Record<string, unknown> | null {
  const value = cycleFilter.trim();
  if (!value || value === "any") return null;
  if (value === "current") return { isActive: { eq: true } };
  if (value === "next") return { isNext: { eq: true } };
  if (value === "previous") return { isPrevious: { eq: true } };
  if (value === "none") return { null: true };
  const id = value.startsWith("cycle:") ? value.slice("cycle:".length) : value;
  return id ? { id: { eq: id } } : null;
}

function buildIssueFilter(filters: IssueListFilters): Record<string, unknown> {
  const search = filters.search.trim();

  // An issue key such as WOO-1234 is an exact lookup: it ignores the other filters so the ticket is always found.
  const identifier = parseIdentifier(search);
  if (identifier) {
    return {
      or: [
        { team: { key: { eqIgnoreCase: identifier.teamKey } }, number: { eq: identifier.number } },
        { title: { containsIgnoreCase: search } },
      ],
    };
  }

  const filter: Record<string, unknown> = {};
  if (filters.assigneeScope === "mine") filter.assignee = { isMe: { eq: true } };
  if (filters.assigneeScope === "unassigned") filter.assignee = { null: true };
  if (!filters.includeClosed) filter.state = { type: { nin: CLOSED_STATE_TYPES } };
  if (filters.teamId) filter.team = { id: { eq: filters.teamId } };
  if (filters.labelId) filter.labels = { some: { id: { eq: filters.labelId } } };
  const cycle = cycleClause(filters.cycleFilter);
  if (cycle) filter.cycle = cycle;
  if (search) {
    filter.or = [{ title: { containsIgnoreCase: search } }, { description: { containsIgnoreCase: search } }];
  }
  return filter;
}

function priorityRank(priority: number): number {
  // Linear: 1 urgent, 2 high, 3 medium, 4 low, 0 no priority (last).
  return priority === 0 ? 5 : priority;
}

// Linear only orders by createdAt/updatedAt, so priority and due date are sorted within the fetched page.
function sortPage(issues: IssueSummary[], sortField: SortField): IssueSummary[] {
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
  return issues;
}

export async function fetchViewer(apiKey: string, options: LinearOptions = {}): Promise<IssuePerson> {
  const data = await request<{ viewer: IssuePerson }>(apiKey, VIEWER_QUERY, {}, options);
  const { id, name, displayName } = data.viewer;
  return { id, name, displayName };
}

export async function fetchCatalog(apiKey: string, options: LinearOptions = {}): Promise<FilterCatalog> {
  type RawCycle = Omit<CatalogCycle, "teamId" | "teamKey">;
  const data = await request<{
    viewer: IssuePerson | null;
    teams: Connection<IssueTeam & { cycles: Connection<RawCycle> }>;
    issueLabels: Connection<{ id: string; name: string; color: string; team: { id: string } | null }>;
  }>(apiKey, CATALOG_QUERY, {}, options);

  const teams = data.teams.nodes.map(({ id, key, name }) => ({ id, key, name }));
  const cycles: CatalogCycle[] = data.teams.nodes.flatMap((team) =>
    team.cycles.nodes.map((cycle) => ({ ...cycle, teamId: team.id, teamKey: team.key })),
  );
  const labels: CatalogLabel[] = data.issueLabels.nodes.map((label) => ({
    id: label.id,
    name: label.name,
    color: label.color,
    teamId: label.team?.id ?? null,
  }));
  return { viewer: data.viewer, teams, cycles, labels };
}

export async function fetchIssues(
  apiKey: string,
  filters: IssueListFilters,
  options: LinearOptions = {},
): Promise<{ issues: IssueSummary[]; hasNextPage: boolean; endCursor: string | null }> {
  const data = await request<{ issues: Connection<RawIssueSummary> & { pageInfo: PageInfo } }>(
    apiKey,
    ISSUES_QUERY,
    {
      first: PAGE_SIZE,
      after: filters.after,
      filter: buildIssueFilter(filters),
      orderBy: filters.sortField === "created" ? "createdAt" : "updatedAt",
    },
    options,
  );
  return {
    issues: sortPage(data.issues.nodes.map(toSummary), filters.sortField),
    hasNextPage: data.issues.pageInfo.hasNextPage,
    endCursor: data.issues.pageInfo.endCursor,
  };
}

export async function fetchIssueDetail(
  apiKey: string,
  id: string,
  options: LinearOptions = {},
): Promise<IssueDetail> {
  const data = await request<{ issue: RawIssueDetail | null }>(apiKey, ISSUE_DETAIL_QUERY, { id }, options);
  const raw = data.issue;
  if (!raw) throw new LinearApiError("Linear issue not found", null);

  const comments: IssueComment[] = raw.comments.nodes
    .map((comment) => ({
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt,
      authorName: comment.user?.displayName ?? comment.user?.name ?? comment.botActor?.name ?? "Unknown",
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const relations: IssueRelation[] = [
    ...raw.relations.nodes.map((rel) => ({
      id: rel.id,
      type: rel.type,
      direction: "outgoing" as const,
      issue: toRef(rel.relatedIssue),
    })),
    ...raw.inverseRelations.nodes.map((rel) => ({
      id: rel.id,
      type: rel.type,
      direction: "incoming" as const,
      issue: toRef(rel.issue),
    })),
  ];

  return {
    ...toSummary(raw),
    description: raw.description,
    parent: raw.parent ? toRef(raw.parent) : null,
    children: raw.children.nodes.map(toRef),
    relations,
    comments,
  };
}

export async function createComment(
  apiKey: string,
  issueId: string,
  body: string,
  options: LinearOptions = {},
): Promise<IssueComment> {
  const data = await request<{
    commentCreate: {
      success: boolean;
      comment: { id: string; body: string; createdAt: string; user: { name: string; displayName: string } | null; botActor: { name: string } | null } | null;
    };
  }>(apiKey, COMMENT_CREATE_MUTATION, { input: { issueId, body } }, options);

  const { success, comment } = data.commentCreate;
  if (!success || !comment) throw new LinearApiError("Linear did not save the comment", null);
  return {
    id: comment.id,
    body: comment.body,
    createdAt: comment.createdAt,
    authorName: comment.user?.displayName ?? comment.user?.name ?? comment.botActor?.name ?? "Unknown",
  };
}

export async function transitionToInProgress(
  apiKey: string,
  issueId: string,
  options: LinearOptions = {},
): Promise<{ changed: boolean; stateName: string | null; warning: string | null }> {
  const data = await request<{
    issue: {
      id: string;
      state: RawState;
      team: { states: Connection<Pick<RawState, "id" | "name" | "type" | "position">> };
    } | null;
  }>(apiKey, ISSUE_STATE_QUERY, { id: issueId }, options);
  const issue = data.issue;
  if (!issue) throw new LinearApiError("Linear issue not found", null);

  const current = issue.state;
  if (current.type === "started" || current.type === "completed" || current.type === "canceled") {
    return { changed: false, stateName: current.name, warning: null };
  }

  const started = issue.team.states.nodes.filter((state) => state.type === "started");
  if (started.length === 0) {
    return { changed: false, stateName: null, warning: "Team has no started workflow state" };
  }
  const target =
    started.find((state) => state.name.toLowerCase() === "in progress") ??
    [...started].sort((a, b) => a.position - b.position)[0];

  try {
    const update = await request<{ issueUpdate: { success: boolean } }>(
      apiKey,
      ISSUE_UPDATE_MUTATION,
      { id: issueId, input: { stateId: target.id } },
      options,
    );
    if (!update.issueUpdate.success) {
      throw new LinearApiError("Linear did not move the issue to In Progress", null);
    }
  } catch (error) {
    if (error instanceof LinearApiError) {
      return { changed: false, stateName: null, warning: error.message };
    }
    throw error;
  }
  return { changed: true, stateName: target.name, warning: null };
}
