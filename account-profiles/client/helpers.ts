import { profileIdSchema } from "../shared/providers.js";
import type { ManagedProviderId, ProfileColor } from "../shared/providers.js";
import { profileNameSchema } from "../shared/types.js";
import type {
  AccountChange,
  ProfileDto,
  ProfileResolutionSource,
  ProviderAuthStatus,
  ResolvePreview,
  ResolvedProfilePaths,
  RoutingRuleKind,
} from "../shared/types.js";

/** Select value that means "follow routing rules". */
export const AUTO_VALUE = "__auto__";
/** Select value that means "no profile uses the existing CLI logins". */
export const NONE_VALUE = "__none__";

export const PROFILE_COLOR_LABELS: Record<ProfileColor, string> = {
  neutral: "Gray",
  blue: "Blue",
  green: "Green",
  amber: "Amber",
  purple: "Purple",
  rose: "Rose",
};

const PROFILE_COLOR_HEX: Record<Exclude<ProfileColor, "neutral">, string> = {
  blue: "#3b82f6",
  green: "#10b981",
  amber: "#f59e0b",
  purple: "#a855f7",
  rose: "#f43f5e",
};

/** The colored dot for a profile. Gray follows the theme's muted text so it stays readable in both themes. */
export function profileColorHex(
  color: ProfileColor,
  theme: { readonly colors: { readonly foregroundMuted: string } },
): string {
  return color === "neutral" ? theme.colors.foregroundMuted : PROFILE_COLOR_HEX[color];
}

export function formatResolutionSource(source: ProfileResolutionSource): string {
  switch (source) {
    case "draft_choice":
      return "Chosen in composer";
    case "parent_inherited":
      return "Inherited from parent chat";
    case "project_assignment":
      return "Project assignment";
    case "rule":
      return "Routing rule";
    case "default":
      return "Default profile";
    case "pre_install_default":
      return "Existing chat";
    case "import_default":
      return "Imported chat";
    case "switched":
      return "Switched manually";
  }
}

/** Short reason shown in composer dropdown descriptions next to "Auto · <Profile>". */
export function formatShortResolutionReason(preview: Pick<ResolvePreview, "source" | "matchedPattern">): string {
  switch (preview.source) {
    case "project_assignment":
      return "Assigned to this project";
    case "rule":
      return preview.matchedPattern === null ? "Matched a routing rule" : `Matches ${preview.matchedPattern}`;
    case "default":
      return "Default profile";
    case "parent_inherited":
      return "Inherited from parent chat";
    case "draft_choice":
      return "Chosen for this chat";
    case "pre_install_default":
      return "Kept on existing CLI logins";
    case "import_default":
      return "Imported with existing CLI logins";
    case "switched":
      return "Switched manually";
  }
}

/** "Personal", "Personal or Work", "Personal, Work, or Client". */
export function joinProfileNames(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, or ${names[names.length - 1]}`;
}

/** "Work in shop-app. Personal in blog." A profile with several projects shows how many instead. */
export function describeProfilesByProject(previews: readonly { profileName: string; projectName?: string }[]): string {
  const projects = new Map<string, Set<string>>();
  for (const { profileName, projectName } of previews) {
    const names = projects.get(profileName) ?? new Set<string>();
    if (projectName !== undefined) names.add(projectName);
    projects.set(profileName, names);
  }
  return [...projects]
    .sort(([, a], [, b]) => a.size - b.size)
    .map(([profileName, names]) => `${profileName} in ${names.size === 1 ? [...names][0] : `${names.size} projects`}.`)
    .join(" ");
}

/** Short description shown beneath a profile option in the composer picker. */
export function formatProfileOptionDescription(profile: Pick<ProfileDto, "isDefault" | "usesHostDefaults">): string {
  const mode = profile.usesHostDefaults ? "Existing CLI logins" : "Isolated";
  return profile.isDefault ? `${mode} · Default` : mode;
}

export interface ResolutionDetailInput {
  source: ProfileResolutionSource;
  matchedPattern: string | null;
}

/** Plain-English sentence explaining why this profile was selected. */
export function formatResolutionDetail({ source, matchedPattern }: ResolutionDetailInput): string {
  switch (source) {
    case "draft_choice":
      return "You picked this profile for the chat.";
    case "parent_inherited":
      return "Subagents use their parent chat's profile.";
    case "project_assignment":
      return "Matched this project's assignment.";
    case "rule":
      return matchedPattern === null ? "Matched a routing rule." : `Matched "${matchedPattern}".`;
    case "default":
      return "No assignment or rule matched.";
    case "pre_install_default":
      return "Started before Account Profiles was installed, so it keeps your existing CLI logins.";
    case "import_default":
      return "Imported chats keep your existing CLI logins so their history stays readable.";
    case "switched":
      return "You moved this chat here.";
  }
}

export function formatAuthStatus(status: ProviderAuthStatus["status"]): string {
  switch (status) {
    case "authenticated":
      return "Signed in";
    case "unauthenticated":
      return "Signed out";
    case "expired":
      return "Expired";
    case "not_installed":
      return "Not installed";
    case "error":
      return "Check failed";
  }
}

export type AuthTone = "success" | "warning" | "danger" | "muted";

export function authStatusTone(status: ProviderAuthStatus["status"]): AuthTone {
  switch (status) {
    case "authenticated":
      return "success";
    case "expired":
      return "warning";
    case "error":
      return "danger";
    case "unauthenticated":
    case "not_installed":
      return "muted";
  }
}

/** The email and plan for a signed-in account, or the probe's message otherwise. Null when there is nothing to show. */
export function formatAuthDetail(status: ProviderAuthStatus): string | null {
  if (status.status === "authenticated") {
    const parts = [status.email, status.planLabel].filter((part): part is string => part !== null && part !== "");
    return parts.length === 0 ? null : parts.join(" · ");
  }
  return status.message;
}

export function slugifyProfileName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

export function validateProfileId(id: string): string | null {
  return profileIdSchema.safeParse(id).success ? null : "Use 1–32 lowercase letters, numbers, or dashes.";
}

export function validateProfileName(name: string): string | null {
  if (name.trim() === "") return "Enter a profile name.";
  return profileNameSchema.safeParse(name).success ? null : "Use 48 characters or fewer.";
}

export function validateRulePattern(kind: RoutingRuleKind, pattern: string): string | null {
  const trimmed = pattern.trim();
  if (trimmed === "") return "Enter a pattern.";
  if (kind === "path_prefix" && !/^(\/|~)/u.test(trimmed)) return "Folder paths must start with ~ or /, such as ~/Work.";
  return null;
}

/** A whole number from -1000 to 1000, as the routing rule priority accepts. Null when the text is not one. */
export function parsePriority(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?\d+$/u.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= -1000 && value <= 1000 ? value : null;
}

/** The composer pill for a chat's profile. The default profile's pill is hidden unless the setting shows it or a preparation error needs attention. */
export function shouldShowComposerPill(input: {
  isDefaultProfile: boolean;
  showDefaultPill: boolean;
  hasPreparationError: boolean;
}): boolean {
  return input.hasPreparationError || input.showDefaultPill || !input.isDefaultProfile;
}

/** Why a profile can't be deleted or reset yet, or null when allowed. */
export function deleteBlockReason(
  profile: Pick<ProfileDto, "name" | "isDefault" | "usesHostDefaults" | "pinnedAgentCount">,
): string | null {
  if (profile.isDefault) return `"${profile.name}" is the default profile. Make another profile the default first.`;
  if (profile.usesHostDefaults) {
    return `"${profile.name}" uses your existing CLI logins. Give them to another profile first.`;
  }
  const count = profile.pinnedAgentCount;
  if (count === 0) return null;
  return count === 1
    ? `"${profile.name}" is used by 1 chat. Archive it first.`
    : `"${profile.name}" is used by ${count} chats. Archive them first.`;
}

/** Trims a folder override and turns an empty one into null, which means the plugin-managed folder. */
export function normalizeOverride(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export interface FolderSettings {
  usesHostDefaults: boolean;
  claudeDirOverride: string | null;
  codexDirOverride: string | null;
  agyDirOverride: string | null;
}

/** True when saving these folder settings changes where a profile's sign-ins live. */
export function foldersChanged(profile: ProfileDto, next: FolderSettings): boolean {
  return (
    next.usesHostDefaults !== profile.usesHostDefaults ||
    next.claudeDirOverride !== profile.claudeDirOverride ||
    next.codexDirOverride !== profile.codexDirOverride ||
    next.agyDirOverride !== profile.agyDirOverride
  );
}

export function formatIsolationMode(usesHostDefaults: boolean): string {
  return usesHostDefaults ? "Uses existing CLI logins" : "Isolated folders";
}

/** Compact one-line summary for the collapsed Folders disclosure row. */
export function formatFoldersPreview(profile: Pick<ProfileDto, "usesHostDefaults" | "resolvedPaths">): string {
  if (profile.usesHostDefaults) return "~/.claude, ~/.codex, ~/.gemini";
  if (profile.resolvedPaths === null) return "Not created yet";
  const parts = profile.resolvedPaths.claudeDir.split("/");
  if (parts.length >= 2) return parts.slice(0, -1).join("/");
  return profile.resolvedPaths.claudeDir;
}

/** The three folders a profile resolves to, labelled as the settings screen shows them. Empty when the profile has no paths yet. */
export function formatFolderSummary(paths: ResolvedProfilePaths | null): { label: string; path: string }[] {
  if (paths === null) return [];
  return [
    { label: "Claude Code", path: paths.claudeDir },
    { label: "Codex", path: paths.codexDir },
    { label: "Antigravity", path: paths.agyHomeDir },
  ];
}

export function formatRuleKind(kind: RoutingRuleKind): string {
  return kind === "path_prefix" ? "Folder" : "Git remote";
}

/** The profile ID a composer metadata value names, or null for Auto and for anything that is not a string. */
export function requestedProfileIdOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** The message of a failed call, or the fallback when the failure carries none. */
export function errorMessage(cause: unknown, fallback: string): string {
  if (!(cause instanceof Error)) return fallback;
  // Paseo wraps a plugin's message as "Request failed: <message> requestType=… code=…".
  const message = cause.message.replace(/^Request failed: /u, "").replace(/ requestType=\S+(?: code=\S+)?/gu, "");
  return message === "" ? fallback : message;
}

/** The account a profile's sign-in was last seen with, when it now shows a different one. Null when nothing changed. */
export function changedAccountFrom(
  changes: readonly AccountChange[],
  profileId: string,
  providerId: ManagedProviderId,
): string | null {
  return changes.find((change) => change.profileId === profileId && change.providerId === providerId)?.from ?? null;
}
