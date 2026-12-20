import assert from "node:assert/strict";
import test from "node:test";
import { suggestRules, type SuggestRulesInput } from "./suggestions.js";
import type { RoutingRuleDto } from "./types.js";

const HOME = "/Users/ana";

const PROFILES = [
  { id: "personal", name: "Personal", isDefault: false },
  { id: "work", name: "Work", isDefault: true },
  { id: "client", name: "Client", isDefault: false },
];

function rule(overrides: Partial<RoutingRuleDto> & Pick<RoutingRuleDto, "pattern" | "profileId">): RoutingRuleDto {
  return { id: `rule-${overrides.pattern}`, kind: "path_prefix", priority: 0, createdAt: 1, ...overrides };
}

function input(overrides: Partial<SuggestRulesInput> = {}): SuggestRulesInput {
  return {
    projects: [],
    profiles: PROFILES,
    assignments: {},
    rules: [],
    homeDir: HOME,
    caseInsensitive: true,
    dismissed: [],
    ...overrides,
  };
}

test("a folder named after a profile suggests it, ignoring case, and counts the projects that would move", () => {
  const result = suggestRules(
    input({
      projects: [
        { projectId: "p1", projectRootPath: `${HOME}/DevProjects/personal/app` },
        { projectId: "p2", projectRootPath: `${HOME}/DevProjects/personal/site` },
      ],
    }),
  );
  assert.deepEqual(result, [{ pattern: "~/DevProjects/personal", profileId: "personal", projectCount: 2, priority: 0 }]);
});

test("a folder named after the default profile suggests nothing", () => {
  const result = suggestRules(input({ projects: [{ projectId: "p1", projectRootPath: `${HOME}/Work/app` }] }));
  assert.deepEqual(result, []);
});

test("a folder suggests the profile its direct projects share, when every assigned project below it agrees", () => {
  const projects = [
    { projectId: "a", projectRootPath: `${HOME}/Src/Acme/app` },
    { projectId: "b", projectRootPath: `${HOME}/Src/Acme/api` },
    { projectId: "c", projectRootPath: `${HOME}/Src/Acme/deep/tool` },
    { projectId: "e", projectRootPath: `${HOME}/Src/Acme/web/x` },
  ];
  const agreeing = suggestRules(input({ projects, assignments: { a: "client", b: "client", c: "client" } }));
  assert.deepEqual(agreeing, [{ pattern: "~/Src/Acme", profileId: "client", projectCount: 1, priority: 0 }]);

  const disagreeing = suggestRules(input({ projects, assignments: { a: "client", b: "personal", c: "client" } }));
  assert.deepEqual(disagreeing, []);
});

test("a folder with only one assigned direct project, or with dot-folder segments, is never suggested", () => {
  const single = suggestRules(
    input({
      projects: [
        { projectId: "a", projectRootPath: `${HOME}/Src/Acme/app` },
        { projectId: "b", projectRootPath: `${HOME}/Src/Acme/api` },
      ],
      assignments: { a: "client" },
    }),
  );
  assert.deepEqual(single, []);

  const dotted = suggestRules(input({ projects: [{ projectId: "w", projectRootPath: `${HOME}/.paseo/worktrees/client/app` }] }));
  assert.deepEqual(dotted, []);
});

test("a folder is skipped when its projects are all assigned or matched by a rule, or when the suggestion was dismissed", () => {
  const projects = [{ projectId: "p1", projectRootPath: `${HOME}/DevProjects/personal/app` }];
  assert.deepEqual(suggestRules(input({ projects, assignments: { p1: "work" } })), []);
  assert.deepEqual(
    suggestRules(input({ projects, rules: [rule({ pattern: "~/DevProjects/personal/app", profileId: "work" })] })),
    [],
  );
  assert.deepEqual(suggestRules(input({ projects, dismissed: ["~/DevProjects/personal=>personal"] })), []);
});

test("a suggestion ranks one step below the highest rule the user wrote", () => {
  const projects = [{ projectId: "p1", projectRootPath: `${HOME}/DevProjects/personal/app` }];
  const result = suggestRules(input({ projects, rules: [rule({ pattern: "/srv", profileId: "work", priority: 4 })] }));
  assert.deepEqual(result, [{ pattern: "~/DevProjects/personal", profileId: "personal", projectCount: 1, priority: 5 }]);
});

test("only the outermost folder is kept when a folder and its ancestor suggest the same profile, and results sort by pattern", () => {
  const projects = [
    { projectId: "p1", projectRootPath: `${HOME}/personal/app` },
    { projectId: "p2", projectRootPath: `${HOME}/personal/tools/personal/cli` },
    { projectId: "p3", projectRootPath: `${HOME}/personal/tools/client/cli` },
    { projectId: "p4", projectRootPath: `${HOME}/Clients/client/x` },
  ];
  assert.deepEqual(suggestRules(input({ projects })), [
    { pattern: "~/Clients/client", profileId: "client", projectCount: 1, priority: 0 },
    { pattern: "~/personal", profileId: "personal", projectCount: 3, priority: 0 },
    { pattern: "~/personal/tools/client", profileId: "client", projectCount: 1, priority: 0 },
  ]);
});

test("a home folder of / suggests nothing, because its patterns would reach the whole machine", () => {
  const projects = [{ projectId: "p1", projectRootPath: "/personal/app" }];
  assert.deepEqual(suggestRules(input({ projects, homeDir: "/", caseInsensitive: false })), []);
});

test("a dismissed folder stays dismissed when another project spells it in a different case", () => {
  const projects = [
    { projectId: "p1", projectRootPath: `${HOME}/Personal/app` },
    { projectId: "p2", projectRootPath: `${HOME}/personal/api` },
  ];
  assert.deepEqual(suggestRules(input({ projects, dismissed: ["~/Personal=>personal"] })), []);
});

test("a suggested priority never goes above the highest one a rule can have", () => {
  const projects = [{ projectId: "p1", projectRootPath: `${HOME}/Personal/app` }];
  const [suggestion] = suggestRules(input({ projects, rules: [rule({ pattern: "/srv", profileId: "work", priority: 1000 })] }));
  assert.equal(suggestion?.priority, 1000);
});
