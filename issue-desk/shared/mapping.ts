import type { RepoConfig } from "./settings.js";
import type { IssueSummary } from "./types.js";

export interface MappableProject {
  id: string;
  name: string;
  rootPath: string;
}

export interface ProjectMatchResult {
  projectId: string | null;
  reason: string | null;
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

export function resolveMappedProject(input: {
  issue: Pick<IssueSummary, "team" | "project" | "labels">;
  projects: readonly MappableProject[];
  repos: readonly RepoConfig[];
  lastProjectByTeam: Readonly<Record<string, string>>;
  prMatchedProjectIds?: readonly string[];
}): ProjectMatchResult {
  const { issue, projects, repos, lastProjectByTeam, prMatchedProjectIds } = input;
  if (projects.length === 0) return { projectId: null, reason: null };

  const projectIds = new Set(projects.map((p) => p.id));

  // 1. Linked GitHub PR matches a Paseo project's origin remote.
  for (const id of prMatchedProjectIds ?? []) {
    if (projectIds.has(id)) {
      return { projectId: id, reason: "Matched by linked PR" };
    }
  }

  // 2. Explicit repo rule matching issue labels (most specific).
  const issueLabels = new Set(issue.labels.map((l) => norm(l.name)));
  if (issueLabels.size > 0) {
    for (const repo of repos) {
      if (!projectIds.has(repo.projectId)) continue;
      const hit = repo.labels.find((l) => issueLabels.has(norm(l)));
      if (hit) {
        return { projectId: repo.projectId, reason: `Matched by label "${hit}"` };
      }
    }
  }

  // 3. Explicit repo rule matching Linear project name.
  if (issue.project) {
    const linearProject = norm(issue.project.name);
    for (const repo of repos) {
      if (!projectIds.has(repo.projectId)) continue;
      if (repo.linearProjects.some((p) => norm(p) === linearProject)) {
        return { projectId: repo.projectId, reason: `Matched by project "${issue.project.name}"` };
      }
    }
  }

  // 4. Explicit repo rule matching Linear team key.
  const teamKey = norm(issue.team.key);
  for (const repo of repos) {
    if (!projectIds.has(repo.projectId)) continue;
    if (repo.teamKeys.some((k) => norm(k) === teamKey)) {
      return { projectId: repo.projectId, reason: `Matched by team ${issue.team.key}` };
    }
  }

  // 5. Direct name match between Linear project and Paseo project.
  if (issue.project) {
    const linearProject = norm(issue.project.name);
    const direct = projects.find((p) => norm(p.name) === linearProject);
    if (direct) {
      return { projectId: direct.id, reason: `Matched by project name` };
    }
  }

  // 6. Remembered last choice for this Linear team.
  const remembered = lastProjectByTeam[issue.team.key];
  if (remembered && projectIds.has(remembered)) {
    return { projectId: remembered, reason: `Last used for ${issue.team.key}` };
  }

  // 7. First available project.
  return { projectId: projects[0].id, reason: null };
}
