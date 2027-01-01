import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampSidebarWidth,
  resolveSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OVERLAY_DEFAULT_WIDTH,
  sidebarBounds,
} from "./sidebar.js";

test("sidebarBounds returns generous resize range when docked in unified and split views", () => {
  assert.deepEqual(sidebarBounds({ panelWidth: 900, view: "unified", docked: true }), {
    min: SIDEBAR_MIN_WIDTH,
    max: 540,
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
  });
  assert.deepEqual(sidebarBounds({ panelWidth: 1040, view: "split", docked: true }), {
    min: SIDEBAR_MIN_WIDTH,
    max: 560,
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
  });
  assert.deepEqual(sidebarBounds({ panelWidth: 1600, view: "unified", docked: true }), {
    min: SIDEBAR_MIN_WIDTH,
    max: SIDEBAR_MAX_WIDTH,
    defaultWidth: SIDEBAR_DEFAULT_WIDTH,
  });
});

test("sidebarBounds keeps a clickable backdrop strip when overlayed", () => {
  assert.deepEqual(sidebarBounds({ panelWidth: 520, view: "unified", docked: false }), {
    min: SIDEBAR_MIN_WIDTH,
    max: 472,
    defaultWidth: SIDEBAR_OVERLAY_DEFAULT_WIDTH,
  });
  assert.deepEqual(sidebarBounds({ panelWidth: 800, view: "unified", docked: false }), {
    min: SIDEBAR_MIN_WIDTH,
    max: SIDEBAR_MAX_WIDTH,
    defaultWidth: SIDEBAR_OVERLAY_DEFAULT_WIDTH,
  });
});

test("sidebarBounds handles unmeasured or very narrow panel widths without negative bounds", () => {
  assert.deepEqual(sidebarBounds({ panelWidth: 0, view: "unified", docked: false }), {
    min: 0,
    max: 0,
    defaultWidth: 0,
  });
  assert.deepEqual(sidebarBounds({ panelWidth: 150, view: "unified", docked: false }), {
    min: 102,
    max: 102,
    defaultWidth: 102,
  });
});

test("resolveSidebarWidth uses mode default when uncustomized and clamps preferred width", () => {
  assert.equal(
    resolveSidebarWidth({ panelWidth: 1200, view: "unified", docked: true, preferredWidth: null }),
    SIDEBAR_DEFAULT_WIDTH,
  );
  assert.equal(
    resolveSidebarWidth({ panelWidth: 640, view: "unified", docked: false, preferredWidth: null }),
    SIDEBAR_OVERLAY_DEFAULT_WIDTH,
  );
  assert.equal(
    resolveSidebarWidth({ panelWidth: 1200, view: "unified", docked: true, preferredWidth: 380.4 }),
    380,
  );
  assert.equal(
    resolveSidebarWidth({ panelWidth: 1200, view: "unified", docked: true, preferredWidth: 80 }),
    SIDEBAR_MIN_WIDTH,
  );
  assert.equal(
    resolveSidebarWidth({ panelWidth: 520, view: "unified", docked: false, preferredWidth: 600 }),
    472,
  );
});

test("clampSidebarWidth rounds and guards non-finite values", () => {
  assert.equal(clampSidebarWidth(249.6, { min: 180, max: 500 }), 250);
  assert.equal(clampSidebarWidth(Number.NaN, { min: 180, max: 500 }), 180);
});
