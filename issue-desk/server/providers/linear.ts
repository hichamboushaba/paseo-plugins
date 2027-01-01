import {
  createComment,
  fetchCatalog,
  fetchIssueDetail,
  fetchIssues,
  fetchTeamFacets,
  fetchViewer,
  updateIssue,
  type LinearOptions,
} from "../linear.js";
import type { IssueProvider } from "./types.js";

export function createLinearProvider(options: LinearOptions = {}): IssueProvider {
  return {
    id: "linear",
    fetchViewer: (token) => fetchViewer(token, options),
    fetchCatalog: (ctx) => fetchCatalog(ctx.token, options),
    fetchContainerFacets: (containerId, ctx) => fetchTeamFacets(ctx.token, containerId, options),
    fetchIssues: (filters, ctx) => fetchIssues(ctx.token, filters, options),
    fetchIssueDetail: (id, ctx) => fetchIssueDetail(ctx.token, id, options),
    createComment: (issueId, body, ctx) => createComment(ctx.token, issueId, body, options),
    updateIssue: (input, ctx) => updateIssue(ctx.token, input, options),
  };
}
