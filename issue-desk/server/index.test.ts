import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import type { PluginHandlerContext, PluginServerContext } from "@getpaseo/plugin/server";
import { registerIssueDeskServer, type IssueDeskServerDeps } from "../index.server.js";
import { connectionStatusRpc, listCatalogRpc, saveApiKeyRpc } from "../shared/rpc.js";
import { issueDeskSettings } from "../shared/settings.js";
import { CredentialStore, GitHubCredentialStore } from "./credentials.js";
import { GitHubApiError } from "./providers/github.js";
import type { IssueProvider } from "./providers/types.js";

function fakeHarness(overrides: {
  githubCredentials: GitHubCredentialStore;
  linearCredentials: CredentialStore;
  githubProvider: IssueProvider;
  resolveRepos?: IssueDeskServerDeps["resolveRepos"];
  extraRepos?: string[];
}) {
  const handlers = new Map<string, (input: any, ctx: PluginHandlerContext) => Promise<any>>();
  const settingsValue = issueDeskSettings.schema.parse({
    github: { extraRepos: overrides.extraRepos ?? [] },
  });
  const server = {
    dataDir: "/tmp/unused",
    registerSettings: () => ({
      read: async () => ({ status: "ready", revision: "1", values: settingsValue }),
      subscribe: () => () => {},
    }),
    handle: (contract: { name: string }, handler: (input: any, ctx: PluginHandlerContext) => Promise<any>) => {
      handlers.set(contract.name, handler);
    },
  } as unknown as PluginServerContext;

  const linearStub: IssueProvider = {
    id: "linear",
    fetchViewer: async () => ({ id: "lin-1", name: "Lin", displayName: "Lin" }),
    fetchCatalog: async () => ({ viewer: null, containers: [], periods: [], labels: [] }),
    fetchContainerFacets: async () => ({ periods: [], labels: [], states: [], members: [] }),
    fetchIssues: async () => ({ issues: [], hasNextPage: false, endCursor: null }),
    fetchIssueDetail: async () => {
      throw new Error("unused");
    },
    createComment: async () => {
      throw new Error("unused");
    },
    updateIssue: async () => {
      throw new Error("unused");
    },
  };

  registerIssueDeskServer(server, {
    linearCredentials: overrides.linearCredentials,
    githubCredentials: overrides.githubCredentials,
    providers: { linear: linearStub, github: overrides.githubProvider },
    discoverRepos: async () => [{ projectId: "p1", repo: "acme/web" }],
    resolveRepos: overrides.resolveRepos,
  });

  const ctx = {
    paseo: {
      projects: {
        list: async () => ({ projects: [{ projectId: "p1", projectRootPath: "/code/web" }] }),
      },
    },
  } as unknown as PluginHandlerContext;

  return {
    call: <T>(contract: { name: string }, input: unknown): Promise<T> => {
      const fn = handlers.get(contract.name);
      if (!fn) throw new Error(`Missing handler for ${contract.name}`);
      return fn(input, ctx);
    },
  };
}

describe("registerIssueDeskServer", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "issue-desk-server-"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("retries once with a fresh gh token after a 401 and keys repo resolution cache by active token", async () => {
    let tokenSeq = 0;
    const seenTokens: string[] = [];
    const resolveCalls: string[] = [];

    const ghCreds = new GitHubCredentialStore({
      file: path.join(root, "retry-gh.json"),
      env: {},
      runGh: async (args) => {
        if (args[0] === "--version") return "gh 2.108";
        tokenSeq += 1;
        return `gho_token_${tokenSeq}`;
      },
    });
    await ghCreds.enableGhCli();

    const ghProvider: IssueProvider = {
      id: "github",
      fetchViewer: async (token) => ({ id: "u1", name: "User", displayName: `user-${token}` }),
      fetchCatalog: async (ctx) => {
        seenTokens.push(ctx.token);
        if (ctx.token === "gho_token_1") {
          throw new GitHubApiError("GitHub rejected the token", 401, true);
        }
        return { viewer: { id: "u1", name: "User", displayName: "user" }, containers: [], periods: [], labels: [] };
      },
      fetchContainerFacets: async () => ({ periods: [], labels: [], states: [], members: [] }),
      fetchIssues: async () => ({ issues: [], hasNextPage: false, endCursor: null }),
      fetchIssueDetail: async () => {
        throw new Error("unused");
      },
      createComment: async () => {
        throw new Error("unused");
      },
      updateIssue: async () => {
        throw new Error("unused");
      },
    };

    const harness = fakeHarness({
      linearCredentials: new CredentialStore({ file: path.join(root, "lin-1.json"), env: {} }),
      githubCredentials: ghCreds,
      githubProvider: ghProvider,
      resolveRepos: async (token) => {
        resolveCalls.push(token);
        return { repos: [{ repo: "acme/web", isPaseoProject: true }], originToCanonical: {}, warning: null };
      },
    });

    await harness.call(listCatalogRpc, { provider: "github" });
    assert.deepEqual(seenTokens, ["gho_token_1", "gho_token_2"]);
    assert.deepEqual(resolveCalls, ["gho_token_1", "gho_token_2"]);

    // Second call with the same token hits the cache.
    await harness.call(listCatalogRpc, { provider: "github" });
    assert.equal(resolveCalls.length, 2);

    // Saving a different PAT invalidates and keys by the new token.
    await harness.call(saveApiKeyRpc, { provider: "github", apiKey: "ghp_new_account_token" });
    await harness.call(listCatalogRpc, { provider: "github" });
    assert.deepEqual(resolveCalls, ["gho_token_1", "gho_token_2", "ghp_new_account_token"]);
  });

  it("does not cache repo resolution results that carry a warning", async () => {
    let calls = 0;
    const ghCreds = new GitHubCredentialStore({ file: path.join(root, "warn-gh.json"), env: {} });
    await ghCreds.save("ghp_stable_token");

    const ghProvider: IssueProvider = {
      id: "github",
      fetchViewer: async () => ({ id: "u1", name: "User", displayName: "user" }),
      fetchCatalog: async (ctx) => ({
        viewer: { id: "u1", name: "User", displayName: "user" },
        containers: [],
        periods: [],
        labels: [],
        warning: ctx.discoveryWarning,
      }),
      fetchContainerFacets: async () => ({ periods: [], labels: [], states: [], members: [] }),
      fetchIssues: async () => ({ issues: [], hasNextPage: false, endCursor: null }),
      fetchIssueDetail: async () => {
        throw new Error("unused");
      },
      createComment: async () => {
        throw new Error("unused");
      },
      updateIssue: async () => {
        throw new Error("unused");
      },
    };

    const harness = fakeHarness({
      linearCredentials: new CredentialStore({ file: path.join(root, "lin-2.json"), env: {} }),
      githubCredentials: ghCreds,
      githubProvider: ghProvider,
      resolveRepos: async () => {
        calls += 1;
        return {
          repos: [{ repo: "acme/web", isPaseoProject: true }],
          originToCanonical: {},
          warning: calls === 1 ? "Temporary failure" : null,
        };
      },
    });

    const first = await harness.call<{ warning?: string | null }>(listCatalogRpc, { provider: "github" });
    const second = await harness.call<{ warning?: string | null }>(listCatalogRpc, { provider: "github" });
    const third = await harness.call<{ warning?: string | null }>(listCatalogRpc, { provider: "github" });

    assert.equal(first.warning, "Temporary failure");
    assert.equal(second.warning, null);
    assert.equal(third.warning, null);
    // Call 1 warned (not cached), call 2 succeeded (cached), call 3 hit cache.
    assert.equal(calls, 2);
  });

  it("reports source=cli with an error when gh opt-in is enabled but gh auth token fails", async () => {
    const ghCreds = new GitHubCredentialStore({
      file: path.join(root, "failed-cli-gh.json"),
      env: {},
      runGh: async (args) => {
        if (args[0] === "--version") return "gh 2.108";
        throw new Error("not logged in");
      },
    });
    await ghCreds.enableGhCli();

    const ghProvider: IssueProvider = {
      id: "github",
      fetchViewer: async () => ({ id: "u1", name: "User", displayName: "user" }),
      fetchCatalog: async () => ({ viewer: null, containers: [], periods: [], labels: [] }),
      fetchContainerFacets: async () => ({ periods: [], labels: [], states: [], members: [] }),
      fetchIssues: async () => ({ issues: [], hasNextPage: false, endCursor: null }),
      fetchIssueDetail: async () => {
        throw new Error("unused");
      },
      createComment: async () => {
        throw new Error("unused");
      },
      updateIssue: async () => {
        throw new Error("unused");
      },
    };

    const harness = fakeHarness({
      linearCredentials: new CredentialStore({ file: path.join(root, "lin-3.json"), env: {} }),
      githubCredentials: ghCreds,
      githubProvider: ghProvider,
    });

    const status = await harness.call<{ github: { connected: boolean; source: string; error?: string | null } }>(
      connectionStatusRpc,
      {},
    );
    assert.equal(status.github.connected, false);
    assert.equal(status.github.source, "cli");
    assert.match(status.github.error ?? "", /gh auth login/i);
  });
});
