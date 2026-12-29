import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rules } from "../shared/rules.js";
import {
  dialogRepos,
  draftToRule,
  matchRepos,
  providerRows,
  repoLabel,
  ruleRepos,
  ruleSummary,
  withProviderRule,
} from "./provider-rules.js";

const text = (segments: { text: string }[]) => segments.map((segment) => segment.text).join("");

test("providers Paseo lists as enabled and not unavailable keep Paseo's order", () => {
  const entries = [
    { provider: "claude", label: "Claude", enabled: true, status: "ready" },
    { provider: "codex", label: "Codex", enabled: false, status: "ready" },
    { provider: "opencode", label: "OpenCode", enabled: true, status: "unavailable" },
    { provider: "local", label: "Local models", enabled: true, status: "loading" },
  ];
  assert.deepEqual(providerRows(entries, {}), [
    { id: "claude", name: "Claude" },
    { id: "local", name: "Local models" },
  ]);
});

test("a provider with a rule that Paseo does not list is added, by its label when known, else its ID", () => {
  const entries = [{ provider: "codex", label: "Codex", enabled: false, status: "ready" }];
  const rules: Rules["providers"] = {
    codex: { mode: "except", repos: [] },
    "custom-agent": { mode: "only", repos: [] },
  };
  assert.deepEqual(providerRows(entries, rules), [
    { id: "codex", name: "Codex" },
    { id: "custom-agent", name: "custom-agent" },
  ]);
});

test("a missing rule, or an except rule with no repositories, reads as all repositories", () => {
  assert.equal(text(ruleSummary(undefined, [])), "All repositories");
  assert.equal(text(ruleSummary({ mode: "except", repos: [] }, [])), "All repositories");
  assert.deepEqual(ruleSummary({ mode: "only", repos: [] }, []), [
    { text: "Blocked in all repositories", tone: "blocked" },
  ]);
});

test("a rule names one, two, or three or more repositories", () => {
  assert.deepEqual(ruleSummary({ mode: "only", repos: ["github.com/acme/api"] }, []), [
    { text: "Only in ", tone: "muted" },
    { text: "acme/api", tone: "name" },
  ]);
  assert.equal(
    text(ruleSummary({ mode: "only", repos: ["github.com/acme/api", "github.com/acme/web"] }, [])),
    "Only in acme/api and acme/web",
  );
  assert.equal(
    text(
      ruleSummary(
        { mode: "except", repos: ["github.com/acme/api", "github.com/acme/web", "gitlab.com/northwind/billing", "github.com/alex/dotfiles"] },
        [],
      ),
    ),
    "All except acme/api, acme/web and 2 more",
  );
});

test("repositories with the same owner and name on different hosts show their full address", () => {
  const rule = { mode: "only" as const, repos: ["github.com/acme/api", "gitlab.com/acme/api"] };
  assert.equal(text(ruleSummary(rule, [])), "Only in github.com/acme/api and gitlab.com/acme/api");
  assert.equal(repoLabel("github.com/acme/api", ["github.com/acme/api", "gitlab.com/acme/api"]), "github.com/acme/api");
  assert.equal(repoLabel("github.com/acme/api", ["github.com/acme/api", "github.com/acme/web"]), "acme/api");
});

test("rule entries are normalized and listed once, since the file can be edited by hand", () => {
  assert.deepEqual(ruleRepos({ mode: "only", repos: ["GitHub.com/Acme/API.git", "github.com/acme/api"] }), [
    "github.com/acme/api",
  ]);
});

test("the dialog lists added repositories, then the ones selected at opening, then the project's", () => {
  assert.deepEqual(
    dialogRepos(
      ["github.com/acme/new"],
      ["github.com/acme/api", "gitlab.com/northwind/billing"],
      ["github.com/acme/web", "github.com/acme/api"],
    ),
    ["github.com/acme/new", "github.com/acme/api", "gitlab.com/northwind/billing", "github.com/acme/web"],
  );
});

test("search matches addresses containing the text, and offers to add a full address that is not listed", () => {
  const repos = ["github.com/acme/api", "github.com/acme/billing-old"];
  assert.deepEqual(matchRepos(repos, "ACME"), { rows: repos, addable: null });
  assert.deepEqual(matchRepos(repos, "github.com/acme/billing"), {
    rows: ["github.com/acme/billing-old"],
    addable: "github.com/acme/billing",
  });
  assert.deepEqual(matchRepos(repos, "https://github.com/acme/api.git"), {
    rows: ["github.com/acme/api"],
    addable: null,
  });
  assert.deepEqual(matchRepos(repos, "nothing here"), { rows: [], addable: null });
});

test("a draft becomes no rule when it allows everything, or excludes nothing", () => {
  assert.equal(draftToRule("all", ["github.com/acme/api"]), null);
  assert.equal(draftToRule("except", []), null);
  assert.deepEqual(draftToRule("only", []), { mode: "only", repos: [] });
  assert.deepEqual(draftToRule("except", ["github.com/acme/api"]), {
    mode: "except",
    repos: ["github.com/acme/api"],
  });
});

test("saving one provider changes only its entry in the document", () => {
  const rules: Rules = {
    appliesTo: "every-new-agent",
    providers: {
      codex: { mode: "except", repos: ["gitlab.com/northwind/billing"] },
      claude: { mode: "only", repos: ["github.com/acme/api"] },
    },
  };
  assert.deepEqual(withProviderRule(rules, "codex", { mode: "only", repos: [] }), {
    appliesTo: "every-new-agent",
    providers: {
      codex: { mode: "only", repos: [] },
      claude: { mode: "only", repos: ["github.com/acme/api"] },
    },
  });
  assert.deepEqual(withProviderRule(rules, "codex", null).providers, {
    claude: { mode: "only", repos: ["github.com/acme/api"] },
  });
  assert.deepEqual(rules.providers.codex, { mode: "except", repos: ["gitlab.com/northwind/billing"] });
});
