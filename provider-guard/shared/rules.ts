import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { normalizeRepo } from "./repo.js";

const providerRuleSchema = z.strictObject({
  /** `only` allows the provider in `repos` and nowhere else; `except` allows it everywhere but there. */
  mode: z.enum(["only", "except"]),
  /** Normalized and without duplicates, for example "github.com/acme/api", because the file can be edited by hand. */
  repos: z.array(z.string()).transform((repos) => [...new Set(repos.map(normalizeRepo))]),
});

// Strict, so a misspelled key is reported instead of silently removing every limit.
export const rulesSettings = defineSettings({
  id: "rules",
  scope: "host",
  version: 1,
  schema: z.strictObject({
    appliesTo: z.enum(["agent-started", "every-new-agent"]).default("agent-started"),
    /** By provider ID. A provider without a rule is allowed in all repositories. */
    providers: z.record(z.string(), providerRuleSchema).default({}),
  }),
});

export type ProviderRule = z.infer<typeof providerRuleSchema>;
export type Rules = z.infer<typeof rulesSettings.schema>;

/** `repo` is null for a folder whose repository is unknown, which counts as not listed. */
export function isAllowed(rule: ProviderRule | undefined, repo: string | null): boolean {
  if (rule === undefined) return true;
  const listed = repo !== null && rule.repos.includes(repo);
  return rule.mode === "only" ? listed : !listed;
}
