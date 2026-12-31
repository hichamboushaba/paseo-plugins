import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import path from "node:path";
import { CredentialStore } from "./server/credentials.js";
import {
  fetchCatalog,
  fetchIssueDetail,
  fetchIssues,
  fetchTeamFacets,
  fetchViewer,
  createComment,
  transitionToInProgress,
  updateIssue,
} from "./server/linear.js";
import { inspectProjectGit, matchProjectsToPrs } from "./server/git.js";
import { issueDeskSettings } from "./shared/settings.js";
import {
  addCommentRpc,
  clearApiKeyRpc,
  connectionStatusRpc,
  getIssueDetailRpc,
  inspectProjectGitRpc,
  listCatalogRpc,
  listIssuesRpc,
  markInProgressRpc,
  matchProjectsToPrsRpc,
  saveApiKeyRpc,
  teamFacetsRpc,
  updateIssueRpc,
} from "./shared/rpc.js";

/** Project folders come from the caller's own project list, so the caller cannot name an arbitrary path. */
async function callerProjects(context: PluginHandlerContext) {
  const { projects } = await context.paseo.projects.list();
  return projects.map((project) => ({ id: project.projectId, rootPath: project.projectRootPath }));
}

export default function contribute(server: PluginServerContext) {
  const credentials = new CredentialStore({ file: path.join(server.dataDir, "credentials.json") });
  server.registerSettings(issueDeskSettings);

  async function requireApiKey(): Promise<string> {
    const resolved = await credentials.resolve();
    if (!resolved) throw new Error("Add a Linear API key first.");
    return resolved.apiKey;
  }

  server.handle(connectionStatusRpc, async () => {
    const resolved = await credentials.resolve();
    if (!resolved) return { connected: false, source: "none" as const, keyHint: null, viewerName: null };
    // The key is present; the viewer name is best-effort so an unreachable Linear still reports a saved key.
    const viewerName = await fetchViewer(resolved.apiKey).then(
      (viewer) => viewer.displayName,
      () => null,
    );
    return {
      connected: true,
      source: resolved.source,
      keyHint: credentials.keyHint(resolved.apiKey),
      viewerName,
    };
  });

  server.handle(saveApiKeyRpc, async (input) => {
    const apiKey = input.apiKey.trim();
    if (!apiKey) throw new Error("API key is required");
    // Validate before saving so a mistyped key never replaces a working one.
    const viewer = await fetchViewer(apiKey);
    await credentials.save(apiKey);
    return { ok: true, viewerName: viewer.displayName, keyHint: credentials.keyHint(apiKey) };
  });

  server.handle(clearApiKeyRpc, async () => {
    await credentials.clear();
    return { ok: true };
  });

  server.handle(listCatalogRpc, async () => fetchCatalog(await requireApiKey()));

  server.handle(teamFacetsRpc, async ({ teamId }) => fetchTeamFacets(await requireApiKey(), teamId));

  server.handle(listIssuesRpc, async (input) => fetchIssues(await requireApiKey(), input));

  server.handle(getIssueDetailRpc, async (input) => fetchIssueDetail(await requireApiKey(), input.id));

  server.handle(addCommentRpc, async (input) => createComment(await requireApiKey(), input.issueId, input.body));

  server.handle(updateIssueRpc, async (input) => updateIssue(await requireApiKey(), input));

  server.handle(markInProgressRpc, async (input) =>
    transitionToInProgress(await requireApiKey(), input.issueId),
  );

  server.handle(inspectProjectGitRpc, async (input, context) => {
    const project = (await callerProjects(context)).find((entry) => entry.id === input.projectId);
    if (!project) throw new Error("Unknown project");
    return inspectProjectGit({ rootPath: project.rootPath, branchName: input.branchName, linkedPrs: input.linkedPrs });
  });

  server.handle(matchProjectsToPrsRpc, async (input, context) =>
    matchProjectsToPrs({ prRepos: input.prRepos, projects: await callerProjects(context) }),
  );

  return () => {};
}
