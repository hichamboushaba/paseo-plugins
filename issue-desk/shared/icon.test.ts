import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { ISSUE_DESK_ICON, PROVIDER_ICONS } from "./icon.js";

describe("SVG icons", () => {
  it("ISSUE_DESK_ICON passes Paseo SVG icon validation", () => {
    assert.equal(findSvgIconProblem(ISSUE_DESK_ICON.svg), null);
  });

  it("PROVIDER_ICONS pass Paseo SVG icon validation", () => {
    assert.equal(findSvgIconProblem(PROVIDER_ICONS.linear.svg), null);
    assert.equal(findSvgIconProblem(PROVIDER_ICONS.github.svg), null);
  });
});
