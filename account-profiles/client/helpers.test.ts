import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUESTED_PROFILE_METADATA_KEY, requestedProfileIdOf } from "../shared/providers.js";
import { profileRemoveBlockReason, type ProfileDto, type ProviderAuthStatus } from "../shared/types.js";
import {
  advanceSwitchNotice,
  authStatusTone,
  changedAccountFrom,
  describeHostLoginsChange,
  describeProfilesByProject,
  errorMessage,
  foldersChanged,
  formatAuthDetail,
  formatAuthStatus,
  formatFoldersPreview,
  formatFolderSummary,
  formatProfileOptionDescription,
  formatResolutionDetail,
  formatResolutionSource,
  formatShortResolutionReason,
  joinProfileNames,
  normalizeOverride,
  parsePriority,
  profileColorHex,
  shouldShowProfileIndicator,
  slugifyProfileName,
  validateProfileId,
  validateProfileName,
  validateRulePattern,
} from "./helpers.js";

const theme = { colors: { foregroundMuted: "#777777" } };

function profile(overrides: Partial<ProfileDto> = {}): ProfileDto {
  return {
    id: "work",
    name: "Work",
    color: "amber",
    usesHostDefaults: false,
    isDefault: false,
    claudeDirOverride: null,
    codexDirOverride: null,
    agyDirOverride: null,
    isPrepared: true,
    preparedError: null,
    pinnedAgentCount: 0,
    resolvedPaths: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function auth(overrides: Partial<ProviderAuthStatus> = {}): ProviderAuthStatus {
  return {
    status: "authenticated",
    email: null,
    accountId: null,
    planLabel: null,
    authMethod: null,
    configDir: "/tmp/config",
    message: null,
    checkedAt: 1,
    ...overrides,
  };
}

test("profile colors map to the fixed hex palette, and neutral follows the theme", () => {
  assert.equal(profileColorHex("neutral", theme), "#777777");
  const hexes = (["blue", "green", "amber", "purple", "rose"] as const).map((color) => profileColorHex(color, theme));
  for (const hex of hexes) assert.match(hex, /^#[0-9a-f]{6}$/u);
  assert.equal(new Set(hexes).size, hexes.length);
});

test("every resolution source has a label", () => {
  assert.equal(formatResolutionSource("draft_choice"), "Chosen in composer");
  assert.equal(formatResolutionSource("parent_inherited"), "Inherited from parent chat");
  assert.equal(formatResolutionSource("project_assignment"), "Project assignment");
  assert.equal(formatResolutionSource("rule"), "Routing rule");
  assert.equal(formatResolutionSource("default"), "Default profile");
  assert.equal(formatResolutionSource("pre_install_default"), "Existing chat");
  assert.equal(formatResolutionSource("import_default"), "Imported chat");
  assert.equal(formatResolutionSource("switched"), "Switched manually");
});

test("switched source explains the manual switch", () => {
  assert.equal(formatShortResolutionReason({ source: "switched", matchedPattern: null }), "Switched manually");
  assert.equal(formatResolutionDetail({ source: "switched", matchedPattern: null }), "You moved this chat here.");
});

test("short resolution reasons explain why Auto resolved to a profile", () => {
  assert.equal(formatShortResolutionReason({ source: "project_assignment", matchedPattern: null }), "Assigned to this project");
  assert.equal(formatShortResolutionReason({ source: "rule", matchedPattern: "~/Work" }), "Matches ~/Work");
  assert.equal(formatShortResolutionReason({ source: "rule", matchedPattern: null }), "Matched a routing rule");
  assert.equal(formatShortResolutionReason({ source: "default", matchedPattern: null }), "Default profile");
});

test("several possible Auto profiles are joined into one readable label", () => {
  assert.equal(joinProfileNames(["Work"]), "Work");
  assert.equal(joinProfileNames(["Personal", "Work"]), "Personal or Work");
  assert.equal(joinProfileNames(["Personal", "Work", "Client"]), "Personal, Work, or Client");
});

test("profile option descriptions distinguish host logins, isolated profiles, and default", () => {
  assert.equal(formatProfileOptionDescription({ usesHostDefaults: true, isDefault: true }), "Existing CLI logins · Default");
  assert.equal(formatProfileOptionDescription({ usesHostDefaults: false, isDefault: false }), "Isolated");
  assert.equal(formatProfileOptionDescription({ usesHostDefaults: false, isDefault: true }), "Isolated · Default");
});

test("a rule's detail names the matched pattern", () => {
  assert.equal(formatResolutionDetail({ source: "rule", matchedPattern: "~/Work" }), 'Matched "~/Work".');
  assert.equal(formatResolutionDetail({ source: "rule", matchedPattern: null }), "Matched a routing rule.");
});

test("sign-in status has a label and a tone for each state", () => {
  assert.equal(formatAuthStatus("authenticated"), "Signed in");
  assert.equal(formatAuthStatus("unauthenticated"), "Signed out");
  assert.equal(formatAuthStatus("expired"), "Expired");
  assert.equal(formatAuthStatus("not_installed"), "Not installed");
  assert.equal(formatAuthStatus("error"), "Check failed");
  assert.equal(authStatusTone("authenticated"), "success");
  assert.equal(authStatusTone("expired"), "warning");
  assert.equal(authStatusTone("error"), "danger");
  assert.equal(authStatusTone("unauthenticated"), "muted");
});

test("a signed-in account shows its email and plan, and other states show the probe message", () => {
  assert.equal(
    formatAuthDetail(auth({ email: "a@example.com", planLabel: "Pro" })),
    "a@example.com · Pro",
  );
  assert.equal(formatAuthDetail(auth({ email: null, planLabel: null })), null);
  assert.equal(
    formatAuthDetail(auth({ status: "expired", message: "Log in again" })),
    "Log in again",
  );
});

test("profile names become lowercase dashed IDs", () => {
  assert.equal(slugifyProfileName("Work Account"), "work-account");
  assert.equal(slugifyProfileName("  Personal!! "), "personal");
  assert.equal(slugifyProfileName("!!!"), "");
  assert.equal(slugifyProfileName("A".repeat(40)).length, 32);
});

test("profile IDs and names are validated", () => {
  assert.equal(validateProfileId("work-1"), null);
  assert.notEqual(validateProfileId("-work"), null);
  assert.notEqual(validateProfileId("Work"), null);
  assert.equal(validateProfileName("Work"), null);
  assert.equal(validateProfileName("   "), "Enter a profile name.");
  assert.equal(validateProfileName("x".repeat(49)), "Use 48 characters or fewer.");
});

test("rule patterns for folders start with ~ or /", () => {
  assert.equal(validateRulePattern("path_prefix", "~/DevProjects/Work"), null);
  assert.equal(validateRulePattern("path_prefix", "/Users/me/Work"), null);
  assert.notEqual(validateRulePattern("path_prefix", "Work"), null);
  assert.equal(validateRulePattern("git_remote", "github.com/acme/*"), null);
  assert.equal(validateRulePattern("git_remote", " "), "Enter a pattern.");
});

test("priorities are whole numbers from -1000 to 1000", () => {
  assert.equal(parsePriority("0"), 0);
  assert.equal(parsePriority(" -5 "), -5);
  assert.equal(parsePriority("1000"), 1000);
  assert.equal(parsePriority("1001"), null);
  assert.equal(parsePriority("2.5"), null);
  assert.equal(parsePriority("-"), null);
});

test("the default profile's pill stays hidden unless the setting or an error asks for it", () => {
  assert.equal(
    shouldShowProfileIndicator({ isDefaultProfile: true, showDefaultPill: false, hasPreparationError: false }),
    false,
  );
  assert.equal(
    shouldShowProfileIndicator({ isDefaultProfile: true, showDefaultPill: true, hasPreparationError: false }),
    true,
  );
  assert.equal(
    shouldShowProfileIndicator({ isDefaultProfile: true, showDefaultPill: false, hasPreparationError: true }),
    true,
  );
  assert.equal(
    shouldShowProfileIndicator({ isDefaultProfile: false, showDefaultPill: false, hasPreparationError: false }),
    true,
  );
});

test("describeHostLoginsChange explains ownership moves and returns null when nothing changes", () => {
  const owner = profile({ id: "work", name: "Work", usesHostDefaults: true, pinnedAgentCount: 3 });
  const target = profile({ id: "personal", name: "Personal", pinnedAgentCount: 0 });

  assert.equal(describeHostLoginsChange(owner, owner), null);
  assert.equal(describeHostLoginsChange(null, null), null);

  const none = describeHostLoginsChange(owner, null);
  assert.equal(none?.title, "Stop using existing CLI logins?");
  assert.equal(none?.confirmLabel, "Make all profiles isolated");
  assert.equal(none?.destructive, true);
  assert.match(none?.lines.join("\n") ?? "", /Work's 3 open chats keep their history in those folders, so they may not continue\./u);

  const give = describeHostLoginsChange(owner, target);
  assert.equal(give?.title, "Give existing CLI logins to Personal?");
  assert.equal(give?.confirmLabel, "Give logins to Personal");
  assert.equal(give?.destructive, false);
  assert.match(give?.lines.join("\n") ?? "", /Work will use|Personal will use ~\/\.claude/u);
  assert.match(give?.lines.join("\n") ?? "", /Work's 3 open chats move to Personal\. They keep their history and sign-ins\./u);

  const withTargetChats = describeHostLoginsChange(owner, profile({ id: "personal", name: "Personal", pinnedAgentCount: 2 }));
  assert.equal(withTargetChats?.destructive, true);
  assert.match(withTargetChats?.lines.join("\n") ?? "", /Personal's 2 open chats keep their history in Personal's own folders, so they may not continue/u);

  const customOwner = profile({ id: "work", name: "Work", usesHostDefaults: true, pinnedAgentCount: 1, claudeDirOverride: "/elsewhere/claude" });
  const custom = describeHostLoginsChange(customOwner, target);
  assert.equal(custom?.destructive, true);
  assert.match(custom?.lines.join("\n") ?? "", /Work keeps its 1 open chat, but chats for providers without a custom folder may not continue\./u);

  const customTarget = describeHostLoginsChange(owner, profile({ id: "personal", name: "Personal", pinnedAgentCount: 0, claudeDirOverride: "/elsewhere/claude" }));
  assert.equal(customTarget?.destructive, true);
  assert.match(customTarget?.lines.join("\n") ?? "", /will use its custom folders where set/u);
  assert.match(customTarget?.lines.join("\n") ?? "", /move to Personal\. Chats for providers with a custom folder on Personal may not continue/u);
  assert.doesNotMatch(customTarget?.lines.join("\n") ?? "", /keep their history and sign-ins/u);

  const noOwner = describeHostLoginsChange(null, target);
  assert.equal(noOwner?.destructive, false);
  assert.equal(noOwner?.lines.length, 1);
  assert.doesNotMatch(noOwner?.lines[0] ?? "", /moves to its own folders/u);
});

test("deleting or resetting a profile is blocked while it is default, owns host logins, or has pinned chats", () => {
  assert.match(profileRemoveBlockReason(profile({ isDefault: true }), 0) ?? "", /is the default profile/u);
  assert.match(profileRemoveBlockReason(profile({ usesHostDefaults: true }), 0) ?? "", /existing CLI logins/u);
  assert.match(profileRemoveBlockReason(profile(), 1) ?? "", /used by 1 chat\./u);
  assert.match(profileRemoveBlockReason(profile(), 2) ?? "", /used by 2 chats\./u);
  assert.equal(profileRemoveBlockReason(profile(), 0), null);
});

test("changing a folder setting is detected only when it changes the resolved folders", () => {
  const current = profile({ claudeDirOverride: "/a" });
  const same = { usesHostDefaults: false, claudeDirOverride: "/a", codexDirOverride: null, agyDirOverride: null };
  assert.equal(foldersChanged(current, same), false);
  assert.equal(foldersChanged(current, { ...same, claudeDirOverride: "/b" }), true);
  assert.equal(foldersChanged(current, { ...same, usesHostDefaults: true }), true);
});

test("an empty folder override means the plugin-managed folder", () => {
  assert.equal(normalizeOverride("   "), null);
  assert.equal(normalizeOverride(" /tmp/claude "), "/tmp/claude");
});

test("folder previews and summaries describe host-default and isolated paths cleanly", () => {
  assert.equal(formatFoldersPreview({ usesHostDefaults: true, resolvedPaths: null }), "~/.claude, ~/.codex, ~/.gemini");
  assert.equal(formatFoldersPreview({ usesHostDefaults: false, resolvedPaths: null }), "Not created yet");
  assert.equal(
    formatFoldersPreview({
      usesHostDefaults: false,
      resolvedPaths: {
        claudeDir: "/Users/me/.paseo/account-profiles/profiles/work/claude",
        codexDir: "/Users/me/.paseo/account-profiles/profiles/work/codex",
        agyHomeDir: "/Users/me/.paseo/account-profiles/profiles/work/antigravity-home",
        agyGeminiDir: "/Users/me/.paseo/account-profiles/profiles/work/antigravity-home/.gemini",
        agyDataDir: "/Users/me/.paseo/account-profiles/profiles/work/antigravity-home/.gemini/antigravity-cli",
      },
    }),
    "/Users/me/.paseo/account-profiles/profiles/work",
  );
  assert.deepEqual(formatFolderSummary(null), []);
  assert.deepEqual(
    formatFolderSummary({
      claudeDir: "/c",
      codexDir: "/x",
      agyHomeDir: "/a",
      agyGeminiDir: "/g",
      agyDataDir: "/d",
    }).map((entry) => entry.label),
    ["Claude Code", "Codex", "Antigravity"],
  );
});

test("composer metadata names a profile only when it holds a non-empty string", () => {
  assert.equal(requestedProfileIdOf({ [REQUESTED_PROFILE_METADATA_KEY]: "work" }), "work");
  assert.equal(requestedProfileIdOf({ [REQUESTED_PROFILE_METADATA_KEY]: "" }), null);
  assert.equal(requestedProfileIdOf({ [REQUESTED_PROFILE_METADATA_KEY]: null }), null);
  assert.equal(requestedProfileIdOf({ [REQUESTED_PROFILE_METADATA_KEY]: 3 }), null);
  assert.equal(requestedProfileIdOf({}), null);
});

test("a failed call reports its message, or the fallback when it has none", () => {
  assert.equal(errorMessage(new Error("Profile is in use."), "Could not save."), "Profile is in use.");
  assert.equal(errorMessage(new Error(""), "Could not save."), "Could not save.");
  assert.equal(errorMessage("boom", "Could not save."), "Could not save.");
});

test("a failed call's message loses the wrapper Paseo adds", () => {
  const wrapped = "Request failed: Profile is in use. requestType=plugin.rpc.invoke.request code=handler_error";
  assert.equal(errorMessage(new Error(wrapped), "Could not save."), "Profile is in use.");
});

test("a changed account is found for its own profile and provider only", () => {
  const changes = [{ profileId: "work", providerId: "claude" as const, from: "a@x.com", to: "b@x.com" }];
  assert.equal(changedAccountFrom(changes, "work", "claude"), "a@x.com");
  assert.equal(changedAccountFrom(changes, "work", "codex"), null);
  assert.equal(changedAccountFrom(changes, "personal", "claude"), null);
});

test("when Auto depends on the project, each profile says where it applies", () => {
  const preview = (profileName: string, projectName: string) => ({ profileName, projectName });
  assert.equal(describeProfilesByProject([preview("Work", "shop-app"), preview("Personal", "blog")]), "Work in shop-app. Personal in blog.");
  assert.equal(
    describeProfilesByProject([preview("Work", "a"), preview("Work", "b"), preview("Work", "b"), preview("Personal", "blog")]),
    "Personal in blog. Work in 2 projects.",
  );
});

test("advanceSwitchNotice announces the first notice after load, but not one that was already there", () => {
  assert.deepEqual(advanceSwitchNotice(null, 4), { seen: 4, isNew: false });
  assert.deepEqual(advanceSwitchNotice(null, null), { seen: 0, isNew: false });
  assert.deepEqual(advanceSwitchNotice(0, 1), { seen: 1, isNew: true });
  assert.deepEqual(advanceSwitchNotice(1, 1), { seen: 1, isNew: false });
});
