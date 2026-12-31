import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  PluginAgentSnapshot,
  PluginProjectSnapshot,
  PluginWorkspaceSnapshot,
} from "@getpaseo/plugin";
import {
  entityKey,
  extractAgentRuntime,
  extractDiffStat,
  extractGitStatus,
  extractPullRequest,
  projectFields,
  threadFields,
  workspaceFields,
} from "./paseo.js";

function makeAgentSnapshot(overrides: Partial<PluginAgentSnapshot> = {}): PluginAgentSnapshot {
  const hostId = overrides.hostId ?? "h1";
  const id = overrides.id ?? "a1";
  const workspaceId = overrides.workspaceId ?? "w1";
  return {
    ref: { kind: "agent", key: entityKey(hostId, id), hostId, id },
    hostId,
    workspace: { kind: "workspace", key: entityKey(hostId, workspaceId), hostId, id: workspaceId },
    parentAgent: null,
    id,
    workspaceId,
    provider: "claude",
    status: "running",
    backgroundWork: { count: 0 },
    background: false,
    createdAt: "2026-12-19T10:00:00.000Z",
    updatedAt: "2026-12-19T10:00:00.000Z",
    lastActivityAt: "2026-12-19T10:01:00.000Z",
    title: "Working",
    cwd: "/tmp/repo",
    model: "claude-sonnet-4-5",
    currentModeId: null,
    thinkingOptionId: null,
    requiresAttention: false,
    attentionReason: null,
    parentAgentId: null,
    labels: {},
    metadata: {},
    lastUsage: null,
    sessionMetrics: [],
    pendingPermissions: [],
    ...overrides,
  };
}

describe("threadFields", () => {
  it("omits lastActivityAt while running so streaming updates stay identical", () => {
    const first = makeAgentSnapshot({
      status: "running",
      lastActivityAt: "2026-12-19T10:01:00.000Z",
    });
    const streamed = makeAgentSnapshot({
      status: "running",
      lastActivityAt: "2026-12-19T10:05:30.000Z",
    });

    const firstFields = threadFields(first);
    const streamedFields = threadFields(streamed);
    assert.equal("lastActivityAt" in firstFields, false);
    assert.equal("updatedAt" in firstFields, false);
    assert.equal(JSON.stringify(firstFields), JSON.stringify(streamedFields));
  });

  it("omits lastActivityAt while waiting for permission", () => {
    const first = makeAgentSnapshot({
      status: "idle",
      attentionReason: "permission",
      lastActivityAt: "2026-12-19T10:01:00.000Z",
    });
    const streamed = makeAgentSnapshot({
      status: "idle",
      attentionReason: "permission",
      lastActivityAt: "2026-12-19T10:09:00.000Z",
    });
    assert.equal(JSON.stringify(threadFields(first)), JSON.stringify(threadFields(streamed)));
  });

  it("omits lastActivityAt while initializing so starting updates stay identical", () => {
    const first = makeAgentSnapshot({
      status: "initializing",
      lastActivityAt: "2026-12-19T10:01:00.000Z",
    });
    const streamed = makeAgentSnapshot({
      status: "initializing",
      lastActivityAt: "2026-12-19T10:05:30.000Z",
    });
    const firstFields = threadFields(first);
    assert.equal("lastActivityAt" in firstFields, false);
    assert.equal(JSON.stringify(firstFields), JSON.stringify(threadFields(streamed)));
  });

  it("includes lastActivityAt once idle and changes when status changes to idle", () => {
    const running = makeAgentSnapshot({
      status: "running",
      lastActivityAt: "2026-12-19T10:01:00.000Z",
    });
    const idle = makeAgentSnapshot({
      status: "idle",
      lastActivityAt: "2026-12-19T10:01:00.000Z",
    });

    const idleFields = threadFields(idle);
    assert.equal(idleFields.lastActivityAt, Date.parse("2026-12-19T10:01:00.000Z"));
    assert.equal(idleFields.updatedAt, "2026-12-19T10:00:00.000Z");
    assert.notEqual(JSON.stringify(threadFields(running)), JSON.stringify(idleFields));
  });

  it("uses parentAgent.key and falls back to cross-host parent labels", () => {
    const withRef = makeAgentSnapshot({
      parentAgent: { kind: "agent", key: entityKey("h2", "p1"), hostId: "h2", id: "p1" },
    });
    assert.equal(threadFields(withRef).parentKey, entityKey("h2", "p1"));

    const withLabels = makeAgentSnapshot({
      parentAgent: null,
      labels: { "paseo.parent-agent-id": "p2", "paseo.parent-server-id": "h3" },
    });
    assert.equal(threadFields(withLabels).parentKey, entityKey("h3", "p2"));
  });
});

describe("workspaceFields and projectFields", () => {
  it("omits diff counts, status, and lastPromptAt from workspaceFields", () => {
    const base: PluginWorkspaceSnapshot = {
      ref: { kind: "workspace", key: entityKey("h1", "w1"), hostId: "h1", id: "w1" },
      hostId: "h1",
      project: { kind: "project", key: entityKey("h1", "p1"), hostId: "h1", id: "p1" },
      pinnedAt: null,
      labels: [],
      background: false,
      branch: "main",
      createdAt: "2026-12-19T10:00:00.000Z",
      lastPromptAt: "2026-12-19T10:01:00.000Z",
      parentAgent: null,
      parentWorkspace: null,
      indicator: "running",
      indicatorLabel: "Working",
      id: "w1",
      projectId: "p1",
      projectDisplayName: "Repo",
      projectRootPath: "/tmp/repo",
      directory: "/tmp/repo",
      projectKind: "git",
      kind: "local_checkout",
      name: "main",
      title: null,
      status: "running",
      statusEnteredAt: null,
      archivingAt: null,
      diffStat: { additions: 1, deletions: 2 },
      metadata: {},
    };
    const changed: PluginWorkspaceSnapshot = {
      ...base,
      status: "done",
      indicator: "done",
      lastPromptAt: "2026-12-19T10:09:00.000Z",
      diffStat: { additions: 50, deletions: 10 },
    };
    assert.deepEqual(Object.keys(workspaceFields(base)).sort(), [
      "background",
      "branch",
      "directory",
      "hostId",
      "id",
      "key",
      "kind",
      "name",
      "projectKey",
      "title",
    ]);
    assert.equal(JSON.stringify(workspaceFields(base)), JSON.stringify(workspaceFields(changed)));
  });

  it("handles projectless workspaces when workspace.project is null", () => {
    const projectless = {
      ref: { kind: "workspace", key: entityKey("h1", "wks_standalone"), hostId: "h1", id: "wks_standalone" },
      hostId: "h1",
      project: null,
      pinnedAt: null,
      labels: [],
      background: false,
      branch: null,
      createdAt: "2026-12-20T14:54:19.309Z",
      lastPromptAt: null,
      parentAgent: null,
      parentWorkspace: null,
      indicator: "running",
      indicatorLabel: "Working",
      id: "wks_standalone",
      projectId: null,
      projectDisplayName: null,
      projectRootPath: null,
      directory: "/tmp/wks_standalone",
      projectKind: "directory",
      kind: "directory",
      name: "New workspace",
      title: "Standalone chat",
      status: "running",
      statusEnteredAt: null,
      archivingAt: null,
      diffStat: null,
      metadata: {},
    } as unknown as PluginWorkspaceSnapshot;

    assert.equal(workspaceFields(projectless).projectKey, "");
  });

  it("includes key, id, hostId, name, kind, and iconRevision in projectFields", () => {
    const project: PluginProjectSnapshot = {
      ref: { kind: "project", key: entityKey("h1", "p1"), hostId: "h1", id: "p1" },
      hostId: "h1",
      displayName: "Repo",
      rootPath: "/tmp/repo",
      kind: "git",
      iconRevision: "rev1",
    };
    assert.deepEqual(projectFields(project), {
      key: entityKey("h1", "p1"),
      id: "p1",
      hostId: "h1",
      name: "Repo",
      kind: "git",
      iconRevision: "rev1",
    });
  });
});

describe("extractPullRequest", () => {
  it("extracts merged, draft, open, and closed states", () => {
    assert.deepEqual(
      extractPullRequest({
        number: 42,
        url: "https://github.com/org/repo/pull/42",
        state: "closed",
        isMerged: true,
        checksStatus: "success",
      }),
      {
        number: 42,
        url: "https://github.com/org/repo/pull/42",
        state: "merged",
        checks: "passed",
        failedChecks: 0,
        reviewDecision: null,
        hasConflicts: false,
      },
    );

    assert.deepEqual(
      extractPullRequest({
        number: 7,
        url: "https://github.com/org/repo/pull/7",
        state: "open",
        isMerged: false,
        isDraft: true,
        checksStatus: "pending",
      }),
      {
        number: 7,
        url: "https://github.com/org/repo/pull/7",
        state: "draft",
        checks: "running",
        failedChecks: 0,
        reviewDecision: null,
        hasConflicts: false,
      },
    );

    assert.deepEqual(
      extractPullRequest({
        number: 8,
        url: "https://github.com/org/repo/pull/8",
        state: "open",
        isMerged: false,
        checksStatus: "failure",
        checks: [{ status: "failure" }, { status: "success" }, { status: "failure" }],
      }),
      {
        number: 8,
        url: "https://github.com/org/repo/pull/8",
        state: "open",
        checks: "failed",
        failedChecks: 2,
        reviewDecision: null,
        hasConflicts: false,
      },
    );

    assert.deepEqual(
      extractPullRequest({
        number: 9,
        url: "https://github.com/org/repo/pull/9",
        state: "closed",
        isMerged: false,
        checksStatus: "none",
      }),
      {
        number: 9,
        url: "https://github.com/org/repo/pull/9",
        state: "closed",
        checks: "none",
        failedChecks: 0,
        reviewDecision: null,
        hasConflicts: false,
      },
    );
  });

  it("normalizes uppercase OPEN and MERGED pull request states", () => {
    assert.equal(
      extractPullRequest({
        number: 13,
        url: "https://github.com/org/repo/pull/13",
        state: "OPEN",
        isMerged: false,
      })?.state,
      "open",
    );
    assert.equal(
      extractPullRequest({
        number: 14,
        url: "https://github.com/org/repo/pull/14",
        state: "OPEN",
        isMerged: false,
        isDraft: true,
      })?.state,
      "draft",
    );
    assert.equal(
      extractPullRequest({
        number: 15,
        url: "https://github.com/org/repo/pull/15",
        state: "MERGED",
        isMerged: false,
      })?.state,
      "merged",
    );
  });

  it("infers checks status from checks list when checksStatus is missing", () => {
    assert.deepEqual(
      extractPullRequest({
        number: 10,
        url: "https://github.com/org/repo/pull/10",
        state: "open",
        isMerged: false,
        checks: [{ status: "success" }, { status: "failure" }],
      }),
      {
        number: 10,
        url: "https://github.com/org/repo/pull/10",
        state: "open",
        checks: "failed",
        failedChecks: 1,
        reviewDecision: null,
        hasConflicts: false,
      },
    );
    assert.equal(
      extractPullRequest({
        number: 11,
        url: "https://github.com/org/repo/pull/11",
        state: "open",
        isMerged: false,
        checks: [{ status: "pending" }],
      })?.checks,
      "running",
    );
    assert.equal(
      extractPullRequest({
        number: 12,
        url: "https://github.com/org/repo/pull/12",
        state: "open",
        isMerged: false,
        checks: [{ status: "success" }],
      })?.checks,
      "passed",
    );
  });

  it("extracts diff stats and returns null when empty or invalid", () => {
    assert.equal(extractDiffStat(null), null);
    assert.equal(extractDiffStat(undefined), null);
    assert.equal(extractDiffStat({ additions: 0, deletions: 0 }), null);
    assert.equal(extractDiffStat({ additions: Number.NaN, deletions: 1 }), null);
    assert.deepEqual(extractDiffStat({ additions: 12, deletions: 3 }), {
      additions: 12,
      deletions: 3,
    });
  });

  it("parses PR number from GitHub, Forgejo, and GitLab URLs when missing", () => {
    assert.equal(
      extractPullRequest({
        url: "https://github.com/org/repo/pull/101",
        state: "open",
        isMerged: false,
      })?.number,
      101,
    );
    assert.equal(
      extractPullRequest({
        url: "https://codeberg.org/org/repo/pulls/202",
        state: "open",
        isMerged: false,
      })?.number,
      202,
    );
    assert.equal(
      extractPullRequest({
        url: "https://gitlab.com/org/repo/-/merge_requests/303",
        state: "open",
        isMerged: false,
      })?.number,
      303,
    );
    assert.equal(
      extractPullRequest({
        url: "https://github.com/org/repo",
        state: "open",
        isMerged: false,
      }),
      null,
    );
  });
  it("extracts reviewDecision and mergeable conflicts case-insensitively", () => {
    const base = {
      number: 50,
      url: "https://github.com/org/repo/pull/50",
      state: "open",
      isMerged: false,
    };
    assert.equal(extractPullRequest({ ...base, mergeable: "CONFLICTING" })?.hasConflicts, true);
    assert.equal(extractPullRequest({ ...base, mergeable: "conflicting" })?.hasConflicts, true);
    assert.equal(extractPullRequest({ ...base, mergeable: "MERGEABLE" })?.hasConflicts, false);
    assert.equal(extractPullRequest({ ...base, mergeable: "UNKNOWN" })?.hasConflicts, false);
    assert.equal(extractPullRequest({ ...base, mergeable: null })?.hasConflicts, false);

    assert.equal(extractPullRequest({ ...base, reviewDecision: "approved" })?.reviewDecision, "approved");
    assert.equal(extractPullRequest({ ...base, reviewDecision: "APPROVED" })?.reviewDecision, "approved");
    assert.equal(
      extractPullRequest({ ...base, reviewDecision: "changes_requested" })?.reviewDecision,
      "changes_requested",
    );
    assert.equal(
      extractPullRequest({ ...base, reviewDecision: "CHANGES_REQUESTED" })?.reviewDecision,
      "changes_requested",
    );
    assert.equal(extractPullRequest({ ...base, reviewDecision: "pending" })?.reviewDecision, "pending");
    assert.equal(extractPullRequest({ ...base, reviewDecision: "PENDING" })?.reviewDecision, "pending");
    assert.equal(extractPullRequest({ ...base, reviewDecision: "other" })?.reviewDecision, null);
    assert.equal(extractPullRequest({ ...base, reviewDecision: null })?.reviewDecision, null);
  });
});

describe("extractGitStatus", () => {
  it("extracts dirty and positive finite aheadOfOrigin values", () => {
    assert.equal(extractGitStatus(null), null);
    assert.equal(extractGitStatus(undefined), null);
    assert.equal(extractGitStatus({ isDirty: false, aheadOfOrigin: 0 }), null);
    assert.equal(extractGitStatus({ isDirty: null, aheadOfOrigin: null }), null);
    assert.equal(extractGitStatus({ isDirty: false, aheadOfOrigin: -2 }), null);
    assert.equal(extractGitStatus({ isDirty: false, aheadOfOrigin: Number.NaN }), null);

    assert.deepEqual(extractGitStatus({ isDirty: true, aheadOfOrigin: 0 }), {
      isDirty: true,
      aheadOfOrigin: 0,
    });
    assert.deepEqual(extractGitStatus({ isDirty: false, aheadOfOrigin: 3 }), {
      isDirty: false,
      aheadOfOrigin: 3,
    });
    assert.deepEqual(extractGitStatus({ isDirty: true, aheadOfOrigin: 2.9 }), {
      isDirty: true,
      aheadOfOrigin: 2,
    });
  });
});

describe("extractAgentRuntime", () => {
  it("extracts pending permissions and prefers waitingOn over runningCount and count", () => {
    assert.deepEqual(
      extractAgentRuntime({
        pendingPermissions: [{ id: "perm-1" }],
        waitingOn: 0,
        backgroundWork: { count: 3, runningCount: 2 },
      }),
      { hasPendingPermission: true, waitingOn: 0 },
    );

    assert.deepEqual(
      extractAgentRuntime({
        pendingPermissions: [],
        backgroundWork: { count: 4, runningCount: 1 },
      }),
      { hasPendingPermission: false, waitingOn: 1 },
    );

    assert.deepEqual(
      extractAgentRuntime({
        pendingPermissions: null,
        backgroundWork: { count: 2 },
      }),
      { hasPendingPermission: false, waitingOn: 2 },
    );

    assert.deepEqual(extractAgentRuntime({}), {
      hasPendingPermission: false,
      waitingOn: 0,
    });
  });
});
