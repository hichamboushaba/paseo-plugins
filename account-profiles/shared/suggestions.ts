import { matchesPathPrefix, normalizePathForMatch } from "./resolver.js";
import type { RoutingRuleDto } from "./types.js";

export interface SuggestionProject {
  readonly projectId: string;
  readonly projectRootPath: string;
}

export interface SuggestionProfile {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
}

export interface RuleSuggestion {
  readonly pattern: string;
  readonly profileId: string;
  /** Projects under the folder that would move to the suggested profile now. */
  readonly projectCount: number;
  readonly priority: number;
}

export interface SuggestRulesInput {
  readonly projects: readonly SuggestionProject[];
  readonly profiles: readonly SuggestionProfile[];
  readonly assignments: Readonly<Record<string, string>>;
  readonly rules: readonly RoutingRuleDto[];
  readonly homeDir: string;
  readonly caseInsensitive: boolean;
  /** Suggestion keys the user dismissed, as `${pattern}=>${profileId}`. */
  readonly dismissed: readonly string[];
}

/** The highest priority a rule can have. */
const MAX_PRIORITY = 1000;

interface FolderSuggestion extends RuleSuggestion {
  readonly folder: string;
}

function segmentsOf(path: string): string[] {
  return path.replace(/\\/gu, "/").replace(/\/{2,}/gu, "/").replace(/(.)\/$/u, "$1").split("/");
}

/** Every folder above a project root, from the top down. The root itself is left out. */
function ancestorFolders(projectRootPath: string): string[] {
  const segments = segmentsOf(projectRootPath);
  const folders: string[] = [];
  for (let count = 1; count < segments.length; count++) folders.push(segments.slice(0, count).join("/"));
  return folders;
}

function sameFolder(a: string, b: string, caseInsensitive: boolean): boolean {
  return normalizePathForMatch(a, null, caseInsensitive) === normalizePathForMatch(b, null, caseInsensitive);
}

/** True when `child` is inside `parent`, and is not `parent` itself. */
function isStrictlyUnder(child: string, parent: string, homeDir: string, caseInsensitive: boolean): boolean {
  return matchesPathPrefix(child, parent, homeDir, caseInsensitive) && !sameFolder(child, parent, caseInsensitive);
}

/** Suggests a routing rule for each folder whose projects the user has not sorted yet. Pure: the caller supplies every input. */
export function suggestRules(input: SuggestRulesInput): RuleSuggestion[] {
  const { projects, profiles, assignments, rules, homeDir, caseInsensitive, dismissed } = input;
  // With "/" as the home folder, as in some containers, `~/…` patterns would reach the whole machine.
  if (normalizePathForMatch(homeDir, null, false) === "/") return [];
  const sameCase = (key: string) => (caseInsensitive ? key.toLowerCase() : key);
  const dismissedKeys = new Set(dismissed.map(sameCase));
  const pathRules = rules.filter((rule) => rule.kind === "path_prefix");
  const homeSegments = segmentsOf(homeDir).length;

  /** The `~/…` pattern for a folder strictly below home, or null for folders that are not candidates. */
  function patternOf(folder: string): string | null {
    if (!isStrictlyUnder(folder, homeDir, homeDir, caseInsensitive)) return null;
    const relative = segmentsOf(folder).slice(homeSegments);
    if (relative.some((segment) => segment.startsWith("."))) return null;
    return `~/${relative.join("/")}`;
  }

  /** The profile a folder suggests: one named after it, or the one its direct children all use. */
  function profileFor(folder: string, descendants: readonly SuggestionProject[]): SuggestionProfile | null {
    const name = segmentsOf(folder).at(-1)?.toLowerCase() ?? "";
    const byName = profiles.find((profile) => profile.name.toLowerCase() === name || profile.id.toLowerCase() === name);
    if (byName !== undefined) return byName;

    const directChildren = descendants.filter(
      (project) =>
        assignments[project.projectId] !== undefined &&
        sameFolder(segmentsOf(project.projectRootPath).slice(0, -1).join("/"), folder, caseInsensitive),
    );
    const [first] = directChildren;
    if (first === undefined || directChildren.length < 2) return null;
    const profileId = assignments[first.projectId];
    const assignedBelow = descendants.filter((project) => assignments[project.projectId] !== undefined);
    if (!assignedBelow.every((project) => assignments[project.projectId] === profileId)) return null;
    return profiles.find((profile) => profile.id === profileId) ?? null;
  }

  function suggestionFor(folder: string, pattern: string): FolderSuggestion | null {
    const descendants = projects.filter((project) => isStrictlyUnder(project.projectRootPath, folder, homeDir, caseInsensitive));
    const profile = profileFor(folder, descendants);
    if (profile === null || profile.isDefault) return null;

    const affected = descendants.filter(
      (project) =>
        assignments[project.projectId] === undefined &&
        !pathRules.some((rule) => matchesPathPrefix(project.projectRootPath, rule.pattern, homeDir, caseInsensitive)),
    );
    if (affected.length === 0) return null;
    if (dismissedKeys.has(sameCase(`${pattern}=>${profile.id}`))) return null;

    // A suggestion ranks below every rule the user wrote.
    const priority = rules.length === 0 ? 0 : Math.min(MAX_PRIORITY, Math.max(...rules.map((rule) => rule.priority)) + 1);
    return { pattern, profileId: profile.id, projectCount: affected.length, priority, folder };
  }

  const candidates = new Map<string, FolderSuggestion>();
  for (const project of projects) {
    for (const folder of ancestorFolders(project.projectRootPath)) {
      const pattern = patternOf(folder);
      if (pattern === null) continue;
      const key = normalizePathForMatch(folder, null, caseInsensitive);
      if (candidates.has(key)) continue;
      const suggestion = suggestionFor(folder, pattern);
      if (suggestion !== null) candidates.set(key, suggestion);
    }
  }

  const all = [...candidates.values()];
  // When a folder and an enclosing folder suggest the same profile, only the outer one is offered.
  const outermost = all.filter(
    (suggestion) =>
      !all.some(
        (other) =>
          other !== suggestion &&
          other.profileId === suggestion.profileId &&
          isStrictlyUnder(suggestion.folder, other.folder, homeDir, caseInsensitive),
      ),
  );
  return outermost
    .map(({ pattern, profileId, projectCount, priority }) => ({ pattern, profileId, projectCount, priority }))
    .sort((a, b) => (a.pattern < b.pattern ? -1 : a.pattern > b.pattern ? 1 : 0));
}
