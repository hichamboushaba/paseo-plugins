import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyRepoConfig, type RepoConfig } from "./settings.js";
import { resolveMappedProject } from "./mapping.js";
import type { HostProject, IssueSummary } from "./types.js";

const projects: HostProject[] = [
  { id: "p-web", name: "Web", rootPath: "/code/web" },
  { id: "p-api", name: "API", rootPath: "/code/api" },
  { id: "p-mobile", name: "Mobile", rootPath: "/code/mobile" },
];

type MappableIssue = Pick<IssueSummary, "provider" | "container" | "project" | "labels">;

function linearIssue(overrides: Partial<MappableIssue> = {}): MappableIssue {
  return {
    provider: "linear",
    container: { id: "team-eng", key: "ENG", name: "Engineering" },
    project: null,
    labels: [],
    ...overrides,
  };
}

function githubIssue(overrides: Partial<MappableIssue> = {}): MappableIssue {
  return {
    provider: "github",
    container: { id: "acme/api", key: "acme/api", name: "acme/api" },
    project: null,
    labels: [],
    ...overrides,
  };
}

function repo(projectId: string, overrides: Partial<RepoConfig> = {}): RepoConfig {
  return { ...emptyRepoConfig({ projectId, displayName: projectId, rootPath: `/code/${projectId}` }), ...overrides };
}

describe("resolveMappedProject (Linear)", () => {
  it("returns no project when there are no Paseo projects", () => {
    const result = resolveMappedProject({ issue: linearIssue(), projects: [], repos: [], lastProjectByTeam: {} });
    assert.deepEqual(result, { projectId: null, reason: null });
  });

  it("prefers a project matched by a linked pull request over every rule", () => {
    const result = resolveMappedProject({
      issue: linearIssue({ labels: [{ id: "l1", name: "backend", color: "#000" }] }),
      projects,
      repos: [repo("p-web", { labels: ["backend"], teamKeys: ["ENG"] })],
      lastProjectByTeam: { ENG: "p-mobile" },
      prMatchedProjectIds: ["p-api"],
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Matched by linked PR" });
  });

  it("prefers an issue label rule over Linear project and team key rules", () => {
    const result = resolveMappedProject({
      issue: linearIssue({
        labels: [{ id: "l1", name: "Backend", color: "#000" }],
        project: { id: "lp", name: "Checkout" },
      }),
      projects,
      repos: [
        repo("p-api", { labels: ["backend"] }),
        repo("p-web", { linearProjects: ["Checkout"], teamKeys: ["ENG"] }),
      ],
      lastProjectByTeam: {},
    });
    assert.deepEqual(result, { projectId: "p-api", reason: 'Matched by label "backend"' });
  });

  it("prefers a Linear project rule over a team key rule", () => {
    const result = resolveMappedProject({
      issue: linearIssue({ project: { id: "lp", name: "Checkout" } }),
      projects,
      repos: [repo("p-api", { teamKeys: ["ENG"] }), repo("p-web", { linearProjects: ["checkout"] })],
      lastProjectByTeam: {},
    });
    assert.deepEqual(result, { projectId: "p-web", reason: 'Matched by project "Checkout"' });
  });

  it("uses a team key rule when no label or project rule applies", () => {
    const result = resolveMappedProject({
      issue: linearIssue(),
      projects,
      repos: [repo("p-api", { teamKeys: ["eng"] })],
      lastProjectByTeam: {},
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Matched by team ENG" });
  });

  it("matches a Paseo project by the Linear project name when no repo rule applies", () => {
    const result = resolveMappedProject({
      issue: linearIssue({ project: { id: "lp", name: "mobile" } }),
      projects,
      repos: [],
      lastProjectByTeam: { ENG: "p-api" },
    });
    assert.deepEqual(result, { projectId: "p-mobile", reason: "Matched by project name" });
  });

  it("reuses the last project chosen for the same Linear team", () => {
    const result = resolveMappedProject({
      issue: linearIssue(),
      projects,
      repos: [],
      lastProjectByTeam: { ENG: "p-api" },
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Last used for ENG" });
  });

  it("ignores a remembered project that no longer exists and falls back to the first project", () => {
    const result = resolveMappedProject({
      issue: linearIssue(),
      projects,
      repos: [],
      lastProjectByTeam: { ENG: "p-deleted" },
    });
    assert.deepEqual(result, { projectId: "p-web", reason: null });
  });
});

describe("resolveMappedProject (GitHub)", () => {
  it("prefers a linked PR match over explicit GitHub repo rules and origin matches", () => {
    const result = resolveMappedProject({
      issue: githubIssue(),
      projects,
      repos: [repo("p-web", { githubRepos: ["acme/api"] })],
      lastProjectByTeam: {},
      prMatchedProjectIds: ["p-mobile"],
      issueRepoMatchedProjectIds: ["p-api"],
    });
    assert.deepEqual(result, { projectId: "p-mobile", reason: "Matched by linked PR" });
  });

  it("prefers an explicit githubRepos rule over an origin match", () => {
    const result = resolveMappedProject({
      issue: githubIssue(),
      projects,
      repos: [repo("p-web", { githubRepos: ["ACME/API"] })],
      lastProjectByTeam: {},
      issueRepoMatchedProjectIds: ["p-api"],
    });
    assert.deepEqual(result, { projectId: "p-web", reason: "Matched by repository acme/api" });
  });

  it("matches by issue repo origin and breaks ties between clones using lastProjectByTeam", () => {
    const result = resolveMappedProject({
      issue: githubIssue(),
      projects,
      repos: [],
      lastProjectByTeam: { "acme/api": "p-mobile" },
      issueRepoMatchedProjectIds: ["p-api", "p-mobile"],
    });
    assert.deepEqual(result, { projectId: "p-mobile", reason: "Matched by GitHub repository" });
  });

  it("does not apply Linear label rules to GitHub issues and returns null when unmatched", () => {
    const result = resolveMappedProject({
      issue: githubIssue({ labels: [{ id: "l1", name: "android", color: "#000" }] }),
      projects,
      repos: [repo("p-mobile", { labels: ["android"] })],
      lastProjectByTeam: {},
    });
    assert.deepEqual(result, { projectId: null, reason: null });
  });

  it("falls back to the last project used for that GitHub repo before asking the user", () => {
    const result = resolveMappedProject({
      issue: githubIssue(),
      projects,
      repos: [],
      lastProjectByTeam: { "acme/api": "p-api" },
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Last used for acme/api" });
  });
});
