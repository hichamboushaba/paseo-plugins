import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { ISSUE_DESK_ICON } from "./icon.js";

describe("ISSUE_DESK_ICON", () => {
  it("passes Paseo SVG icon validation", () => {
    assert.equal(findSvgIconProblem(ISSUE_DESK_ICON.svg), null);
  });
});
