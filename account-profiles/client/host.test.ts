import assert from "node:assert/strict";
import test from "node:test";
import type { PluginClientContext, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import type { PluginState } from "../shared/types.js";
import {
  createStateFanout,
  createValueStore,
  focusAgentComposer,
  hasActiveDraftTab,
  pickActiveDraftWorkspaceId,
} from "./host.js";

const STATE = { profiles: [] } as unknown as PluginState;

function layoutWith(panelId: string, focusedTabId: string | null = "tab-1"): PluginWorkspaceLayoutState {
  return {
    panes: [{ id: "main", kind: "main", tabIds: ["tab-1"], activeTabId: "tab-1" }],
    tabs: [
      {
        id: "tab-1",
        paneId: "main",
        panelId,
        params: {},
        locations: ["workspace"],
        title: "Tab",
        modified: false,
      },
    ],
    focusedPaneId: "main",
    focusedTabId,
    explorer: { visible: false },
  };
}

test("one source subscription feeds every listener, and stopping it ends the source once", () => {
  const source: { emit?: (state: PluginState) => void } = {};
  let stopped = 0;
  const fanout = createStateFanout((onState) => {
    source.emit = onState;
    return () => {
      stopped += 1;
    };
  });
  const seenA: PluginState[] = [];
  const seenB: PluginState[] = [];
  const unsubscribeA = fanout.subscribe((state) => seenA.push(state));
  fanout.subscribe((state) => seenB.push(state));

  source.emit?.(STATE);
  unsubscribeA();
  source.emit?.(STATE);
  fanout.stop();

  assert.equal(seenA.length, 1);
  assert.equal(seenB.length, 2);
  assert.equal(stopped, 1);
});

test("createValueStore notifies listeners only when the value changes", () => {
  const store = createValueStore<string | null>(null);
  let notifications = 0;
  const unsubscribe = store.subscribe(() => {
    notifications += 1;
  });
  store.set(null);
  assert.equal(notifications, 0);
  store.set("proj-work");
  assert.equal(store.get(), "proj-work");
  assert.equal(notifications, 1);
  store.set("proj-work");
  assert.equal(notifications, 1);
  unsubscribe();
  store.set(null);
  assert.equal(notifications, 1);
});

test("hasActiveDraftTab recognizes paseo/draft and paseo/new_tab but ignores active agents", () => {
  assert.equal(hasActiveDraftTab(layoutWith("paseo/draft")), true);
  assert.equal(hasActiveDraftTab(layoutWith("paseo/new_tab")), true);
  assert.equal(hasActiveDraftTab(layoutWith("paseo/agent")), false);
});

test("pickActiveDraftWorkspaceId returns the single draft workspace, or the most recently active one, or null when ambiguous", () => {
  const layouts = new Map<string, PluginWorkspaceLayoutState>([
    ["ws-agent", layoutWith("paseo/agent")],
    ["ws-draft-1", layoutWith("paseo/draft")],
    ["ws-draft-2", layoutWith("paseo/new_tab")],
  ]);
  const read = (id: string) => layouts.get(id) ?? null;

  assert.equal(pickActiveDraftWorkspaceId(["ws-agent", "ws-draft-1"], read, new Map()), "ws-draft-1");
  assert.equal(pickActiveDraftWorkspaceId(["ws-agent"], read, new Map()), null);
  assert.equal(pickActiveDraftWorkspaceId(["ws-draft-1", "ws-draft-2"], read, new Map()), null);
  assert.equal(
    pickActiveDraftWorkspaceId(
      ["ws-draft-1", "ws-draft-2"],
      read,
      new Map([
        ["ws-draft-1", 100],
        ["ws-draft-2", 250],
      ]),
    ),
    "ws-draft-2",
  );
  assert.equal(
    pickActiveDraftWorkspaceId(
      ["ws-draft-1", "ws-draft-2"],
      read,
      new Map([
        ["ws-draft-1", 250],
        ["ws-draft-2", 250],
      ]),
    ),
    null,
  );
});

interface FakeComposer {
  focus(): Promise<void>;
}

function composersReturning(...rounds: FakeComposer[][]) {
  const calls: unknown[] = [];
  const composers = (selector: unknown) => {
    calls.push(selector);
    return rounds.shift() ?? [];
  };
  return { composers: composers as unknown as PluginClientContext["composers"], calls };
}

test("focus waits for the new chat's composer to mount, then takes focus", async () => {
  let focused = 0;
  const { composers, calls } = composersReturning([], [{ focus: async () => void (focused += 1) }]);
  assert.equal(await focusAgentComposer(composers, "agent-new", { delayMs: 0 }), true);
  assert.equal(focused, 1);
  assert.deepEqual(calls, [{ agentId: "agent-new" }, { agentId: "agent-new" }]);
});

test("focus moves on to the next composer when one cannot take focus", async () => {
  let focused = 0;
  const { composers } = composersReturning([
    { focus: async () => Promise.reject(new Error("not ready")) },
    { focus: async () => void (focused += 1) },
  ]);
  assert.equal(await focusAgentComposer(composers, "agent-new", { delayMs: 0 }), true);
  assert.equal(focused, 1);
});

test("focus reports false when no composer ever takes focus", async () => {
  const never: FakeComposer = { focus: async () => Promise.reject(new Error("offscreen")) };
  const { composers, calls } = composersReturning([never], [never]);
  assert.equal(await focusAgentComposer(composers, "agent-new", { attempts: 2, delayMs: 0 }), false);
  assert.equal(calls.length, 2);
});
