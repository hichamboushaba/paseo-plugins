import type {
  AssigneeScope,
  ContainerFacets,
  FilterCatalog,
  IssueComment,
  IssueDetail,
  IssuePerson,
  IssueState,
  IssueSummary,
  ProviderId,
  SortField,
} from "../../shared/types.js";

export interface ResolvedGitHubRepo {
  /** Canonical owner/name (resolved through renames and forks whose issues live on the parent). */
  repo: string;
  /** Whether this repo came from a Paseo project on this host (vs an extra configured repo). */
  isPaseoProject: boolean;
}

export interface ProviderRequestContext {
  token: string;
  /** Caller-scoped GitHub repos (Paseo projects + extraRepos). Unused by Linear. */
  repos?: readonly ResolvedGitHubRepo[];
  /** Non-fatal discovery warning (for example, an inaccessible extra repo). */
  discoveryWarning?: string | null;
}

export interface IssueListFilters {
  assigneeScope: AssigneeScope;
  search: string;
  containerId: string | null;
  periodFilter: string;
  labelName: string | null;
  includeClosed: boolean;
  sortField: SortField;
  after: string | null;
}

export interface IssuePage {
  issues: IssueSummary[];
  hasNextPage: boolean;
  endCursor: string | null;
  warning?: string | null;
}

export interface IssueUpdateInput {
  issueId: string;
  stateId?: string;
  addAssigneeIds?: readonly string[];
  removeAssigneeIds?: readonly string[];
}

export interface IssueUpdateResult {
  id: string;
  state: IssueState;
  assignees: IssuePerson[];
  warning?: string | null;
}

export interface IssueProvider {
  readonly id: ProviderId;
  fetchViewer(token: string): Promise<IssuePerson>;
  fetchCatalog(ctx: ProviderRequestContext): Promise<FilterCatalog>;
  fetchContainerFacets(containerId: string, ctx: ProviderRequestContext): Promise<ContainerFacets>;
  fetchIssues(filters: IssueListFilters, ctx: ProviderRequestContext): Promise<IssuePage>;
  fetchIssueDetail(id: string, ctx: ProviderRequestContext): Promise<IssueDetail>;
  createComment(issueId: string, body: string, ctx: ProviderRequestContext): Promise<IssueComment>;
  updateIssue(input: IssueUpdateInput, ctx: ProviderRequestContext): Promise<IssueUpdateResult>;
  searchMembers?(containerId: string, query: string, ctx: ProviderRequestContext): Promise<IssuePerson[]>;
}

// @types/node 22 does not declare AbortSignal.timeout under this tsconfig's lib, but Node 22 provides it.
export function timeoutSignal(ms: number): AbortSignal {
  return (AbortSignal as unknown as { timeout(ms: number): AbortSignal }).timeout(ms);
}
