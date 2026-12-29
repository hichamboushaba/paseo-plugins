/** Reduces the SSH, HTTPS, and short forms of a remote to `host/owner/repo`, without credentials. */
export function normalizeRepo(remote: string): string {
  let value = remote.trim().toLowerCase();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//u.test(value);
  value = value.replace(/^[a-z][a-z0-9+.-]*:\/\//u, "").replace(/^[^@/]+@/u, "");
  value = hasScheme ? value.replace(/^([^/:]+):\d+\//u, "$1/") : value.replace(/^([^/:]+):/u, "$1/");
  return value.replace(/\/+$/u, "").replace(/\.git$/u, "");
}

/** Reads a repository a person typed or pasted, or returns null when it is not a `host/owner/repo` address. */
export function parseRepo(text: string): string | null {
  const repo = normalizeRepo(text);
  return /^[^/\s]+\.[^/\s]+(\/[^/\s]+){2,}$/u.test(repo) ? repo : null;
}
