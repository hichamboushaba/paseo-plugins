import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findSvgIconProblem } from "@getpaseo/plugin";
import { LINEAR_ICON } from "./icon.js";

describe("LINEAR_ICON", () => {
  it("passes Paseo SVG icon validation", () => {
    assert.equal(findSvgIconProblem(LINEAR_ICON.svg), null);
  });
});
