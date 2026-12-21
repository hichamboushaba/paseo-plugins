import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  simplifyForBranchMatch,
  splitBranchForMiddleTruncation,
  visibleBranchName,
} from "./branch.js";

describe("simplifyForBranchMatch", () => {
  it("lowercases, collapses non-alphanumeric Unicode runs, and trims", () => {
    assert.equal(simplifyForBranchMatch("  Fix/sidebar--overflow! "), "fix sidebar overflow");
    assert.equal(simplifyForBranchMatch("Café_au/lait"), "café au lait");
    assert.equal(simplifyForBranchMatch("---"), "");
  });
});

describe("visibleBranchName", () => {
  it("hides null, empty, whitespace, and detached HEAD branches", () => {
    assert.equal(visibleBranchName({ branch: null, kind: "worktree" }, "Task"), null);
    assert.equal(visibleBranchName({ branch: "", kind: "worktree" }, "Task"), null);
    assert.equal(visibleBranchName({ branch: "   ", kind: "local_checkout" }, "Task"), null);
    assert.equal(visibleBranchName({ branch: "HEAD", kind: "worktree" }, "Task"), null);
  });

  it("hides main, master, and trunk on non-worktree workspaces, case-insensitively", () => {
    for (const kind of ["local_checkout", "checkout", "directory"] as const) {
      assert.equal(visibleBranchName({ branch: "main", kind }, "Task"), null);
      assert.equal(visibleBranchName({ branch: "MAIN", kind }, "Task"), null);
      assert.equal(visibleBranchName({ branch: "master", kind }, "Task"), null);
      assert.equal(visibleBranchName({ branch: "trunk", kind }, "Task"), null);
    }
  });

  it("shows main, master, and trunk inside a worktree", () => {
    assert.equal(visibleBranchName({ branch: "main", kind: "worktree" }, "Task"), "main");
    assert.equal(visibleBranchName({ branch: "MASTER", kind: "worktree" }, "Task"), "MASTER");
    assert.equal(visibleBranchName({ branch: "trunk", kind: "worktree" }, "Task"), "trunk");
  });

  it("hides a branch whose simplified form matches the visible title exactly", () => {
    assert.equal(
      visibleBranchName({ branch: "fix/sidebar-overflow", kind: "worktree" }, "Fix sidebar overflow"),
      null,
    );
    assert.equal(
      visibleBranchName({ branch: "  feat/new_icons ", kind: "local_checkout" }, "Feat new icons"),
      null,
    );
    // Partial match must NOT hide.
    assert.equal(
      visibleBranchName({ branch: "feat/woomob-4925", kind: "worktree" }, "WOOMOB-4925"),
      "feat/woomob-4925",
    );
  });

  it("shows distinct feature branches and trims surrounding whitespace", () => {
    assert.equal(
      visibleBranchName({ branch: "  feat/capsule-ui  ", kind: "local_checkout" }, "Threadline"),
      "feat/capsule-ui",
    );
    assert.equal(
      visibleBranchName({ branch: "fix/login", kind: "worktree" }, "Investigate crash"),
      "fix/login",
    );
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
