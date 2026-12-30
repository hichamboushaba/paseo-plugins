import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { CredentialStore, defaultCredentialsFile } from "./credentials.js";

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

  it("stores under PASEO_HOME/plugin-data/issue-desk by default", () => {
    assert.equal(
      defaultCredentialsFile({ PASEO_HOME: "/custom/paseo" }),
      path.join("/custom/paseo", "plugin-data", "issue-desk", "credentials.json"),
    );
  });
});
