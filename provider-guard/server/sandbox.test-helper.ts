import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Real Git repositories in a temporary folder. */
export function createSandbox() {
  const root = mkdtempSync(join(tmpdir(), "provider-guard-"));
  const git = (directory: string, ...args: string[]) =>
    execFileSync("git", ["-C", directory, "-c", "user.name=Test", "-c", "user.email=test@example.com", ...args], {
      stdio: "ignore",
    });
  const path = (name: string) => join(root, name);
  const folder = (name: string) => {
    mkdirSync(path(name));
    return path(name);
  };
  return {
    path,
    folder,
    repo(name: string, remote?: string) {
      const directory = folder(name);
      git(directory, "init");
      git(directory, "commit", "--allow-empty", "-m", "first");
      if (remote !== undefined) git(directory, "remote", "add", "origin", remote);
      return directory;
    },
    worktree(repository: string, name: string) {
      git(repository, "worktree", "add", path(name));
      return path(name);
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
