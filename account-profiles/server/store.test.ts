import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openProfileStore, profileDraftOps, seedState, storeError, type StoredState } from "./store.js";
import type { AgentPin, RoutingRuleDto } from "../shared/types.js";

function setup(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "ap-store-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, file: path.join(root, "data", "state.json") };
}

function pin(agentId: string, profileId: string): AgentPin {
  return { agentId, profileId, source: "pre_install_default", ruleId: null, matchedPattern: null, pinnedAt: 1 };
}

function rule(id: string, profileId: string): RoutingRuleDto {
  return { id, kind: "path_prefix", pattern: "/repos", profileId, priority: 0, createdAt: 1 };
}

test("a first run seeds Personal as the host-default profile and Work as isolated, in a 0600 file", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  const profiles = store.snapshot().profiles;
  assert.deepEqual(
    profiles.map((p) => [p.id, p.color, p.usesHostDefaults, p.isDefault]),
    [
      ["personal", "blue", true, true],
      ["work", "amber", false, false],
    ],
  );
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

test("an existing state.json is read as is and never reseeded", async (t) => {
  const { file } = setup(t);
  const first = await openProfileStore({ filePath: file, now: () => 100 });
  await first.mutate((draft) => profileDraftOps.setSettings(draft, { showDefaultPill: true }));
  const reopened = await openProfileStore({ filePath: file, now: () => 999 });
  assert.equal(reopened.snapshot().settings.showDefaultPill, true);
  assert.equal(reopened.snapshot().profiles.length, 2);
});

test("a state.json saved before dismissed suggestions and account labels existed still loads, with none of either", async (t) => {
  const { file } = setup(t);
  const { settings: _settings, knownAccounts: _knownAccounts, ...rest } = seedState(100);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...rest, settings: { showDefaultPill: true } }));
  const store = await openProfileStore({ filePath: file, now: () => 999 });
  assert.deepEqual(store.snapshot().settings, { showDefaultPill: true, composerProfilePlacement: "above", shareMcpServers: true, shareCodexMcpSignIns: false, dismissedSuggestions: [] });
  assert.deepEqual(store.snapshot().knownAccounts, {});
});

test("a damaged state.json fails closed: the open throws and the file is left exactly as it was", async (t) => {
  const { file } = setup(t);
  mkdirSync(path.dirname(file), { recursive: true });
  const damaged = '{"version": 1, "profiles": [';
  writeFileSync(file, damaged);
  await assert.rejects(openProfileStore({ filePath: file }), /Could not read .*state\.json.*not valid JSON/su);
  assert.equal(readFileSync(file, "utf8"), damaged);
});

test("a state.json that matches no known shape fails closed", async (t) => {
  const { file } = setup(t);
  mkdirSync(path.dirname(file));
  writeFileSync(file, JSON.stringify({ version: 2, profiles: [] }));
  await assert.rejects(openProfileStore({ filePath: file }), /does not match the expected format/u);
});

test("a state.json with two default profiles fails closed on load", async (t) => {
  const { file } = setup(t);
  const state = seedState(1);
  state.profiles[1]!.isDefault = true;
  mkdirSync(path.dirname(file));
  writeFileSync(file, JSON.stringify(state));
  await assert.rejects(openProfileStore({ filePath: file }), /exactly one default/u);
});

test("a host-default transfer moves ownership, unprepares the displaced profile, and moves plain-profile pins along", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) => {
    draft.agentPins["a1"] = pin("a1", "personal");
    draft.agentPins["a2"] = pin("a2", "work");
  });
  const result = await store.mutate((draft) => profileDraftOps.updateProfile(draft, "work", { usesHostDefaults: true }, 200));
  assert.equal(result.displacedProfileId, "personal");
  const state = store.snapshot();
  assert.equal(state.profiles.find((p) => p.id === "personal")!.usesHostDefaults, false);
  assert.equal(state.profiles.find((p) => p.id === "work")!.usesHostDefaults, true);
  assert.equal(state.agentPins["a1"]!.profileId, "work", "plain host-default pins follow the ownership");
  assert.equal(state.agentPins["a2"]!.profileId, "work");
});

test("a displaced profile with folder overrides keeps its agents on that profile", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) => {
    profileDraftOps.updateProfile(draft, "personal", { claudeDirOverride: "/custom/claude" }, 150);
    draft.agentPins["a1"] = pin("a1", "personal");
  });
  await store.mutate((draft) => profileDraftOps.updateProfile(draft, "work", { usesHostDefaults: true }, 200));
  assert.equal(store.snapshot().agentPins["a1"]!.profileId, "personal");
});

test("choosing None for existing CLI logins leaves the old owner's chats on that profile", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) => {
    draft.agentPins["a1"] = pin("a1", "personal");
  });
  await store.mutate((draft) => profileDraftOps.updateProfile(draft, "personal", { usesHostDefaults: false }, 200));
  const state = store.snapshot();
  assert.equal(state.profiles.some((p) => p.usesHostDefaults), false);
  assert.equal(state.agentPins["a1"]!.profileId, "personal");
});

test("turning off the default profile is refused until another profile becomes the default", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await assert.rejects(
    store.mutate((draft) => profileDraftOps.updateProfile(draft, "personal", { isDefault: false }, 200)),
    (error: Error & { code?: string }) => error.code === "conflict" && /Make another profile the default/u.test(error.message),
  );
  await store.mutate((draft) => profileDraftOps.updateProfile(draft, "work", { isDefault: true }, 200));
  const state = store.snapshot();
  assert.deepEqual(state.profiles.filter((p) => p.isDefault).map((p) => p.id), ["work"]);
});

test("deleting a profile is refused when it is the default, the host-default owner, or pinned by an agent", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) => profileDraftOps.createProfile(draft, { id: "client", name: "Client", color: "green", usesHostDefaults: false, isDefault: false, claudeDirOverride: null, codexDirOverride: null, agyDirOverride: null }, 100));
  await store.mutate((draft) => {
    draft.agentPins["a1"] = pin("a1", "client");
  });
  await assert.rejects(store.mutate((draft) => profileDraftOps.deleteProfile(draft, "personal", new Set())), /default profile/u);
  await assert.rejects(store.mutate((draft) => profileDraftOps.deleteProfile(draft, "client", new Set())), /used by 1 chat/u);
  await store.mutate((draft) => profileDraftOps.updateProfile(draft, "client", { usesHostDefaults: true }, 200));
  await assert.rejects(store.mutate((draft) => profileDraftOps.deleteProfile(draft, "client", new Set())), /existing CLI logins/u);
  assert.equal(store.snapshot().profiles.length, 3, "a refused delete changes nothing");
});

test("deleting a plain profile removes its routing rules and project assignments as well", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) => {
    profileDraftOps.createProfile(draft, { id: "client", name: "Client", color: "green", usesHostDefaults: false, isDefault: false, claudeDirOverride: null, codexDirOverride: null, agyDirOverride: null }, 100);
    profileDraftOps.createRule(draft, rule("r1", "client"));
    profileDraftOps.setProjectAssignment(draft, "proj-1", "client");
    profileDraftOps.setProjectAssignment(draft, "proj-2", "work");
  });
  await store.mutate((draft) => profileDraftOps.deleteProfile(draft, "client", new Set()));
  const state = store.snapshot();
  assert.deepEqual(state.routingRules, []);
  assert.deepEqual(state.projectAssignments, { "proj-2": "work" });
});

test("folder rules must start with / or ~ and must name an existing profile", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await assert.rejects(store.mutate((draft) => profileDraftOps.createRule(draft, { ...rule("r", "work"), pattern: "repos" })), /must start with/u);
  await assert.rejects(store.mutate((draft) => profileDraftOps.createRule(draft, rule("r", "ghost"))), /No account profile/u);
  await store.mutate((draft) => profileDraftOps.createRule(draft, rule("ok", "work")));
  assert.equal(store.snapshot().routingRules.length, 1);
});

test("a failing change leaves the in-memory state and the file untouched, and later changes still run", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  const before = readFileSync(file, "utf8");
  await assert.rejects(
    store.mutate((draft: StoredState) => {
      draft.settings.showDefaultPill = true;
      throw storeError("invalid", "boom");
    }),
    /boom/u,
  );
  assert.equal(store.snapshot().settings.showDefaultPill, false);
  assert.equal(readFileSync(file, "utf8"), before);
  await store.mutate((draft) => profileDraftOps.setSettings(draft, { showDefaultPill: true }));
  assert.equal(store.snapshot().settings.showDefaultPill, true);
});

test("concurrent mutations run one after another, so none is lost", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      store.mutate((draft) => {
        draft.agentPins[`agent-${index}`] = pin(`agent-${index}`, "work");
      }),
    ),
  );
  assert.equal(Object.keys(store.snapshot().agentPins).length, 10);
  assert.equal(Object.keys(JSON.parse(readFileSync(file, "utf8")).agentPins).length, 10);
});

test("subscribers hear about each committed change and not about a refused one", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  let heard = 0;
  const unsubscribe = store.subscribe(() => {
    heard += 1;
  });
  await store.mutate((draft) => profileDraftOps.setSettings(draft, { showDefaultPill: true }));
  await assert.rejects(store.mutate(() => { throw new Error("no"); }));
  unsubscribe();
  await store.mutate((draft) => profileDraftOps.setSettings(draft, { showDefaultPill: false }));
  assert.equal(heard, 1);
});

test("a preparation result is recorded only while the profile config it was made for is still current", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  const work = store.snapshot().profiles.find((p) => p.id === "work")!;
  const expected = JSON.stringify([work.id, work.usesHostDefaults, work.claudeDirOverride, work.codexDirOverride, work.agyDirOverride]);
  const paths = { claudeDir: "/a", codexDir: "/b", agyHomeDir: "/c", agyGeminiDir: "/d", agyDataDir: "/e" };
  await store.recordPreparationError("work", "disk full", expected);
  assert.equal(store.snapshot().profiles.find((p) => p.id === "work")!.preparedError, "disk full");
  await store.recordPreparation("work", { overrides: { claudeDirOverride: null, codexDirOverride: null, agyDirOverride: null }, resolvedPaths: paths }, expected);
  const prepared = store.snapshot().profiles.find((p) => p.id === "work")!;
  assert.equal(prepared.preparedError, null);
  assert.deepEqual(prepared.resolvedPaths, paths);
  await store.recordPreparationError("work", "stale", "some-other-signature");
  assert.equal(store.snapshot().profiles.find((p) => p.id === "work")!.preparedError, null, "a stale result is dropped");
});

test("a rule can change its kind, pattern, profile and priority, and an edit that breaks it is refused", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) => profileDraftOps.createRule(draft, rule("r1", "work")));

  const edited = await store.mutate((draft) =>
    profileDraftOps.updateRule(draft, "r1", { kind: "git_remote", pattern: "github.com/acme/*", profileId: "personal", priority: 5 }),
  );
  assert.deepEqual(
    { kind: edited.kind, pattern: edited.pattern, profileId: edited.profileId, priority: edited.priority },
    { kind: "git_remote", pattern: "github.com/acme/*", profileId: "personal", priority: 5 },
  );
  await assert.rejects(
    store.mutate((draft) => profileDraftOps.updateRule(draft, "r1", { kind: "path_prefix", pattern: "acme" })),
    /must start with/u,
  );
  await assert.rejects(store.mutate((draft) => profileDraftOps.updateRule(draft, "r1", { profileId: "ghost" })), /No account profile/u);
  await assert.rejects(store.mutate((draft) => profileDraftOps.updateRule(draft, "missing", { priority: 1 })), /No routing rule/u);
  assert.equal(store.snapshot().routingRules[0]?.profileId, "personal");
});

test("a blank folder override is stored as null, so it means the plugin-managed folder", async (t) => {
  const { file } = setup(t);
  const store = await openProfileStore({ filePath: file, now: () => 100 });
  await store.mutate((draft) =>
    profileDraftOps.createProfile(
      draft,
      { id: "blank", name: "Blank", color: "blue", usesHostDefaults: false, isDefault: false, claudeDirOverride: "  ", codexDirOverride: null, agyDirOverride: "" },
      100,
    ),
  );
  assert.deepEqual(
    store.snapshot().profiles.find((profile) => profile.id === "blank")?.claudeDirOverride,
    null,
  );
  await store.mutate((draft) => profileDraftOps.updateProfile(draft, "blank", { agyDirOverride: " /tmp/agy " }, 101));
  const updated = store.snapshot().profiles.find((profile) => profile.id === "blank");
  assert.equal(updated?.agyDirOverride, "/tmp/agy");
  await store.mutate((draft) => profileDraftOps.updateProfile(draft, "blank", { agyDirOverride: "   " }, 102));
  assert.equal(store.snapshot().profiles.find((profile) => profile.id === "blank")?.agyDirOverride, null);
});

