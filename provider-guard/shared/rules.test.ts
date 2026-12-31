import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeRepo, parseRepo } from "./repo.js";
import { rulesSettings } from "./rules.js";

test("there are no limits by default, and a misspelled key is an error", () => {
  assert.deepEqual(rulesSettings.schema.parse({}), { appliesTo: "agent-started", providers: {} });
  assert.equal(rulesSettings.schema.safeParse({ provider: {} }).success, false);
});

test("rule entries are normalized and listed once, since the file can be edited by hand", () => {
  const rules = rulesSettings.schema.parse({
    providers: { local: { mode: "only", repos: ["GitHub.com/Acme/API.git", "github.com/acme/api"] } },
  });
  assert.deepEqual(rules.providers.local?.repos, ["github.com/acme/api"]);
});

test("the SSH, HTTPS, and short forms of one repository are equal", () => {
  const forms = [
    "git@github.com:Acme/api.git",
    "ssh://git@github.com:22/acme/api.git",
    "https://token@github.com/acme/api/",
    "github.com/acme/api",
  ];
  assert.deepEqual(new Set(forms.map(normalizeRepo)), new Set(["github.com/acme/api"]));
});

test("only a full repository address can be added", () => {
  assert.equal(parseRepo(" https://gitlab.com/group/sub/repo.git "), "gitlab.com/group/sub/repo");
  for (const text of ["", "api", "acme/api", "github.com/acme", "github.com/acme/my api"]) assert.equal(parseRepo(text), null);
});

test("a link to a page inside a repository gives the repository", () => {
  assert.equal(parseRepo("https://github.com/Acme/api/pull/3#discussion_r1"), "github.com/acme/api");
  assert.equal(parseRepo("https://github.com/acme/api?tab=readme-ov-file"), "github.com/acme/api");
  assert.equal(parseRepo("https://gitlab.com/group/sub/repo/-/merge_requests/3"), "gitlab.com/group/sub/repo");
});
