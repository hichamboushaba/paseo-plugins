import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { emptyRepoConfig, type RepoConfig } from "./settings.js";
import { resolveMappedProject, type MappableProject } from "./mapping.js";
import type { IssueSummary } from "./types.js";

const projects: MappableProject[] = [
  { id: "p-web", name: "Web", rootPath: "/code/web" },
  { id: "p-api", name: "API", rootPath: "/code/api" },
  { id: "p-mobile", name: "Mobile", rootPath: "/code/mobile" },
];

type MappableIssue = Pick<IssueSummary, "team" | "project" | "labels">;

function issue(overrides: Partial<MappableIssue> = {}): MappableIssue {
  return {
    team: { id: "team-eng", key: "ENG", name: "Engineering" },
    project: null,
    labels: [],
    ...overrides,
  };
}

function repo(projectId: string, overrides: Partial<RepoConfig> = {}): RepoConfig {
  return { ...emptyRepoConfig({ projectId, displayName: projectId, rootPath: `/code/${projectId}` }), ...overrides };
}

describe("resolveMappedProject", () => {
  it("returns no project when there are no Paseo projects", () => {
    const result = resolveMappedProject({ issue: issue(), projects: [], repos: [], lastProjectByTeam: {} });
    assert.deepEqual(result, { projectId: null, reason: null });
  });

  it("prefers a project matched by a linked pull request over every rule", () => {
    const result = resolveMappedProject({
      issue: issue({ labels: [{ id: "l1", name: "backend", color: "#000" }] }),
      projects,
      repos: [repo("p-web", { labels: ["backend"], teamKeys: ["ENG"] })],
      lastProjectByTeam: { ENG: "p-mobile" },
      prMatchedProjectIds: ["p-api"],
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Matched by linked PR" });
  });

  it("prefers an issue label rule over Linear project and team key rules", () => {
    const result = resolveMappedProject({
      issue: issue({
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
      issue: issue({ project: { id: "lp", name: "Checkout" } }),
      projects,
      repos: [repo("p-api", { teamKeys: ["ENG"] }), repo("p-web", { linearProjects: ["checkout"] })],
      lastProjectByTeam: {},
    });
    assert.deepEqual(result, { projectId: "p-web", reason: 'Matched by project "Checkout"' });
  });

  it("uses a team key rule when no label or project rule applies", () => {
    const result = resolveMappedProject({
      issue: issue(),
      projects,
      repos: [repo("p-api", { teamKeys: ["eng"] })],
      lastProjectByTeam: {},
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Matched by team ENG" });
  });

  it("matches a Paseo project by the Linear project name when no repo rule applies", () => {
    const result = resolveMappedProject({
      issue: issue({ project: { id: "lp", name: "mobile" } }),
      projects,
      repos: [],
      lastProjectByTeam: { ENG: "p-api" },
    });
    assert.deepEqual(result, { projectId: "p-mobile", reason: "Matched by project name" });
  });

  it("reuses the last project chosen for the same Linear team", () => {
    const result = resolveMappedProject({
      issue: issue(),
      projects,
      repos: [],
      lastProjectByTeam: { ENG: "p-api" },
    });
    assert.deepEqual(result, { projectId: "p-api", reason: "Last used for ENG" });
  });

  it("ignores a remembered project that no longer exists and falls back to the first project", () => {
    const result = resolveMappedProject({
      issue: issue(),
      projects,
      repos: [],
      lastProjectByTeam: { ENG: "p-deleted" },
    });
    assert.deepEqual(result, { projectId: "p-web", reason: null });
  });
});
