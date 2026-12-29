/** Reduces the SSH, HTTPS, and short forms of a remote to `host/owner/repo`, without credentials. */
export function normalizeRepo(remote: string): string {
  let value = remote.trim().toLowerCase();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//u.test(value);
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//u, "").replace(/^[^@/]+@/u, "");
  value = hasScheme ? value.replace(/^([^/:]+):\d+\//u, "$1/") : value.replace(/^([^/:]+):/u, "$1/");
  return value.replace(/\/+$/u, "").replace(/\.git$/u, "");
}

/**
 * Reads a repository a person typed or pasted, or returns null when it is not a `host/owner/repo` address.
 * A link to a page inside a repository, such as a pull request, gives the repository.
 */
export function parseRepo(text: string): string | null {
  // GitLab puts "/-/" before its pages. GitHub has no marker, but its repositories are always owner/repo.
  const repo = normalizeRepo(text.replace(/(?:[?#]|\/-\/).*$/su, "")).replace(
    /^(github\.com\/[^/]+\/[^/]+)\/.*$/su,
    "$1",
  );
  return /^[^/\s]+\.[^/\s]+(\/[^/\s]+){2,}$/u.test(repo) ? repo : null;
}
