import assert from "node:assert/strict";
import { test } from "node:test";
import { createPlacementController, type PlacementHost } from "./placement.js";

function fakeHost() {
  const counts = {
    addSidebarFooter: 0,
    removeSidebarFooter: 0,
    addSidebarHeader: 0,
    removeSidebarHeader: 0,
    startWorkspaceHeader: 0,
    stopWorkspaceHeader: 0,
  };
  const host: PlacementHost = {
    addSidebarFooter: () => {
      counts.addSidebarFooter++;
      return () => {
        counts.removeSidebarFooter++;
      };
    },
    addSidebarHeader: () => {
      counts.addSidebarHeader++;
      return () => {
        counts.removeSidebarHeader++;
      };
    },
    startWorkspaceHeader: () => {
      counts.startWorkspaceHeader++;
    },
    stopWorkspaceHeader: () => {
      counts.stopWorkspaceHeader++;
    },
  };
  return { host, counts };
}

const footerOnly = {
  showInSidebarFooter: true,
  showInSidebarHeader: false,
  showInWorkspaceHeader: false,
};
const allOff = {
  showInSidebarFooter: false,
  showInSidebarHeader: false,
  showInWorkspaceHeader: false,
};
const allOn = {
  showInSidebarFooter: true,
  showInSidebarHeader: true,
  showInWorkspaceHeader: true,
};

test("nothing is registered before the first placement snapshot arrives", () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  assert.equal(controller.sidebarFooterActive, false);
  assert.equal(controller.sidebarHeaderActive, false);
  assert.equal(controller.workspaceHeaderActive, false);
  assert.deepEqual(counts, {
    addSidebarFooter: 0,
    removeSidebarFooter: 0,
    addSidebarHeader: 0,
    removeSidebarHeader: 0,
    startWorkspaceHeader: 0,
    stopWorkspaceHeader: 0,
  });
});

test("the sidebar footer placement registers and unregisters independently", () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  controller.apply(footerOnly);
  assert.equal(controller.sidebarFooterActive, true);
  assert.equal(controller.sidebarHeaderActive, false);
  assert.equal(controller.workspaceHeaderActive, false);
  assert.equal(counts.addSidebarFooter, 1);

  controller.apply(allOff);
  assert.equal(controller.sidebarFooterActive, false);
  assert.equal(counts.removeSidebarFooter, 1);

  controller.apply(footerOnly);
  assert.equal(counts.addSidebarFooter, 2);
});

test("the sidebar header placement registers and unregisters independently", () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  controller.apply({ ...allOff, showInSidebarHeader: true });
  assert.equal(controller.sidebarHeaderActive, true);
  assert.equal(controller.sidebarFooterActive, false);
  assert.equal(counts.addSidebarHeader, 1);
  assert.equal(counts.addSidebarFooter, 0);

  controller.apply(allOff);
  assert.equal(controller.sidebarHeaderActive, false);
  assert.equal(counts.removeSidebarHeader, 1);
});

test("the workspace header placement starts and stops independently", () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  controller.apply({ ...allOff, showInWorkspaceHeader: true });
  assert.equal(controller.workspaceHeaderActive, true);
  assert.equal(counts.startWorkspaceHeader, 1);
  assert.equal(counts.addSidebarFooter, 0);
  assert.equal(counts.addSidebarHeader, 0);

  controller.apply(allOff);
  assert.equal(controller.workspaceHeaderActive, false);
  assert.equal(counts.stopWorkspaceHeader, 1);
});

test("repeated snapshots are idempotent and do not re-register", () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  controller.apply(allOn);
  controller.apply(allOn);
  controller.apply(allOn);

  assert.equal(counts.addSidebarFooter, 1);
  assert.equal(counts.addSidebarHeader, 1);
  assert.equal(counts.startWorkspaceHeader, 1);
  assert.equal(counts.removeSidebarFooter, 0);
  assert.equal(counts.removeSidebarHeader, 0);
  assert.equal(counts.stopWorkspaceHeader, 0);

  controller.apply(allOff);
  controller.apply(allOff);

  assert.equal(counts.removeSidebarFooter, 1);
  assert.equal(counts.removeSidebarHeader, 1);
  assert.equal(counts.stopWorkspaceHeader, 1);
});

test("toggling one placement does not churn the others", () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  controller.apply(footerOnly);
  controller.apply({ ...footerOnly, showInSidebarHeader: true });
  controller.apply({ ...footerOnly, showInSidebarHeader: true, showInWorkspaceHeader: true });
  controller.apply({ ...footerOnly, showInWorkspaceHeader: true });

  assert.equal(counts.addSidebarFooter, 1);
  assert.equal(counts.removeSidebarFooter, 0);
  assert.equal(counts.addSidebarHeader, 1);
  assert.equal(counts.removeSidebarHeader, 1);
  assert.equal(counts.startWorkspaceHeader, 1);
  assert.equal(counts.stopWorkspaceHeader, 0);
});

test("cleanup releases every active registration and ignores later snapshots", async () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  controller.apply(allOn);
  await controller.clear();

  assert.equal(controller.disposed, true);
  assert.equal(controller.sidebarFooterActive, false);
  assert.equal(controller.sidebarHeaderActive, false);
  assert.equal(controller.workspaceHeaderActive, false);
  assert.equal(counts.removeSidebarFooter, 1);
  assert.equal(counts.removeSidebarHeader, 1);
  assert.equal(counts.stopWorkspaceHeader, 1);

  controller.apply(allOn);
  assert.equal(counts.addSidebarFooter, 1);
  assert.equal(counts.addSidebarHeader, 1);
  assert.equal(counts.startWorkspaceHeader, 1);

  // A second clear is a no-op.
  await controller.clear();
  assert.equal(counts.removeSidebarFooter, 1);
  assert.equal(counts.removeSidebarHeader, 1);
  assert.equal(counts.stopWorkspaceHeader, 1);
});

test("cleanup with nothing active does not stop a workspace loop that never started", async () => {
  const { host, counts } = fakeHost();
  const controller = createPlacementController(host);

  await controller.clear();

  assert.equal(counts.removeSidebarFooter, 0);
  assert.equal(counts.removeSidebarHeader, 0);
  assert.equal(counts.stopWorkspaceHeader, 0);
});
