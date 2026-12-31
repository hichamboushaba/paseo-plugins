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
  IssueState,
  IssueSummary,
  IssueTeam,
  LinkedPr,
  SortField,
  TeamFacets,
} from "../shared/types.js";
import { LABEL_NAME_PREFIX, normalizeStateType, STATE_TYPE_ORDER } from "../shared/types.js";
import { sortIssues } from "../shared/sort.js";

const LINEAR_ENDPOINT = "https://api.linear.app/graphql";
const REQUEST_TIMEOUT_MS = 15_000;
const PAGE_SIZE = 50;
// Linear rejects queries above 10,000 complexity points, so the catalog is read in small pages and capped.
const CATALOG_TEAM_PAGE_SIZE = 100;
const CATALOG_TEAM_MAX_PAGES = 20;
const CATALOG_LABEL_PAGE_SIZE = 250;
const CATALOG_LABEL_MAX_PAGES = 12;
const CLOSED_STATE_TYPES = ["completed", "canceled", "duplicate"];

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
  type: string;
  color: string;
  position: number;
}

interface RawMember {
  id: string;
  name: string;
  displayName: string;
  active?: boolean;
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

const CYCLE_FILTER = `filter: { or: [{ isActive: { eq: true } }, { isNext: { eq: true } }, { isPrevious: { eq: true } }] }`;
const CYCLE_FIELDS = `id number name isActive isNext isPrevious startsAt endsAt`;

// Cycles are nested only under the viewer's own teams. Nesting them under every team exceeds the complexity cap.
const CATALOG_VIEWER_QUERY = `
  query IssueDeskCatalogViewer {
    viewer {
      id name displayName
      teamMemberships(first: 50) {
        nodes {
          team {
            id key name
            cycles(first: 10, ${CYCLE_FILTER}) { nodes { ${CYCLE_FIELDS} } }
          }
        }
      }
    }
  }
`;

const CATALOG_TEAMS_QUERY = `
  query IssueDeskCatalogTeams($after: String) {
    teams(first: ${CATALOG_TEAM_PAGE_SIZE}, after: $after) {
      nodes { id key name }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

// Label groups (isGroup) are folder headers, so they are left out. The parent name is the group a label sits in.
const LABEL_FIELDS = `id name color team { id key } parent { name }`;

const CATALOG_LABELS_QUERY = `
  query IssueDeskCatalogLabels($after: String) {
    issueLabels(first: ${CATALOG_LABEL_PAGE_SIZE}, after: $after, filter: { team: { null: true }, isGroup: { eq: false } }) {
      nodes { ${LABEL_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const MEMBER_TEAM_LABELS_QUERY = `
  query IssueDeskMemberTeamLabels($teamIds: [ID!]!, $after: String) {
    issueLabels(first: ${CATALOG_LABEL_PAGE_SIZE}, after: $after, filter: { team: { id: { in: $teamIds } }, isGroup: { eq: false } }) {
      nodes { ${LABEL_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

// Labels are read separately, because a team's labels are listed with the workspace's own labels otherwise.
const TEAM_FACETS_QUERY = `
  query IssueDeskTeamFacets($id: String!) {
    team(id: $id) {
      id key
      cycles(first: 10, ${CYCLE_FILTER}) { nodes { ${CYCLE_FIELDS} } }
      states(first: 100) { nodes { id name type color position } }
      members(first: 100, filter: { active: { eq: true } }) { nodes { id name displayName active } }
    }
  }
`;

const TEAM_LABELS_QUERY = `
  query IssueDeskTeamLabels($id: ID!, $after: String) {
    issueLabels(first: ${CATALOG_LABEL_PAGE_SIZE}, after: $after, filter: { team: { id: { eq: $id } }, isGroup: { eq: false } }) {
      nodes { ${LABEL_FIELDS} }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

const ISSUES_QUERY = `
  query IssueDeskIssues($first: Int!, $after: String, $filter: IssueFilter, $orderBy: PaginationOrderBy) {
    issues(first: $first, after: $after, filter: $filter, orderBy: $orderBy) {
      nodes { ${ISSUE_BASE_FIELDS} }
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
    }
  }
`;

const UPDATE_ISSUE_MUTATION = `
  mutation IssueDeskUpdateIssue($id: String!, $input: IssueUpdateInput!) {
    issueUpdate(id: $id, input: $input) {
      success
      issue {
        id
        state { id name type color position }
        assignee { id name displayName }
      }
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

function toSummary(raw: RawIssueBase): IssueSummary {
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
    state: { ...raw.state, type: normalizeStateType(raw.state.type) },
    team: raw.team,
    assignee: raw.assignee,
    project: raw.project,
    cycle: raw.cycle,
    labels: raw.labels.nodes,
    linkedPrs: linkedPrsFrom(raw.attachments.nodes),
  };
}

function toRef(raw: RawRef): IssueRef {
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: raw.title,
    stateName: raw.state.name,
    stateType: normalizeStateType(raw.state.type),
    stateColor: raw.state.color,
    priorityLabel: raw.priorityLabel,
    assigneeName: raw.assignee?.name ?? null,
  };
}

function parseIdentifier(search: string): { teamKey: string; number: number } | null {
  const match = /^([a-z][a-z0-9]*)-(\d+)$/i.exec(search);
  if (!match) return null;
  const number = Number(match[2]);
  // Linear issue numbers are 32-bit integers. Anything larger is plain text, such as a long number.
  if (!Number.isSafeInteger(number) || number <= 0 || number > 2_147_483_647) return null;
  return { teamKey: match[1], number };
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
  // Text that only looks like a key, such as http-500 or utf-8, still matches titles and descriptions.
  const identifier = parseIdentifier(search);
  if (identifier) {
    return {
      or: [
        { team: { key: { eqIgnoreCase: identifier.teamKey } }, number: { eq: identifier.number } },
        { title: { containsIgnoreCase: search } },
        { description: { containsIgnoreCase: search } },
      ],
    };
  }

  const filter: Record<string, unknown> = {};
  if (filters.assigneeScope === "mine") filter.assignee = { isMe: { eq: true } };
  if (filters.assigneeScope === "unassigned") filter.assignee = { null: true };
  if (!filters.includeClosed) filter.state = { type: { nin: CLOSED_STATE_TYPES } };
  if (filters.teamId) filter.team = { id: { eq: filters.teamId } };
  if (filters.labelId) {
    const label = filters.labelId.startsWith(LABEL_NAME_PREFIX)
      ? { name: { eq: filters.labelId.slice(LABEL_NAME_PREFIX.length) } }
      : { id: { eq: filters.labelId } };
    filter.labels = { some: label };
  }
  const cycle = cycleClause(filters.cycleFilter);
  if (cycle) filter.cycle = cycle;
  if (search) {
    filter.or = [{ title: { containsIgnoreCase: search } }, { description: { containsIgnoreCase: search } }];
  }
  return filter;
}

export async function fetchViewer(apiKey: string, options: LinearOptions = {}): Promise<IssuePerson> {
  const data = await request<{ viewer: IssuePerson }>(apiKey, VIEWER_QUERY, {}, options);
  const { id, name, displayName } = data.viewer;
  return { id, name, displayName };
}

type RawCycle = Omit<CatalogCycle, "teamId" | "teamKey">;
type Page<T> = Connection<T> & { pageInfo: PageInfo };
interface RawCatalogLabel {
  id: string;
  name: string;
  color: string;
  team: { id: string; key: string } | null;
  parent: { name: string } | null;
}

function toCatalogLabel(label: RawCatalogLabel): CatalogLabel {
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    teamId: label.team?.id ?? null,
    teamKey: label.team?.key ?? null,
    groupName: label.parent?.name ?? null,
  };
}

/** Reads pages until Linear reports no more, or until `maxPages` pages have been read. */
async function readAllPages<T>(
  readPage: (after: string | null) => Promise<Page<T>>,
  maxPages: number,
): Promise<T[]> {
  const nodes: T[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page += 1) {
    const connection = await readPage(after);
    nodes.push(...connection.nodes);
    if (!connection.pageInfo.hasNextPage || !connection.pageInfo.endCursor) break;
    after = connection.pageInfo.endCursor;
  }
  return nodes;
}

export async function fetchCatalog(apiKey: string, options: LinearOptions = {}): Promise<FilterCatalog> {
  const viewerPromise = request<{
    viewer: IssuePerson & { teamMemberships: Connection<{ team: IssueTeam & { cycles: Connection<RawCycle> } }> };
  }>(apiKey, CATALOG_VIEWER_QUERY, {}, options);
  const teamsPromise = readAllPages(
    (after) =>
      request<{ teams: Page<IssueTeam> }>(apiKey, CATALOG_TEAMS_QUERY, { after }, options).then((data) => data.teams),
    CATALOG_TEAM_MAX_PAGES,
  );
  const workspaceLabelsPromise = readAllPages(
    (after) =>
      request<{ issueLabels: Page<RawCatalogLabel> }>(apiKey, CATALOG_LABELS_QUERY, { after }, options).then(
        (data) => data.issueLabels,
      ),
    CATALOG_LABEL_MAX_PAGES,
  );
  // The member team IDs come from the viewer query, so these labels wait for it and nothing else.
  const memberLabelsPromise = viewerPromise.then((data) => {
    const teamIds = data.viewer.teamMemberships.nodes.map((membership) => membership.team.id);
    if (teamIds.length === 0) return [];
    return readAllPages(
      (after) =>
        request<{ issueLabels: Page<RawCatalogLabel> }>(
          apiKey,
          MEMBER_TEAM_LABELS_QUERY,
          { teamIds, after },
          options,
        ).then((data) => data.issueLabels),
      CATALOG_LABEL_MAX_PAGES,
    );
  });
  const [viewerData, teamNodes, workspaceLabelNodes, memberLabelNodes] = await Promise.all([
    viewerPromise,
    teamsPromise,
    workspaceLabelsPromise,
    memberLabelsPromise,
  ]);

  const { id, name, displayName } = viewerData.viewer;
  const memberTeams = viewerData.viewer.teamMemberships.nodes.map((membership) => membership.team);

  // A member team is always listed, even if it fell outside the paged team list.
  const teamsById = new Map<string, IssueTeam>();
  for (const team of teamNodes) teamsById.set(team.id, { id: team.id, key: team.key, name: team.name, isMember: false });
  for (const team of memberTeams) teamsById.set(team.id, { id: team.id, key: team.key, name: team.name, isMember: true });
  const teams = [...teamsById.values()].sort(
    (a, b) => (a.isMember ? 0 : 1) - (b.isMember ? 0 : 1) || a.name.localeCompare(b.name),
  );

  const cycles: CatalogCycle[] = memberTeams.flatMap((team) =>
    team.cycles.nodes.map((cycle) => ({ ...cycle, teamId: team.id, teamKey: team.key })),
  );
  const labelsById = new Map<string, RawCatalogLabel>();
  for (const label of [...workspaceLabelNodes, ...memberLabelNodes]) labelsById.set(label.id, label);
  const labels = [...labelsById.values()].map(toCatalogLabel).sort((a, b) => a.name.localeCompare(b.name));
  return { viewer: { id, name, displayName }, teams, cycles, labels };
}

/**
 * A team's cycles, workflow states, active members, and team-scoped labels, fetched when the user picks that team.
 * The facets and the labels are separate requests, so the labels never mix with the workspace's own labels.
 */
export async function fetchTeamFacets(
  apiKey: string,
  teamId: string,
  options: LinearOptions = {},
): Promise<TeamFacets> {
  const facetsPromise = request<{
    team: {
      id: string;
      key: string;
      cycles: Connection<RawCycle>;
      states: Connection<RawState>;
      members: Connection<RawMember>;
    } | null;
  }>(apiKey, TEAM_FACETS_QUERY, { id: teamId }, options);
  const labelsPromise = readAllPages(
    (after) =>
      request<{ issueLabels: Page<RawCatalogLabel> }>(apiKey, TEAM_LABELS_QUERY, { id: teamId, after }, options).then(
        (data) => data.issueLabels,
      ),
    CATALOG_LABEL_MAX_PAGES,
  );
  const [data, labelNodes] = await Promise.all([facetsPromise, labelsPromise]);
  if (!data.team) throw new LinearApiError("Linear team not found", null);
  const team = data.team;

  const states: IssueState[] = team.states.nodes
    .map((state) => ({ ...state, type: normalizeStateType(state.type) }))
    .sort(
      (a, b) =>
        STATE_TYPE_ORDER[a.type] - STATE_TYPE_ORDER[b.type] || a.position - b.position || a.name.localeCompare(b.name),
    );

  const membersById = new Map<string, IssuePerson>();
  for (const member of team.members.nodes) {
    if (member.active === false || membersById.has(member.id)) continue;
    membersById.set(member.id, { id: member.id, name: member.name, displayName: member.displayName });
  }
  const members = [...membersById.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));

  return {
    cycles: team.cycles.nodes.map((cycle) => ({ ...cycle, teamId, teamKey: team.key })),
    labels: labelNodes.map(toCatalogLabel).sort((a, b) => a.name.localeCompare(b.name)),
    states,
    members,
  };
}

/** Sets a new workflow state and/or assignee. Pass `assigneeId: null` to unassign. */
export async function updateIssue(
  apiKey: string,
  input: { issueId: string; stateId?: string; assigneeId?: string | null },
  options: LinearOptions = {},
): Promise<{ id: string; state: IssueState; assignee: IssuePerson | null }> {
  const update: Record<string, unknown> = {};
  if (input.stateId !== undefined) update.stateId = input.stateId;
  if (input.assigneeId !== undefined) update.assigneeId = input.assigneeId;

  const data = await request<{
    issueUpdate: {
      success: boolean;
      issue: { id: string; state: RawState; assignee: IssuePerson | null } | null;
    };
  }>(apiKey, UPDATE_ISSUE_MUTATION, { id: input.issueId, input: update }, options);

  const { success, issue } = data.issueUpdate;
  if (!success || !issue) throw new LinearApiError("Linear did not update the issue", null);
  return {
    id: issue.id,
    state: { ...issue.state, type: normalizeStateType(issue.state.type) },
    assignee: issue.assignee,
  };
}

export async function fetchIssues(
  apiKey: string,
  filters: IssueListFilters,
  options: LinearOptions = {},
): Promise<{ issues: IssueSummary[]; hasNextPage: boolean; endCursor: string | null }> {
  const data = await request<{ issues: Connection<RawIssueBase> & { pageInfo: PageInfo } }>(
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
    issues: sortIssues(data.issues.nodes.map(toSummary), filters.sortField),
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
  if (current.type === "started" || CLOSED_STATE_TYPES.includes(current.type)) {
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
