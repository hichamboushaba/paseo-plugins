import assert from "node:assert/strict";
import { test } from "node:test";
import type { KeepAwakeStatus } from "../shared/status.js";
import { composerPillPresentation } from "./composer-pill-state.js";

const idle: KeepAwakeStatus = {
  platform: "darwin",
  supported: true,
  holding: false,
  heldBy: [],
  holdReason: null,
  command: null,
  commandError: null,
};

const holding: KeepAwakeStatus = {
  ...idle,
  holding: true,
  heldBy: ["agent-1"],
  holdReason: "1 agent working",
};

test("the pill shows Keep awake with the current mode icon when idle", () => {
  assert.deepEqual(composerPillPresentation("auto", idle), {
    icon: "Coffee",
    label: "Keep awake",
    title: "Keep awake",
  });
  assert.equal(composerPillPresentation("always", idle).icon, "Zap");
  assert.equal(composerPillPresentation("off", idle).icon, "Moon");
});

test("the pill shows Keep awake before the first status arrives", () => {
  assert.deepEqual(composerPillPresentation("auto", null), {
    icon: "Coffee",
    label: "Keep awake",
    title: "Keep awake",
  });
});

test("the pill shows Holding while the host is held", () => {
  assert.deepEqual(composerPillPresentation("auto", holding), {
    icon: "Coffee",
    label: "Holding",
    title: "Keep awake · Holding",
  });
});

test("a command error outranks holding in the pill label", () => {
  assert.deepEqual(
    composerPillPresentation("always", { ...holding, commandError: "exited on its own" }),
    {
      icon: "Zap",
      label: "Error",
      title: "Keep awake · Error",
    },
  );
});

test("an unsupported host shows Unsupported", () => {
  assert.deepEqual(composerPillPresentation("auto", { ...idle, supported: false }), {
    icon: "Coffee",
    label: "Unsupported",
    title: "Keep awake · Unsupported",
  });
});
