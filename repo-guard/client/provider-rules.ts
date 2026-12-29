import { normalizeRepo, parseRepo } from "../shared/repo.js";
import type { ProviderRule, Rules } from "../shared/rules.js";

export interface SnapshotEntry {
  provider: string;
  label?: string;
  enabled: boolean;
  status: string;
}

export interface ProviderRow {
  id: string;
  name: string;
}

export type DraftMode = "all" | "only" | "except";

export interface SummarySegment {
  text: string;
  tone: "muted" | "name" | "blocked";
}

export function providerRows(entries: readonly SnapshotEntry[], rules: Rules["providers"]): ProviderRow[] {
  const listed = entries.filter((entry) => entry.enabled && entry.status !== "unavailable");
  const rows = listed.map((entry) => ({ id: entry.provider, name: entry.label ?? entry.provider }));
  const listedIds = new Set(listed.map((entry) => entry.provider));
  for (const id of Object.keys(rules)) {
    if (listedIds.has(id)) continue;
    rows.push({ id, name: entries.find((entry) => entry.provider === id)?.label ?? id });
  }
  return rows;
}

/** The rule's repositories, normalized and without duplicates, because the file can be edited by hand. */
export function ruleRepos(rule: ProviderRule | undefined): string[] {
  return [...new Set((rule?.repos ?? []).map(normalizeRepo))];
}

export function repoHost(repo: string): string {
  return repo.slice(0, repo.indexOf("/"));
}

export function repoPath(repo: string): string {
  return repo.slice(repo.indexOf("/") + 1);
}

/** The owner/repo part, or the full address when another known repository has the same part on a different host. */
export function repoLabel(repo: string, known: readonly string[]): string {
  const clash = known.some((other) => other !== repo && repoPath(other) === repoPath(repo));
  return clash ? repo : repoPath(repo);
}

export function ruleSummary(rule: ProviderRule | undefined, projectRepos: readonly string[]): SummarySegment[] {
  if (rule === undefined) return [{ text: "All repositories", tone: "muted" }];
  const repos = ruleRepos(rule);
  if (repos.length === 0) {
    return rule.mode === "only"
      ? [{ text: "Blocked in all repositories", tone: "blocked" }]
      : [{ text: "All repositories", tone: "muted" }];
  }
  const known = [...projectRepos, ...repos];
  const names = repos.map((repo) => repoLabel(repo, known));
  return [{ text: rule.mode === "only" ? "Only in " : "All except ", tone: "muted" }, ...nameList(names)];
}

function nameList(names: string[]): SummarySegment[] {
  const name = (text: string): SummarySegment => ({ text, tone: "name" });
  const and: SummarySegment = { text: " and ", tone: "muted" };
  if (names.length === 1) return [name(names[0]!)];
  if (names.length === 2) return [name(names[0]!), and, name(names[1]!)];
  return [
    name(names[0]!),
    { text: ", ", tone: "muted" },
    name(names[1]!),
    { text: ` and ${names.length - 2} more`, tone: "muted" },
  ];
}

/** Added repositories first, then those selected when the dialog opened, then the other project repositories. */
export function dialogRepos(
  added: readonly string[],
  selectedWhenOpened: readonly string[],
  projectRepos: readonly string[],
): string[] {
  return [...new Set([...added, ...selectedWhenOpened, ...projectRepos])];
}

/** Rows whose address contains the text, plus the address the text names when it is not listed yet. */
export function matchRepos(repos: readonly string[], text: string): { rows: string[]; addable: string | null } {
  const query = text.trim().toLowerCase();
  const address = parseRepo(text);
  const rows = query === "" ? [...repos] : repos.filter((repo) => repo.includes(query) || repo === address);
  return { rows, addable: address !== null && !repos.includes(address) ? address : null };
}

export function draftToRule(mode: DraftMode, selected: readonly string[]): ProviderRule | null {
  if (mode === "all" || (mode === "except" && selected.length === 0)) return null;
  return { mode, repos: [...selected] };
}

export function withProviderRule(rules: Rules, provider: string, rule: ProviderRule | null): Rules {
  const providers = { ...rules.providers };
  if (rule === null) delete providers[provider];
  else providers[provider] = rule;
  return { ...rules, providers };
}
