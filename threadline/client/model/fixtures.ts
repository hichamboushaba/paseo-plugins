import { DEFAULT_LAYOUT, type Layout } from "../../shared/layout.js";
import type { BuildRowsInput, Host, Project, Thread, Workspace } from "./types.js";

export function makeHost(id: string, overrides: Partial<Host> = {}): Host {
  return {
    id,
    label: id,
    online: true,
    ...overrides,
  };
}

export function makeProject(
  id: string,
  hostId = "h1",
  overrides: Partial<Project> = {},
): Project {
  const key = overrides.key ?? `${hostId}:${id}`;
  return {
    key,
    id,
    hostId,
    ref: { kind: "project", key, hostId, id },
    name: id,
    kind: "git",
    iconRevision: null,
    ...overrides,
  };
}

export function makeWorkspace(
  id: string,
  projectKey: string,
  hostId = "h1",
  overrides: Partial<Workspace> = {},
): Workspace {
  const key = overrides.key ?? `${hostId}:${id}`;
  return {
    key,
    id,
    hostId,
    ref: { kind: "workspace", key, hostId, id },
    projectKey,
    name: id,
    title: null,
    branch: null,
    directory: `/tmp/${id}`,
    kind: "local_checkout",
    background: false,
    ...overrides,
  };
}

export function makeThread(
  id: string,
  workspaceKey: string,
  hostId = "h1",
  overrides: Partial<Thread> = {},
): Thread {
  const key = overrides.key ?? `${hostId}:${id}`;
  return {
    key,
    id,
    hostId,
    ref: { kind: "agent", key, hostId, id },
    workspaceKey,
    parentKey: null,
    title: id,
    provider: "claude",
    model: "claude-sonnet-4-5",
    currentModeId: null,
    thinkingOptionId: null,
    status: "idle",
    background: false,
    backgroundWorkCount: 0,
    requiresAttention: false,
    attentionReason: null,
    createdAt: 1000,
    lastActivityAt: 1000,
    labels: {},
    ...overrides,
  };
}

export function makeLayout(overrides: Partial<Layout> = {}): Layout {
  return {
    ...DEFAULT_LAYOUT,
    ...overrides,
  };
}

export function makeInput(overrides: Partial<BuildRowsInput> = {}): BuildRowsInput {
  return {
    threads: [],
    workspaces: [],
    projects: [],
    hosts: [makeHost("h1")],
    projectKeys: {},
    pullRequests: {},
    layout: makeLayout(),
    expanded: new Set(),
    active: null,
    activeWorkspace: null,
    held: null,
    ...overrides,
  };
}
