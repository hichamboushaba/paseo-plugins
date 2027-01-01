import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { issueDeskSettings, readProviderUi, writeProviderUi } from "./settings.js";

describe("provider UI settings", () => {
  it("normalizes legacy Linear cycle:<id> values to period:<id>", () => {
    const settings = issueDeskSettings.schema.parse({
      ui: { cycle: "cycle:cyc-42", viewMode: "board", teamId: "team-1" },
    });

    const linear = readProviderUi(settings.ui, "linear");
    assert.equal(linear.period, "period:cyc-42");
    assert.equal(linear.viewMode, "board");
    assert.equal(linear.containerId, "team-1");
  });

  it("keeps Linear board mode intact when updating GitHub filters", () => {
    const initial = issueDeskSettings.schema.parse({
      ui: { viewMode: "board", teamId: "team-eng", labelName: "Backend" },
    }).ui;

    const updated = writeProviderUi(initial, "github", {
      containerId: "acme/web",
      period: "period:v2.0",
      labelName: "bug",
      showClosed: true,
    });

    assert.equal(readProviderUi(updated, "linear").viewMode, "board");
    assert.equal(readProviderUi(updated, "linear").containerId, "team-eng");
    assert.equal(readProviderUi(updated, "linear").labelName, "Backend");

    const gh = readProviderUi(updated, "github");
    assert.equal(gh.viewMode, "list");
    assert.equal(gh.containerId, "acme/web");
    assert.equal(gh.period, "period:v2.0");
    assert.equal(gh.labelName, "bug");
    assert.equal(gh.showClosed, true);
  });
});
