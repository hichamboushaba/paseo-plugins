import { execCommand } from "@getpaseo/plugin/server";
import { normalizeRepo } from "../shared/repo.js";

const GIT_TIMEOUT_MS = 5_000;
const NO_REMOTE = /not a git repository|no such remote/iu;

/**
 * Returns the repository of a folder from its `origin` remote, or null when it has none. Rejects when Git itself
 * fails, so a caller never mistakes a blocked repository for an unknown one.
 */
export async function readRepo(directory: string): Promise<string | null> {
  try {
    const { stdout } = await execCommand("git", ["-C", directory, "remote", "get-url", "origin"], {
      env: { ...process.env, LC_ALL: "C" },
      timeout: GIT_TIMEOUT_MS,
    });
    return normalizeRepo(stdout);
  } catch (error) {
    const { stderr, message } = error as { stderr?: string; message: string };
    if (NO_REMOTE.test(stderr ?? "")) return null;
    throw new Error(stderr?.trim() || message);
  }
}
