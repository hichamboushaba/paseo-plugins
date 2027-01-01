import type { RepoConfig } from "./settings.js";
import type { HostProject, IssueSummary } from "./types.js";

export interface ProjectMatchResult {
  projectId: string | null;
  reason: string | null;
}

function norm(value: string): string {
  return value.trim().toLowerCase();
}

function pickPreferredProject(
  candidates: readonly string[],
  projectIds: ReadonlySet<string>,
  remembered: string | undefined,
): string | null {
  const valid = candidates.filter((id) => projectIds.has(id));
  if (valid.length === 0) return null;
  if (remembered && valid.includes(remembered)) return remembered;
  return valid[0];
}

export function resolveMappedProject(input: {
  issue: Pick<IssueSummary, "provider" | "container" | "project" | "labels">;
  projects: readonly HostProject[];
  repos: readonly RepoConfig[];
  lastProjectByTeam: Readonly<Record<string, string>>;
  prMatchedProjectIds?: readonly string[];
  issueRepoMatchedProjectIds?: readonly string[];
}): ProjectMatchResult {
  const { issue, projects, repos, lastProjectByTeam, prMatchedProjectIds, issueRepoMatchedProjectIds } = input;
  if (projects.length === 0) return { projectId: null, reason: null };

  const projectIds = new Set(projects.map((p) => p.id));
  const remembered = lastProjectByTeam[issue.container.key];

  // 1. Linked GitHub PR matches a Paseo project's origin remote (ties broken by last used).
  const prHit = pickPreferredProject(prMatchedProjectIds ?? [], projectIds, remembered);
  if (prHit) {
    return { projectId: prHit, reason: "Matched by linked PR" };
  }

  if (issue.provider === "github") {
    const repoKey = norm(issue.container.key);

    // 2. Explicit GitHub repository rule configured in Settings > Repositories.
    for (const repo of repos) {
      if (!projectIds.has(repo.projectId)) continue;
      if (repo.githubRepos.some((entry) => norm(entry) === repoKey)) {
        return { projectId: repo.projectId, reason: `Matched by repository ${issue.container.key}` };
      }
    }

    // 3. Issue's own GitHub repository (fork/rename-resolved) matches a Paseo project's origin.
    const repoHit = pickPreferredProject(issueRepoMatchedProjectIds ?? [], projectIds, remembered);
    if (repoHit) {
      return { projectId: repoHit, reason: "Matched by GitHub repository" };
    }

    // 4. Remembered last choice for this GitHub repository.
    if (remembered && projectIds.has(remembered)) {
      return { projectId: remembered, reason: `Last used for ${issue.container.key}` };
    }

    // 5. Do not silently pick an unrelated first project for a GitHub issue; ask the user to choose.
    return { projectId: null, reason: null };
  }

  // Linear matching order:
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
  const teamKey = norm(issue.container.key);
  for (const repo of repos) {
    if (!projectIds.has(repo.projectId)) continue;
    if (repo.teamKeys.some((k) => norm(k) === teamKey)) {
      return { projectId: repo.projectId, reason: `Matched by team ${issue.container.key}` };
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
  if (remembered && projectIds.has(remembered)) {
    return { projectId: remembered, reason: `Last used for ${issue.container.key}` };
  }

  // 7. First available project.
  return { projectId: projects[0].id, reason: null };
}
