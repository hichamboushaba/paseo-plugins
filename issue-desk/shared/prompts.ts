import type { IssueDeskSettings, RepoConfig } from "./settings.js";
import type { IssueDetail, LaunchAction } from "./types.js";

export const DEFAULT_TEMPLATES: Record<LaunchAction, string> = {
  implement: [
    "Work on Linear issue {{identifier}}: {{title}}",
    "",
    "1. Read the relevant code and confirm expected behavior before editing.",
    "2. Make the smallest complete change that solves the issue and add tests for real regressions.",
    "3. Run the repository's verification checks and fix what fails.",
    "4. Summarize what changed, how you verified it, and anything still open.",
    "",
    "<ticket>",
    "{{issue}}",
    "</ticket>",
  ].join("\n"),
  review: [
    "Review the work for Linear issue {{identifier}}: {{title}}",
    "",
    "Compare the linked pull request (or this branch's diff against its base branch) with the issue requirements.",
    "Report:",
    "- Each requirement: met, partly met, or missing.",
    "- Bugs, regressions, and risky changes with file and line references.",
    "- Missing tests or opportunities to simplify without changing behavior.",
    "Do not edit files unless asked.",
    "",
    "<ticket>",
    "{{issue}}",
    "</ticket>",
  ].join("\n"),
};

export const PROMPT_PLACEHOLDERS = [
  { token: "{{identifier}}", description: "Issue key (e.g. ENG-123)" },
  { token: "{{title}}", description: "Issue title" },
  { token: "{{url}}", description: "Linear issue URL" },
  { token: "{{branch}}", description: "Suggested branch name" },
  { token: "{{description}}", description: "Issue Markdown description" },
  { token: "{{issue}}", description: "Full issue snapshot (metadata, description, relations, PRs, comments)" },
  { token: "{{project_instructions}}", description: "Per-repo instructions for the selected repository" },
  { token: "{{instructions}}", description: "Extra notes typed in the launch form" },
] as const;

export function buildIssueSnapshot(
  issue: IssueDetail,
  options: { includeComments: boolean },
): string {
  const lines: string[] = [
    `Linear issue ${issue.identifier}: ${issue.title}`,
    `URL: ${issue.url}`,
    `Team: ${issue.team.name} (${issue.team.key})`,
    `Status: ${issue.state.name}`,
    `Priority: ${issue.priorityLabel}`,
  ];
  if (issue.assignee) lines.push(`Assignee: ${issue.assignee.displayName}`);
  if (issue.project) lines.push(`Project: ${issue.project.name}`);
  if (issue.cycle) {
    const label = issue.cycle.name ? `${issue.cycle.name} (#${issue.cycle.number})` : `Cycle ${issue.cycle.number}`;
    lines.push(`Cycle: ${label}`);
  }
  if (issue.dueDate) lines.push(`Due: ${issue.dueDate}`);
  if (issue.labels.length > 0) {
    lines.push(`Labels: ${issue.labels.map((l) => l.name).join(", ")}`);
  }
  if (issue.parent) {
    lines.push(`Parent: ${issue.parent.identifier} [${issue.parent.stateName}] ${issue.parent.title}`);
  }

  lines.push("", "Description:", issue.description?.trim() || "No description.");

  if (issue.children.length > 0) {
    lines.push("", "Sub-issues:");
    for (const child of issue.children) {
      lines.push(`- ${child.identifier} [${child.stateName}] ${child.title}`);
    }
  }

  if (issue.relations.length > 0) {
    lines.push("", "Related issues:");
    for (const rel of issue.relations) {
      const verb = rel.direction === "incoming" ? `${rel.type} (incoming)` : rel.type;
      lines.push(`- ${verb}: ${rel.issue.identifier} [${rel.issue.stateName}] ${rel.issue.title}`);
    }
  }

  if (issue.linkedPrs.length > 0) {
    lines.push("", "Linked pull requests:");
    for (const pr of issue.linkedPrs) {
      const status = pr.status ? ` [${pr.status}]` : "";
      lines.push(`- ${pr.title}${status}: ${pr.url}`);
    }
  }

  if (options.includeComments && issue.comments.length > 0) {
    lines.push("", "Comments (oldest first):");
    for (const comment of issue.comments) {
      const date = comment.createdAt.slice(0, 10);
      lines.push(`- ${comment.authorName} (${date}): ${comment.body.trim()}`);
    }
  }

  return lines.join("\n");
}

export function resolveTemplate(settings: IssueDeskSettings, action: LaunchAction): string {
  const custom = settings.templates[action]?.trim();
  return custom || DEFAULT_TEMPLATES[action];
}

export interface ComposeLaunchPromptInput {
  action: LaunchAction;
  issue: IssueDetail;
  settings: IssueDeskSettings;
  repoConfig: RepoConfig | null;
  includeComments: boolean;
  extraNotes: string;
  branchName?: string;
}

export function composeLaunchPrompt(input: ComposeLaunchPromptInput): string {
  const { issue, repoConfig } = input;
  const template = resolveTemplate(input.settings, input.action);
  const snapshot = buildIssueSnapshot(issue, { includeComments: input.includeComments });
  const repoInstructions = repoConfig?.instructions.trim() ?? "";
  const extra = input.extraNotes.trim();
  const branch = input.branchName?.trim() || issue.branchName;

  const values: Record<string, string> = {
    identifier: issue.identifier,
    title: issue.title,
    url: issue.url,
    branch,
    description: issue.description?.trim() || "",
    issue: snapshot,
    project_instructions: repoInstructions,
    instructions: extra,
  };

  const hasIssueToken = /\{\{\s*(issue|description)\s*\}\}/.test(template);
  const hasProjectInstructionsToken = /\{\{\s*project_instructions\s*\}\}/.test(template);
  const hasExtraToken = /\{\{\s*instructions\s*\}\}/.test(template);

  // Single-pass substitution so user data containing `{{...}}` is never expanded.
  const rendered = template
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (match, name: string) =>
      Object.prototype.hasOwnProperty.call(values, name) ? values[name] : match,
    )
    .trim();

  const sections: string[] = [rendered];
  if (!hasIssueToken) {
    sections.push(`<ticket>\n${snapshot}\n</ticket>`);
  }
  if (repoInstructions && !hasProjectInstructionsToken) {
    const label = repoConfig?.displayName ? ` (${repoConfig.displayName})` : "";
    sections.push(`Repository instructions${label}:\n${repoInstructions}`);
  }
  if (extra && !hasExtraToken) {
    sections.push(`Additional instructions:\n${extra}`);
  }

  return sections.join("\n\n").trim();
}

export function defaultAgentTitle(action: LaunchAction, issue: { identifier: string; title: string }): string {
  const text = action === "review" ? `Review ${issue.identifier}: ${issue.title}` : `${issue.identifier}: ${issue.title}`;
  return text.slice(0, 120);
}
