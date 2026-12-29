import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitBranchForMiddleTruncation, visibleBranchName } from "./branch.js";

describe("visibleBranchName", () => {
  it("hides null, blank, and detached HEAD branches and trims the rest", () => {
    assert.equal(visibleBranchName(null), null);
    assert.equal(visibleBranchName("   "), null);
    assert.equal(visibleBranchName("HEAD"), null);
    assert.equal(visibleBranchName("  trunk "), "trunk");
  });
});

describe("splitBranchForMiddleTruncation", () => {
  it("returns null for branches at or below tailLength + 6", () => {
    assert.equal(splitBranchForMiddleTruncation("short"), null);
    assert.equal(splitBranchForMiddleTruncation("123456789012345678"), null);
    assert.equal(splitBranchForMiddleTruncation("1234567890", 4), null);
  });

  it("splits longer branches into head and fixed-length tail", () => {
    assert.deepEqual(splitBranchForMiddleTruncation("feature/accounts/very-long-part-2"), {
      head: "feature/accounts/very",
      tail: "-long-part-2",
    });
    assert.deepEqual(splitBranchForMiddleTruncation("abcdefghijk", 4), {
      head: "abcdefg",
      tail: "hijk",
    });
  });
});
