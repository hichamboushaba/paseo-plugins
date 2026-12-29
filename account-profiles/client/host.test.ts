import assert from "node:assert/strict";
import test from "node:test";
import type { PluginClientContext, PluginWorkspaceLayoutState } from "@getpaseo/plugin/client";
import type { PluginState } from "../shared/types.js";
import {
  createStateFanout,
  createValueStore,
  focusAgentComposer,
  hasActiveDraftTab,
  createFocusTracker,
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

test("getState returns null until the source sends a state, then the latest one", () => {
  const source: { emit?: (state: PluginState) => void } = {};
  const fanout = createStateFanout((onState) => {
    source.emit = onState;
    return () => undefined;
  });
  assert.equal(fanout.getState(), null);
  source.emit?.(STATE);
  assert.equal(fanout.getState(), STATE);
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

test("only a new chat counts as a draft, not the empty new-tab page Paseo reports for unopened workspaces", () => {
  assert.equal(hasActiveDraftTab(layoutWith("paseo/draft")), true);
  assert.equal(hasActiveDraftTab(layoutWith("paseo/new_tab")), false);
  assert.equal(hasActiveDraftTab(layoutWith("paseo/agent")), false);
});

test("a draft belongs to the only workspace showing one, or the one it was opened in", () => {
  assert.equal(pickActiveDraftWorkspaceId(["a"], null), "a");
  assert.equal(pickActiveDraftWorkspaceId(["a", "b"], "b"), "b");
  assert.equal(pickActiveDraftWorkspaceId(["a", "b"], "elsewhere"), null);
  assert.equal(pickActiveDraftWorkspaceId(["a", "b"], null), null);
});

test("the focus tracker follows tab switches, and ignores loading layouts and changes to the same tab", () => {
  const layouts = new Map<string, { focused: string | null; changed: () => void }>();
  let now = 0;
  const tracker = createFocusTracker((id) => {
    const layout = layouts.get(id)!;
    return {
      get: () => layoutWith("paseo/draft", layout.focused),
      subscribe: (listener) => {
        layout.changed = () => listener({ type: "changed" });
        return () => {
          layout.changed = () => undefined;
        };
      },
    };
  }, () => now);
  const focus = (id: string, tabId: string | null) => {
    layouts.get(id)!.focused = tabId;
    layouts.get(id)!.changed();
  };
  layouts.set("a", { focused: "a1", changed: () => undefined });
  layouts.set("b", { focused: null, changed: () => undefined });
  layouts.set("c", { focused: "c1", changed: () => undefined });
  tracker.track(["a", "b"]);
  tracker.track(["c", "a"]);

  focus("b", "b1");
  assert.equal(tracker.justSwitchedIn(), null, "a layout that loads is not a switch");
  focus("a", "a2");
  focus("b", "b1");
  assert.equal(tracker.justSwitchedIn(), "a", "a background change keeps the same tab");
  focus("c", "c2");
  assert.equal(tracker.justSwitchedIn(), "c");
  focus("b", "b2");
  assert.equal(tracker.justSwitchedIn(), "b");
  now += 2_001;
  assert.equal(tracker.justSwitchedIn(), null, "an old switch does not say what is on screen");
  now = 0;
  tracker.stop();
  focus("a", "a3");
  assert.equal(tracker.justSwitchedIn(), "b");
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
