import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { createHash } from "node:crypto";
import path from "node:path";
import { CredentialStore, GitHubCredentialStore } from "./server/credentials.js";
import { discoverProjectGitHubRepos, inspectProjectGit, matchProjectsToRepos } from "./server/git.js";
import { transitionToInProgress } from "./server/linear.js";
import {
  createGitHubProvider,
  GitHubApiError,
  resolveGitHubRepos,
  type RepoResolutionResult,
} from "./server/providers/github.js";
import { createLinearProvider } from "./server/providers/linear.js";
import type { IssueProvider, ProviderRequestContext, ResolvedGitHubRepo } from "./server/providers/types.js";
import {
  addCommentRpc,
  clearApiKeyRpc,
  connectionStatusRpc,
  containerFacetsRpc,
  enableGhCliRpc,
  getIssueDetailRpc,
  inspectProjectGitRpc,
  listCatalogRpc,
  listIssuesRpc,
  markInProgressRpc,
  matchProjectsToReposRpc,
  saveApiKeyRpc,
  searchMembersRpc,
  updateIssueRpc,
} from "./shared/rpc.js";
import { issueDeskSettings, type IssueDeskSettings } from "./shared/settings.js";
import type { ConnectionStatus, ProviderId } from "./shared/types.js";

const REPO_RESOLUTION_CACHE_TTL_MS = 5 * 60_000;

function tokenDigest(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/** Project folders come from the caller's own project list, so the caller cannot name an arbitrary path. */
async function callerProjects(context: PluginHandlerContext) {
  const { projects } = await context.paseo.projects.list();
  return projects.map((project) => ({ id: project.projectId, rootPath: project.projectRootPath }));
}

export interface IssueDeskServerDeps {
  linearCredentials?: CredentialStore;
  githubCredentials?: GitHubCredentialStore;
  providers?: Record<ProviderId, IssueProvider>;
  resolveRepos?: (
    token: string,
    candidates: readonly { repo: string; isPaseoProject: boolean }[],
  ) => Promise<RepoResolutionResult>;
  discoverRepos?: typeof discoverProjectGitHubRepos;
  inspectGit?: typeof inspectProjectGit;
  matchRepos?: typeof matchProjectsToRepos;
  markLinearInProgress?: typeof transitionToInProgress;
}

export function registerIssueDeskServer(server: PluginServerContext, deps: IssueDeskServerDeps = {}) {
  const linearCredentials =
    deps.linearCredentials ??
    new CredentialStore({
      file: path.join(server.dataDir, "credentials.json"),
      envVars: ["LINEAR_API_KEY"],
    });
  const githubCredentials =
    deps.githubCredentials ??
    new GitHubCredentialStore({
      file: path.join(server.dataDir, "github-credentials.json"),
    });
  const settingsHandle = server.registerSettings(issueDeskSettings);

  const providers: Record<ProviderId, IssueProvider> = deps.providers ?? {
    linear: createLinearProvider(),
    github: createGitHubProvider(),
  };
  const resolveReposFn = deps.resolveRepos ?? resolveGitHubRepos;
  const discoverReposFn = deps.discoverRepos ?? discoverProjectGitHubRepos;
  const inspectGitFn = deps.inspectGit ?? inspectProjectGit;
  const matchReposFn = deps.matchRepos ?? matchProjectsToRepos;
  const markLinearInProgressFn = deps.markLinearInProgress ?? transitionToInProgress;

  // Cache resolved canonical/fork GitHub repo metadata keyed by active token digest and sorted candidates.
  // Generation prevents an in-flight lookup from writing stale results after credentials change.
  let cacheGeneration = 0;
  let repoResolutionCache: {
    key: string;
    repos: ResolvedGitHubRepo[];
    originToCanonical: Record<string, string>;
    expiresAt: number;
  } | null = null;
  let repoResolutionInFlight: {
    key: string;
    generation: number;
    promise: Promise<RepoResolutionResult>;
  } | null = null;

  function clearRepoCache(): void {
    cacheGeneration += 1;
    repoResolutionCache = null;
    repoResolutionInFlight = null;
  }

  async function readSettings(): Promise<IssueDeskSettings> {
    const state = await settingsHandle.read();
    return state.status === "ready" ? state.values : issueDeskSettings.schema.parse({});
  }

  async function resolveGitHubScope(
    token: string,
    context: PluginHandlerContext,
    preloadedProjects?: { id: string; rootPath: string }[],
  ): Promise<RepoResolutionResult> {
    const [projects, settings] = await Promise.all([
      preloadedProjects ? Promise.resolve(preloadedProjects) : callerProjects(context),
      readSettings(),
    ]);
    const discovered = await discoverReposFn(projects);
    const candidates = [
      ...discovered.map((entry) => ({ repo: entry.repo, isPaseoProject: true })),
      ...settings.github.extraRepos.map((repo) => ({ repo, isPaseoProject: false })),
    ];
    const cacheKey = JSON.stringify({
      token: tokenDigest(token),
      candidates: candidates.map((c) => `${c.repo.trim().toLowerCase()}:${c.isPaseoProject ? 1 : 0}`).sort(),
    });
    const now = Date.now();
    if (repoResolutionCache && repoResolutionCache.key === cacheKey && repoResolutionCache.expiresAt > now) {
      return {
        repos: repoResolutionCache.repos,
        originToCanonical: repoResolutionCache.originToCanonical,
        warning: null,
      };
    }

    const generation = cacheGeneration;
    if (
      repoResolutionInFlight &&
      repoResolutionInFlight.key === cacheKey &&
      repoResolutionInFlight.generation === generation
    ) {
      return repoResolutionInFlight.promise;
    }

    const promise = (async () => {
      const resolved = await resolveReposFn(token, candidates);
      // Do not cache responses that carried a warning (such as transient failures), and ignore stale in-flight writes.
      if (generation === cacheGeneration && !resolved.warning) {
        repoResolutionCache = {
          key: cacheKey,
          repos: resolved.repos,
          originToCanonical: resolved.originToCanonical,
          expiresAt: Date.now() + REPO_RESOLUTION_CACHE_TTL_MS,
        };
      }
      return resolved;
    })().finally(() => {
      if (repoResolutionInFlight?.promise === promise) {
        repoResolutionInFlight = null;
      }
    });

    repoResolutionInFlight = { key: cacheKey, generation, promise };
    return promise;
  }

  /** Retries a GitHub call once with a refreshed `gh auth token` when a CLI login returns 401. */
  async function withGitHubCliRetry<T>(
    resolved: { apiKey: string; source: "saved" | "environment" | "cli" },
    run: (token: string) => Promise<T>,
  ): Promise<T> {
    try {
      return await run(resolved.apiKey);
    } catch (error) {
      if (resolved.source === "cli" && error instanceof GitHubApiError && error.isAuthError) {
        githubCredentials.invalidateCliCache();
        const refreshed = await githubCredentials.resolve({ bypassCliCache: true });
        if (refreshed) return run(refreshed.apiKey);
      }
      throw error;
    }
  }

  /**
   * Executes a provider call with its resolved credential.
   * For GitHub CLI logins (which can expire), retries once with a fresh `gh auth token` on 401.
   */
  async function withProviderContext<T>(
    providerId: ProviderId,
    context: PluginHandlerContext,
    options: { needsRepos?: boolean },
    run: (provider: IssueProvider, ctx: ProviderRequestContext) => Promise<T>,
  ): Promise<T> {
    const provider = providers[providerId];
    if (providerId === "linear") {
      const resolved = await linearCredentials.resolve();
      if (!resolved) throw new Error("Add a Linear API key first.");
      return run(provider, { token: resolved.apiKey });
    }

    const resolved = await githubCredentials.resolve();
    if (!resolved) throw new Error("Connect GitHub first.");
    return withGitHubCliRetry(resolved, async (token) => {
      const scope = options.needsRepos ? await resolveGitHubScope(token, context) : null;
      return run(provider, {
        token,
        repos: scope?.repos,
        discoveryWarning: scope?.warning ?? null,
      });
    });
  }

  async function buildLinearStatus(): Promise<ConnectionStatus> {
    const resolved = await linearCredentials.resolve();
    if (!resolved) {
      return { provider: "linear", connected: false, source: "none", keyHint: null, viewerName: null };
    }
    const viewerName = await providers.linear.fetchViewer(resolved.apiKey).then(
      (viewer) => viewer.displayName,
      () => null,
    );
    return {
      provider: "linear",
      connected: true,
      source: resolved.source,
      keyHint: linearCredentials.keyHint(resolved.apiKey),
      viewerName,
    };
  }

  async function buildGitHubStatus(): Promise<ConnectionStatus> {
    const resolved = await githubCredentials.resolve();
    if (!resolved) {
      const [cliAvailable, cliEnabled] = await Promise.all([
        githubCredentials.isGhCliAvailable(),
        githubCredentials.isGhCliEnabled(),
      ]);
      if (cliEnabled) {
        return {
          provider: "github",
          connected: false,
          source: "cli",
          keyHint: null,
          viewerName: null,
          cliAvailable,
          error: "GitHub CLI login failed or expired. Run `gh auth login` on this host, or disconnect.",
        };
      }
      return {
        provider: "github",
        connected: false,
        source: "none",
        keyHint: null,
        viewerName: null,
        cliAvailable,
      };
    }
    const viewerName = await withGitHubCliRetry(resolved, (token) => providers.github.fetchViewer(token)).then(
      (viewer) => viewer.displayName,
      () => null,
    );
    return {
      provider: "github",
      connected: true,
      source: resolved.source,
      keyHint: githubCredentials.keyHint(resolved.apiKey),
      viewerName,
      cliAvailable: resolved.source === "cli",
    };
  }

  server.handle(connectionStatusRpc, async () => {
    const [linear, github] = await Promise.all([buildLinearStatus(), buildGitHubStatus()]);
    return { linear, github };
  });

  server.handle(saveApiKeyRpc, async (input) => {
    const apiKey = input.apiKey.trim();
    if (!apiKey) throw new Error("Token is required");
    const provider = providers[input.provider];
    // Validate before saving so a mistyped key never replaces a working one.
    const viewer = await provider.fetchViewer(apiKey);
    if (input.provider === "linear") {
      await linearCredentials.save(apiKey);
      return { ok: true, viewerName: viewer.displayName, keyHint: linearCredentials.keyHint(apiKey) };
    }
    await githubCredentials.save(apiKey);
    clearRepoCache();
    return { ok: true, viewerName: viewer.displayName, keyHint: githubCredentials.keyHint(apiKey) };
  });

  server.handle(enableGhCliRpc, async () => {
    const token = await githubCredentials.fetchGhCliToken();
    const viewer = await providers.github.fetchViewer(token);
    await githubCredentials.enableGhCli();
    clearRepoCache();
    return { ok: true, viewerName: viewer.displayName, keyHint: githubCredentials.keyHint(token) };
  });

  server.handle(clearApiKeyRpc, async (input) => {
    if (input.provider === "linear") {
      await linearCredentials.clear();
    } else {
      await githubCredentials.clear();
      clearRepoCache();
    }
    return { ok: true };
  });

  server.handle(listCatalogRpc, async (input, context) =>
    withProviderContext(input.provider, context, { needsRepos: input.provider === "github" }, (provider, ctx) =>
      provider.fetchCatalog(ctx),
    ),
  );

  server.handle(containerFacetsRpc, async (input, context) =>
    withProviderContext(input.provider, context, {}, (provider, ctx) =>
      provider.fetchContainerFacets(input.containerId, ctx),
    ),
  );

  server.handle(searchMembersRpc, async (input, context) =>
    withProviderContext(input.provider, context, {}, async (provider, ctx) => {
      if (!provider.searchMembers) return { members: [] };
      const members = await provider.searchMembers(input.containerId, input.query, ctx);
      return { members };
    }),
  );

  server.handle(listIssuesRpc, async (input, context) =>
    withProviderContext(input.provider, context, { needsRepos: input.provider === "github" }, (provider, ctx) =>
      provider.fetchIssues(input, ctx),
    ),
  );

  server.handle(getIssueDetailRpc, async (input, context) =>
    withProviderContext(input.provider, context, {}, (provider, ctx) => provider.fetchIssueDetail(input.id, ctx)),
  );

  server.handle(addCommentRpc, async (input, context) =>
    withProviderContext(input.provider, context, {}, (provider, ctx) =>
      provider.createComment(input.issueId, input.body, ctx),
    ),
  );

  server.handle(updateIssueRpc, async (input, context) =>
    withProviderContext(input.provider, context, {}, (provider, ctx) =>
      provider.updateIssue(
        {
          issueId: input.issueId,
          stateId: input.stateId,
          addAssigneeIds: input.addAssigneeIds,
          removeAssigneeIds: input.removeAssigneeIds,
        },
        ctx,
      ),
    ),
  );

  server.handle(markInProgressRpc, async (input, context) =>
    withProviderContext("linear", context, {}, (_provider, ctx) => markLinearInProgressFn(ctx.token, input.issueId)),
  );

  async function resolveOriginToCanonical(
    context: PluginHandlerContext,
    projects: { id: string; rootPath: string }[],
    preResolvedGh?: Awaited<ReturnType<typeof githubCredentials.resolve>>,
  ): Promise<Record<string, string>> {
    const ghResolved = preResolvedGh !== undefined ? preResolvedGh : await githubCredentials.resolve();
    if (!ghResolved) return {};
    const scope = await resolveGitHubScope(ghResolved.apiKey, context, projects).catch(() => null);
    return scope?.originToCanonical ?? {};
  }

  server.handle(inspectProjectGitRpc, async (input, context) => {
    const projects = await callerProjects(context);
    const project = projects.find((entry) => entry.id === input.projectId);
    if (!project) throw new Error("Unknown project");

    // Look up canonical repo name for renamed/forked remotes so linked PR matching works consistently.
    let canonicalRepo: string | null = null;
    if (input.linkedPrs.length > 0) {
      const [discovered, originToCanonical] = await Promise.all([
        discoverReposFn([project]),
        resolveOriginToCanonical(context, projects),
      ]);
      const origin = discovered[0]?.repo.toLowerCase();
      if (origin && originToCanonical[origin]) {
        canonicalRepo = originToCanonical[origin];
      }
    }

    return inspectGitFn({
      rootPath: project.rootPath,
      branchName: input.branchName,
      linkedPrs: input.linkedPrs,
      canonicalRepo,
    });
  });

  server.handle(matchProjectsToReposRpc, async (input, context) => {
    const [projects, ghResolved] = await Promise.all([callerProjects(context), githubCredentials.resolve()]);
    const originToCanonical = await resolveOriginToCanonical(context, projects, ghResolved);
    return matchReposFn({
      prRepos: input.prRepos,
      issueRepo: input.issueRepo,
      projects,
      originToCanonical,
    });
  });

  return () => {};
}

export default function contribute(server: PluginServerContext) {
  return registerIssueDeskServer(server);
}
