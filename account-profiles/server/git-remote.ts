import type { RunCommand } from "./auth-probes.js";

export type GitRemoteResult =
  | { kind: "ok"; url: string }
  /** Not a git repository, or a repository with no `origin` remote. */
  | { kind: "none" }
  /** The lookup itself failed: git could not start, timed out, or printed an unexpected error. */
  | { kind: "error"; message: string };

export type GitRemoteLookup = (directory: string) => Promise<GitRemoteResult>;

const GIT_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 60_000;
const NO_REMOTE_PATTERN = /not a git repository|no such remote/iu;

/**
 * Returns a cached lookup of `git remote get-url origin` per folder. Successful and "no remote"
 * results are cached for a minute; failures are not, so the next open retries them.
 */
export function createGitRemoteLookup(options: {
  runCommand: RunCommand;
  env: NodeJS.ProcessEnv;
  now?: () => number;
}): GitRemoteLookup {
  const now = options.now ?? Date.now;
  const cache = new Map<string, { result: GitRemoteResult; expiresAt: number }>();

  return async (directory) => {
    const cached = cache.get(directory);
    if (cached !== undefined && cached.expiresAt > now()) return cached.result;

    let result: GitRemoteResult;
    try {
      const output = await options.runCommand("git", ["-C", directory, "remote", "get-url", "origin"], {
        env: { ...options.env, GIT_TERMINAL_PROMPT: "0" },
        timeoutMs: GIT_TIMEOUT_MS,
      });
      const url = output.stdout.trim();
      if (output.exitCode === 0 && url !== "") {
        result = { kind: "ok", url };
      } else if (output.exitCode !== 0 && NO_REMOTE_PATTERN.test(output.stderr)) {
        result = { kind: "none" };
      } else {
        return { kind: "error", message: `Git could not read the origin remote of ${directory}.` };
      }
    } catch (error) {
      return { kind: "error", message: error instanceof Error ? error.message : String(error) };
    }
    cache.set(directory, { result, expiresAt: now() + CACHE_TTL_MS });
    return result;
  };
}
