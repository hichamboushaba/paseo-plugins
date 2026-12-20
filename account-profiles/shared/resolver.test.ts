import assert from "node:assert/strict";
import test from "node:test";
import {
  matchesGitRemote,
  matchesPathPrefix,
  normalizeGitRemote,
  normalizePathForMatch,
  resolveProfileForContext,
  type ResolverInput,
} from "./resolver.js";
import type { AgentPin, RoutingRuleDto } from "./types.js";

const HOME = "/Users/ana";

function pin(agentId: string, profileId: string, source: AgentPin["source"] = "draft_choice"): AgentPin {
  return { agentId, profileId, source, ruleId: null, matchedPattern: null, pinnedAt: 1 };
}

function rule(overrides: Partial<RoutingRuleDto> & Pick<RoutingRuleDto, "id" | "kind" | "pattern" | "profileId">): RoutingRuleDto {
  return { priority: 0, createdAt: 1, ...overrides };
}

function input(overrides: Partial<ResolverInput> = {}): ResolverInput {
  return {
    reason: "create",
    pin: null,
    requestedProfileId: null,
    ancestorAgentIds: [],
    pins: new Map(),
    project: null,
    paths: [],
    gitRemoteUrl: null,
    rules: [],
    hostDefaultProfileId: "personal",
    defaultProfileId: "work",
    homeDir: HOME,
    caseInsensitive: false,
    ...overrides,
  };
}

test("an existing pin wins over every other signal", () => {
  const result = resolveProfileForContext(
    input({
      pin: pin("a1", "client", "rule"),
      requestedProfileId: "work",
      project: { id: "p", assignedProfileId: "work" },
    }),
  );
  assert.deepEqual(result, { profileId: "client", source: "rule", ruleId: null, matchedPattern: null });
});

test("a resume with no pin goes to the host-default profile as pre-install default", () => {
  const result = resolveProfileForContext(input({ reason: "resume", requestedProfileId: "work" }));
  assert.equal(result.profileId, "personal");
  assert.equal(result.source, "pre_install_default");
});

test("an import with no pin goes to the host-default profile as import default", () => {
  const result = resolveProfileForContext(input({ reason: "import" }));
  assert.equal(result.profileId, "personal");
  assert.equal(result.source, "import_default");
});

test("a refresh with no pin also uses the host-default profile", () => {
  assert.equal(resolveProfileForContext(input({ reason: "refresh" })).source, "pre_install_default");
});

test("with no host-default owner, a resume falls back to the default profile", () => {
  const result = resolveProfileForContext(input({ reason: "resume", hostDefaultProfileId: null }));
  assert.equal(result.profileId, "work");
  assert.equal(result.source, "pre_install_default");
});

test("a valid draft choice beats the project assignment", () => {
  const result = resolveProfileForContext(
    input({ requestedProfileId: "client", project: { id: "p", assignedProfileId: "work" } }),
  );
  assert.deepEqual(result, { profileId: "client", source: "draft_choice", ruleId: null, matchedPattern: null });
});

test("a draft choice that names no existing profile still wins, so the open can fail closed", () => {
  const result = resolveProfileForContext(
    input({ requestedProfileId: "deleted", project: { id: "p", assignedProfileId: "client" } }),
  );
  assert.deepEqual(result, { profileId: "deleted", source: "draft_choice", ruleId: null, matchedPattern: null });
});

test("the nearest pinned ancestor is inherited before the project assignment", () => {
  const result = resolveProfileForContext(
    input({
      ancestorAgentIds: ["child-parent", "grand"],
      pins: new Map([["grand", pin("grand", "client")]]),
      project: { id: "p", assignedProfileId: "work" },
    }),
  );
  assert.deepEqual(result, { profileId: "client", source: "parent_inherited", ruleId: null, matchedPattern: null });
});

test("a project assignment beats routing rules", () => {
  const result = resolveProfileForContext(
    input({
      project: { id: "p", assignedProfileId: "client" },
      paths: ["/repos/app"],
      rules: [rule({ id: "r1", kind: "path_prefix", pattern: "/repos", profileId: "work" })],
    }),
  );
  assert.equal(result.profileId, "client");
  assert.equal(result.source, "project_assignment");
});

test("the default profile applies when nothing else matches", () => {
  const result = resolveProfileForContext(input({ paths: ["/elsewhere"] }));
  assert.deepEqual(result, { profileId: "work", source: "default", ruleId: null, matchedPattern: null });
});

test("path rules match any candidate folder, such as the project root of a worktree", () => {
  const result = resolveProfileForContext(
    input({
      paths: ["/Users/ana/.paseo/worktrees/app/feat", "/Users/ana/code/app"],
      rules: [rule({ id: "r1", kind: "path_prefix", pattern: "~/code/app", profileId: "client" })],
    }),
  );
  assert.deepEqual(result, { profileId: "client", source: "rule", ruleId: "r1", matchedPattern: "~/code/app" });
});

test("when rules tie, the lower priority number wins first, then the longer pattern, then the older rule", () => {
  const rules = [
    rule({ id: "short", kind: "path_prefix", pattern: "/repos", profileId: "work", priority: 0, createdAt: 1 }),
    rule({ id: "long", kind: "path_prefix", pattern: "/repos/app", profileId: "client", priority: 0, createdAt: 9 }),
    rule({ id: "urgent", kind: "path_prefix", pattern: "/repos", profileId: "personal", priority: -5, createdAt: 9 }),
  ];
  const paths = ["/repos/app/src"];
  assert.equal(resolveProfileForContext(input({ paths, rules })).ruleId, "urgent");
  assert.equal(resolveProfileForContext(input({ paths, rules: rules.slice(0, 2) })).ruleId, "long");
});

test("a git remote rule matches only when the project has an origin remote", () => {
  const rules = [rule({ id: "g", kind: "git_remote", pattern: "acme/", profileId: "client" })];
  const matched = resolveProfileForContext(input({ rules, gitRemoteUrl: "git@github.com:acme/api.git" }));
  assert.equal(matched.ruleId, "g");
  const unmatched = resolveProfileForContext(input({ rules, gitRemoteUrl: null }));
  assert.equal(unmatched.source, "default");
});

test("a preview with no reason still follows the rules, not the host default", () => {
  const result = resolveProfileForContext(
    input({ reason: null, paths: ["/repos/app"], rules: [rule({ id: "r", kind: "path_prefix", pattern: "/repos", profileId: "client" })] }),
  );
  assert.equal(result.profileId, "client");
});

test("normalizePathForMatch expands home, collapses separators, and trims a trailing slash", () => {
  assert.equal(normalizePathForMatch("~//code/app/", HOME, false), "/Users/ana/code/app");
  assert.equal(normalizePathForMatch("/Repos/App", HOME, true), "/repos/app");
  assert.equal(normalizePathForMatch("C:\\code\\app", null, false), "C:/code/app");
});

test("matchesPathPrefix matches the folder itself and its children, never a sibling with the same prefix", () => {
  assert.equal(matchesPathPrefix("/repos/app", "/repos/app", null, false), true);
  assert.equal(matchesPathPrefix("/repos/app/src", "/repos/app", null, false), true);
  assert.equal(matchesPathPrefix("/repos/app-old", "/repos/app", null, false), false);
  assert.equal(matchesPathPrefix("/repos/app", "   ", null, false), false);
});

test("normalizeGitRemote treats ssh, https, and .git forms of one repository as equal", () => {
  const forms = [
    "git@github.com:Acme/API.git",
    "https://github.com/acme/api",
    "https://user@github.com/acme/api.git/",
    "ssh://git@github.com:22/acme/api.git",
  ];
  assert.deepEqual(
    new Set(forms.map(normalizeGitRemote)),
    new Set(["github.com/acme/api"]),
  );
});

test("matchesGitRemote supports exact repositories, organization prefixes, and wildcards", () => {
  assert.equal(matchesGitRemote("git@github.com:acme/api.git", "github.com/acme/api"), true);
  assert.equal(matchesGitRemote("git@github.com:acme/api.git", "acme/"), true);
  assert.equal(matchesGitRemote("git@gitlab.com:acme/api.git", "acme/*"), true);
  assert.equal(matchesGitRemote("git@github.com:acme-labs/api.git", "acme"), false);
  assert.equal(matchesGitRemote("git@github.com:acme/api.git", "github.com/acme/web"), false);
});
