import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyRepoConfig, issueDeskSettings } from "./settings.js";
import { composeLaunchPrompt, defaultAgentTitle, DEFAULT_TEMPLATES } from "./prompts.js";
import type { IssueDetail } from "./types.js";

const settings = issueDeskSettings.schema.parse({});

function issue(overrides: Partial<IssueDetail> = {}): IssueDetail {
  return {
    id: "issue-1",
    identifier: "ENG-1",
    title: "Fix login",
    url: "https://linear.app/acme/issue/ENG-1",
    branchName: "eng-1-fix-login",
    priority: 2,
    priorityLabel: "High",
    dueDate: null,
    updatedAt: "2026-12-01T00:00:00.000Z",
    createdAt: "2026-11-01T00:00:00.000Z",
    state: { id: "s-todo", name: "Todo", type: "unstarted", color: "#999999", position: 1 },
    team: { id: "team-eng", key: "ENG", name: "Engineering" },
    assignee: null,
    project: null,
    cycle: null,
    labels: [],
    linkedPrs: [],
    subIssueCount: 0,
    description: "Login loops forever.",
    parent: null,
    children: [],
    relations: [],
    comments: [
      { id: "c1", body: "Reproduced on Safari", createdAt: "2026-12-02T09:00:00.000Z", authorName: "Ana" },
    ],
    ...overrides,
  };
}

function compose(overrides: Partial<Parameters<typeof composeLaunchPrompt>[0]> = {}): string {
  return composeLaunchPrompt({
    action: "implement",
    issue: issue(),
    settings,
    repoConfig: null,
    includeComments: true,
    extraNotes: "",
    ...overrides,
  });
}

describe("default templates", () => {
  it("fills the identifier and title and wraps the full snapshot in a ticket block", () => {
    const prompt = compose();

    assert.ok(prompt.startsWith("Work on Linear issue ENG-1: Fix login"));
    assert.equal(prompt.split("<ticket>").length - 1, 1, "snapshot is placed once, by the template");
    assert.ok(prompt.includes("Linear issue ENG-1: Fix login\nURL: https://linear.app/acme/issue/ENG-1"));
  });

  it("ships a review template that does not edit files unless asked", () => {
    assert.match(DEFAULT_TEMPLATES.review, /Do not edit files unless asked/);
  });
});

describe("custom templates", () => {
  it("replaces each placeholder with the issue value", () => {
    const custom = { ...settings, templates: { implement: "{{identifier}} | {{title}} | {{url}} | {{branch}} | {{description}}", review: "" } };

    const prompt = compose({ settings: custom, branchName: "feature/custom-branch" });

    assert.equal(
      prompt,
      "ENG-1 | Fix login | https://linear.app/acme/issue/ENG-1 | feature/custom-branch | Login loops forever.",
    );
  });

  it("substitutes in a single pass so issue text containing a placeholder stays literal", () => {
    const custom = { ...settings, templates: { implement: "{{title}} / {{url}}", review: "" } };

    const prompt = compose({ settings: custom, issue: issue({ title: "Fix {{url}} parsing" }) });

    assert.ok(prompt.startsWith("Fix {{url}} parsing / https://linear.app/acme/issue/ENG-1\n\n<ticket>\nLinear issue ENG-1: Fix {{url}} parsing\n"));
  });

  it("appends the ticket snapshot when the template omits it", () => {
    const custom = { ...settings, templates: { implement: "Do it: {{identifier}}", review: "" } };

    const prompt = compose({ settings: custom, includeComments: false });

    assert.equal(prompt.startsWith("Do it: ENG-1\n\n<ticket>\nLinear issue ENG-1: Fix login"), true);
    assert.equal(prompt.includes("Comments (oldest first)"), false);
  });

  it("appends repository instructions and extra notes when the template omits their placeholders", () => {
    const custom = { ...settings, templates: { implement: "Do it", review: "" } };
    const repoConfig = { ...emptyRepoConfig({ projectId: "p-web", displayName: "Web", rootPath: "/web" }), instructions: "Run pnpm test" };

    const prompt = compose({ settings: custom, repoConfig, extraNotes: "  Focus on checkout  " });

    assert.ok(prompt.endsWith("Repository instructions (Web):\nRun pnpm test\n\nAdditional instructions:\nFocus on checkout"));
  });

  it("does not repeat repository instructions when the template places them itself", () => {
    const custom = { ...settings, templates: { implement: "Rules:\n{{project_instructions}}", review: "" } };
    const repoConfig = { ...emptyRepoConfig({ projectId: "p-web", displayName: "Web", rootPath: "/web" }), instructions: "Run pnpm test" };

    const prompt = compose({ settings: custom, repoConfig });

    assert.equal(prompt.split("Run pnpm test").length - 1, 1);
    assert.equal(prompt.includes("Repository instructions ("), false);
  });
});

describe("defaultAgentTitle", () => {
  it("uses the identifier and title for implement runs", () => {
    assert.equal(defaultAgentTitle("implement", { identifier: "ENG-1", title: "Fix login" }), "ENG-1: Fix login");
  });

  it("prefixes review runs with Review", () => {
    assert.equal(defaultAgentTitle("review", { identifier: "ENG-1", title: "Fix login" }), "Review ENG-1: Fix login");
  });

  it("truncates long titles to 120 characters", () => {
    const title = defaultAgentTitle("implement", { identifier: "ENG-1", title: "x".repeat(300) });
    assert.equal(title.length, 120);
  });
});
