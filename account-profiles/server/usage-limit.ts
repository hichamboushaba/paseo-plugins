export interface TurnErrorLike {
  readonly message: string;
  readonly code?: string;
}

const LIMIT_MESSAGE_PATTERNS = [/you['’]ve hit your (?!context)(?:[\w-]+ ){0,3}limit/i, /usage limit reached/i];

/**
 * Whether a failed turn means the account has used up its usage. Providers word these differently, and
 * RESOURCE_EXHAUSTED also covers rate limits that clear on their own, so those are left out.
 */
export function isUsageLimitError(error: TurnErrorLike): boolean {
  if (error.code === "usageLimitExceeded" || error.message.includes("usageLimitExceeded")) return true;
  if (error.code === "RESOURCE_EXHAUSTED" || error.message.includes("RESOURCE_EXHAUSTED")) {
    return !/retry|rate limit/i.test(error.message);
  }
  return LIMIT_MESSAGE_PATTERNS.some((pattern) => pattern.test(error.message));
}
