import type { AgentPin, ProfileResolutionSource, RoutingRuleDto } from "./types.js";

export interface ProfileResolution {
  profileId: string;
  source: ProfileResolutionSource;
  ruleId: string | null;
  matchedPattern: string | null;
}

export interface ResolverInput {
  /** Why Paseo is opening the agent. Null for resolution without an open, such as a preview. */
  reason: "create" | "resume" | "refresh" | "import" | null;
  /** The agent's stored pin, if it already has one. */
  pin: AgentPin | null;
  /** The draft composer's choice, sent as agent metadata. It wins over routing, and an unknown ID fails the open. */
  requestedProfileId: string | null;
  /** Parent agent IDs from the nearest parent upward. */
  ancestorAgentIds: readonly string[];
  /** Pins for the ancestors that have one. */
  pins: ReadonlyMap<string, AgentPin>;
  /** Null when the workspace has no known project. */
  project: { id: string; assignedProfileId: string | null } | null;
  /** Folders that rules match against: cwd, the workspace folder, and the project root. */
  paths: readonly string[];
  /** Origin URL of the project, or null when the project has no origin remote. */
  gitRemoteUrl: string | null;
  rules: readonly RoutingRuleDto[];
  hostDefaultProfileId: string | null;
  defaultProfileId: string;
  homeDir: string | null;
  caseInsensitive: boolean;
}

export function normalizePathForMatch(p: string, homeDir: string | null, caseInsensitive: boolean): string {
  let normalized = p.trim().normalize("NFC");
  if (homeDir !== null && (normalized === "~" || normalized.startsWith("~/"))) {
    normalized = homeDir + normalized.slice(1);
  }
  normalized = normalized.replace(/\\/gu, "/").replace(/\/{2,}/gu, "/");
  if (normalized.length > 1 && normalized.endsWith("/")) normalized = normalized.slice(0, -1);
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

export function matchesPathPrefix(
  projectPath: string,
  pattern: string,
  homeDir: string | null,
  caseInsensitive: boolean,
): boolean {
  if (pattern.trim() === "") return false;
  const path = normalizePathForMatch(projectPath, homeDir, caseInsensitive);
  const prefix = normalizePathForMatch(pattern, homeDir, caseInsensitive);
  return path === prefix || path.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}

export function normalizeGitRemote(raw: string): string {
  let value = raw.trim().toLowerCase();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//u.test(value);
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//u, "");
  value = value.replace(/^[^@/]+@/u, "");
  if (hasScheme) {
    value = value.replace(/^([^/:]+):\d+\//u, "$1/");
  } else {
    value = value.replace(/^([^/:]+):/u, "$1/");
  }
  return value.replace(/\/+$/u, "").replace(/\.git$/u, "").replace(/\/+$/u, "");
}

// An organization pattern such as "org/" or "org/*" matches on any host, so it becomes a glob.
function orgOnlyTarget(rawPattern: string): string | null {
  const trimmed = rawPattern.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) || trimmed.includes("@")) return null;
  const firstSegment = trimmed.split("/")[0] ?? "";
  if (!trimmed.includes("/") || /[.:*]/u.test(firstSegment)) return null;
  const normalized = normalizeGitRemote(trimmed);
  return trimmed.endsWith("/") ? `*/${normalized}/*` : `*/${normalized}`;
}

export function matchesGitRemote(remoteUrl: string, pattern: string): boolean {
  const remote = normalizeGitRemote(remoteUrl);
  const target = orgOnlyTarget(pattern) ?? normalizeGitRemote(pattern);
  if (target.includes("*")) {
    const source = target
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"))
      .join(".*");
    return new RegExp(`^${source}$`, "u").test(remote);
  }
  return remote === target || remote.startsWith(`${target}/`);
}

function sortRules(rules: readonly RoutingRuleDto[]): RoutingRuleDto[] {
  return [...rules].sort(
    (a, b) => a.priority - b.priority || b.pattern.length - a.pattern.length || a.createdAt - b.createdAt,
  );
}

function ruleMatches(input: ResolverInput, rule: RoutingRuleDto): boolean {
  if (rule.kind === "git_remote") {
    return input.gitRemoteUrl !== null && matchesGitRemote(input.gitRemoteUrl, rule.pattern);
  }
  return input.paths.some((path) => matchesPathPrefix(path, rule.pattern, input.homeDir, input.caseInsensitive));
}

function firstPinned(ids: readonly string[], pins: ReadonlyMap<string, AgentPin>): AgentPin | null {
  for (const id of ids) {
    const pin = pins.get(id);
    if (pin !== undefined) return pin;
  }
  return null;
}

/**
 * Picks the profile for an agent open. Precedence: an existing pin, then the host-default profile for
 * an agent that predates the plugin, then the draft choice, the parent chain, the project assignment,
 * the routing rules, and finally the default profile. A draft choice is never checked here for existence.
 */
export function resolveProfileForContext(input: ResolverInput): ProfileResolution {
  if (input.pin !== null) {
    const pin = input.pin;
    return {
      profileId: pin.profileId,
      source: pin.source,
      ruleId: pin.ruleId,
      matchedPattern: pin.matchedPattern,
    };
  }

  const hostDefaultOrDefault = input.hostDefaultProfileId ?? input.defaultProfileId;
  if (input.reason === "resume" || input.reason === "refresh") {
    return resolved(hostDefaultOrDefault, "pre_install_default");
  }
  if (input.reason === "import") {
    return resolved(hostDefaultOrDefault, "import_default");
  }

  // Fails closed: an ID that names no profile is returned as is, so the open rejects it instead of routing elsewhere.
  if (input.requestedProfileId !== null) return resolved(input.requestedProfileId, "draft_choice");

  const parentPin = firstPinned(input.ancestorAgentIds, input.pins);
  if (parentPin !== null) return resolved(parentPin.profileId, "parent_inherited");

  if (input.project?.assignedProfileId) return resolved(input.project.assignedProfileId, "project_assignment");

  const rule = sortRules(input.rules).find((candidate) => ruleMatches(input, candidate));
  if (rule !== undefined) {
    return {
      profileId: rule.profileId,
      source: "rule",
      ruleId: rule.id,
      matchedPattern: rule.pattern,
    };
  }

  return resolved(input.defaultProfileId, "default");
}

function resolved(profileId: string, source: ProfileResolutionSource): ProfileResolution {
  return { profileId, source, ruleId: null, matchedPattern: null };
}

