import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { CredentialStore, GitHubCredentialStore } from "./credentials.js";

describe("CredentialStore", () => {
  let root: string;
  let file: string;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "issue-desk-creds-"));
    file = path.join(root, "plugin-data", "issue-desk", "credentials.json");
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("saves a key, resolves it as saved, and clears it", async () => {
    const store = new CredentialStore({ file, env: {} });
    await store.save("  lin_api_abcdefgh1234  ");

    assert.deepEqual(await store.resolve(), { apiKey: "lin_api_abcdefgh1234", source: "saved" });

    await store.clear();
    assert.equal(await store.resolve(), null);
  });

  it("writes the key file with 0600 and its directory with 0700", async () => {
    const store = new CredentialStore({ file, env: {} });
    await store.save("lin_api_abcdefgh1234");

    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal((await stat(path.dirname(file))).mode & 0o777, 0o700);
  });

  it("falls back to LINEAR_API_KEY from the environment when nothing is saved", async () => {
    const store = new CredentialStore({ file: path.join(root, "missing.json"), env: { LINEAR_API_KEY: " lin_env_key " } });

    assert.deepEqual(await store.resolve(), { apiKey: "lin_env_key", source: "environment" });
  });

  it("prefers a saved key over the environment variable", async () => {
    const store = new CredentialStore({ file, env: { LINEAR_API_KEY: "lin_env_key" } });
    await store.save("lin_saved_key_wxyz");

    assert.deepEqual(await store.resolve(), { apiKey: "lin_saved_key_wxyz", source: "saved" });
  });

  it("keeps only the last four characters in the key hint", () => {
    const store = new CredentialStore({ file, env: {} });

    assert.equal(store.keyHint("lin_api_abcdefgh1234"), "…1234");
    assert.equal(store.keyHint("short"), "…");
  });

  it("serializes concurrent saves so the last one wins and no temp files remain", async () => {
    const dir = path.join(root, "concurrent");
    const concurrentFile = path.join(dir, "credentials.json");
    const store = new CredentialStore({ file: concurrentFile, env: {} });

    await Promise.all([store.save("first-key-aaaa"), store.save("second-key-bbbb")]);

    assert.equal((await store.resolve())?.apiKey, "second-key-bbbb");
    assert.deepEqual(await readdir(dir), ["credentials.json"]);
  });

  it("treats a corrupt credentials file as no saved key", async () => {
    const corruptFile = path.join(root, "corrupt", "credentials.json");
    await mkdir(path.dirname(corruptFile), { recursive: true });
    await writeFile(corruptFile, "{not json");

    const store = new CredentialStore({ file: corruptFile, env: {} });
    assert.equal(await store.resolve(), null);
  });
});

describe("GitHubCredentialStore", () => {
  let root: string;

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), "issue-desk-gh-creds-"));
  });

  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("probes with gh --version only before opt-in, runs gh auth token only after opt-in, and disconnects cleanly on clear()", async () => {
    const commands: string[][] = [];
    const file = path.join(root, "opt-in", "github-credentials.json");
    const store = new GitHubCredentialStore({
      file,
      env: {},
      runGh: async (args) => {
        commands.push(args);
        if (args[0] === "--version") return "gh version 2.108.0";
        return "gho_from_cli_1234";
      },
    });

    // Does not auto-connect before opt-in.
    assert.equal(await store.resolve(), null);
    assert.equal(await store.isGhCliEnabled(), false);
    assert.equal(commands.length, 0);

    // Probe checks only `gh --version` and never reads or caches any token.
    assert.equal(await store.isGhCliAvailable(), true);
    assert.deepEqual(commands, [["--version"]]);

    // Opt-in enables CLI auth and only now invokes `gh auth token`.
    await store.enableGhCli();
    assert.equal(await store.isGhCliEnabled(), true);
    assert.deepEqual(await store.resolve(), { apiKey: "gho_from_cli_1234", source: "cli" });
    assert.deepEqual(commands, [["--version"], ["auth", "token"]]);

    // Disconnect removes opt-in so resolve() returns null again.
    await store.clear();
    assert.equal(await store.isGhCliEnabled(), false);
    assert.equal(await store.resolve(), null);
  });

  it("prefers saved PAT > GH_TOKEN > GITHUB_TOKEN > gh CLI", async () => {
    const file = path.join(root, "precedence", "github-credentials.json");
    const store = new GitHubCredentialStore({
      file,
      env: { GH_TOKEN: "gh_env_1", GITHUB_TOKEN: "github_env_2" },
      runGh: async () => "gh_cli_3",
    });

    assert.deepEqual(await store.resolve(), { apiKey: "gh_env_1", source: "environment" });

    await store.save("ghp_saved_token");
    assert.deepEqual(await store.resolve(), { apiKey: "ghp_saved_token", source: "saved" });
  });

  it("falls back to GITHUB_TOKEN when GH_TOKEN is absent", async () => {
    const file = path.join(root, "gh-token-fallback", "github-credentials.json");
    const store = new GitHubCredentialStore({
      file,
      env: { GITHUB_TOKEN: "github_env_only" },
      runGh: async () => "gh_cli",
    });

    assert.deepEqual(await store.resolve(), { apiKey: "github_env_only", source: "environment" });
  });

  it("serializes concurrent gh auth token calls and refreshes when cache is invalidated", async () => {
    let calls = 0;
    let now = 1_000;
    const file = path.join(root, "serial", "github-credentials.json");
    const store = new GitHubCredentialStore({
      file,
      env: {},
      now: () => now,
      runGh: async () => {
        calls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return `gho_token_${calls}`;
      },
    });
    await store.enableGhCli();

    const [a, b] = await Promise.all([store.resolve(), store.resolve()]);
    assert.equal(calls, 1);
    assert.equal(a?.apiKey, "gho_token_1");
    assert.equal(b?.apiKey, "gho_token_1");

    store.invalidateCliCache();
    const refreshed = await store.resolve({ bypassCliCache: true });
    assert.equal(calls, 2);
    assert.equal(refreshed?.apiKey, "gho_token_2");

    // Advances past cache TTL and refreshes again.
    now += 10 * 60_000;
    const expired = await store.resolve();
    assert.equal(calls, 3);
    assert.equal(expired?.apiKey, "gho_token_3");
  });

  it("adds Homebrew paths to PATH and strips GH_TOKEN when invoking gh auth token", async () => {
    const captured: NodeJS.ProcessEnv[] = [];
    const file = path.join(root, "env-check", "github-credentials.json");
    const store = new GitHubCredentialStore({
      file,
      env: { PATH: "/usr/bin:/bin", GH_TOKEN: "should_not_leak" },
      runGh: async (_args, opts) => {
        captured.push(opts.env);
        return "gho_real";
      },
    });
    await store.fetchGhCliToken();
    assert.ok(captured[0]?.PATH?.includes("/opt/homebrew/bin"));
    assert.equal(captured[0]?.GH_TOKEN, undefined);
  });
});
