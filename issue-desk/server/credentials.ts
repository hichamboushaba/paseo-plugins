import { execCommand } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { z } from "zod";

export interface ResolvedCredential {
  apiKey: string;
  source: "saved" | "environment" | "cli";
}

const storedSchema = z.object({ apiKey: z.string().min(1) });

const githubStoredSchema = z.object({
  apiKey: z.string().min(1).optional(),
  ghCliEnabled: z.boolean().optional(),
});
type GitHubStoredData = z.infer<typeof githubStoredSchema>;

const EXTRA_BIN_PATHS = ["/opt/homebrew/bin", "/usr/local/bin"];
const GH_TOKEN_TIMEOUT_MS = 15_000;
const GH_VERSION_TIMEOUT_MS = 3_000;
const GH_TOKEN_CACHE_TTL_MS = 5 * 60_000;

function envWithCommonPaths(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const current = env.PATH ?? "";
  const parts = current.split(path.delimiter).filter(Boolean);
  const missing = EXTRA_BIN_PATHS.filter((dir) => !parts.includes(dir));
  if (missing.length === 0) return env;
  return { ...env, PATH: [...parts, ...missing].join(path.delimiter) };
}

function formatKeyHint(apiKey: string): string {
  return apiKey.length > 8 ? `…${apiKey.slice(-4)}` : "…";
}

function resolveEnvToken(env: NodeJS.ProcessEnv, envVars: readonly string[]): ResolvedCredential | null {
  for (const name of envVars) {
    const fromEnv = env[name]?.trim();
    if (fromEnv) return { apiKey: fromEnv, source: "environment" };
  }
  return null;
}

function createWriteQueue(): <T>(task: () => Promise<T>) => Promise<T> {
  let queue: Promise<void> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };
}

/** Keeps an API key on the daemon only. Saved keys win over configured env vars. */
export class CredentialStore {
  private readonly file: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly envVars: readonly string[];
  private readonly enqueue = createWriteQueue();

  constructor(options: { file: string; envVars?: readonly string[]; env?: NodeJS.ProcessEnv }) {
    this.env = options.env ?? process.env;
    this.envVars = options.envVars ?? ["LINEAR_API_KEY"];
    this.file = options.file;
  }

  async resolve(): Promise<ResolvedCredential | null> {
    const saved = await this.readSaved();
    if (saved) return { apiKey: saved, source: "saved" };
    return resolveEnvToken(this.env, this.envVars);
  }

  save(apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    return this.enqueue(async () => {
      await writeJsonAtomic(this.file, { apiKey: trimmed });
    });
  }

  clear(): Promise<void> {
    return this.enqueue(() => fs.rm(this.file, { force: true }));
  }

  keyHint(apiKey: string): string {
    return formatKeyHint(apiKey);
  }

  private async readSaved(): Promise<string | null> {
    const json = await readJson(this.file);
    if (!json) return null;
    const parsed = storedSchema.safeParse(json);
    return parsed.success ? parsed.data.apiKey : null;
  }
}

export type RunGhCommand = (args: string[], options: { timeout: number; env: NodeJS.ProcessEnv }) => Promise<string>;

async function defaultRunGh(args: string[], options: { timeout: number; env: NodeJS.ProcessEnv }): Promise<string> {
  const { stdout } = await execCommand("gh", args, {
    timeout: options.timeout,
    encoding: "utf8",
    env: options.env,
  });
  return stdout.trim();
}

/**
 * Separate GitHub credential store (`github-credentials.json`).
 * Resolution order: saved PAT -> GH_TOKEN -> GITHUB_TOKEN -> `gh auth token` (only when explicitly enabled).
 * Serializes `gh auth token` calls with a generous timeout so token refreshes are never interrupted.
 */
export class GitHubCredentialStore {
  private readonly file: string;
  private readonly env: NodeJS.ProcessEnv;
  private readonly runGh: RunGhCommand;
  private readonly now: () => number;
  private readonly enqueueWrite = createWriteQueue();
  private ghInFlight: Promise<string | null> | null = null;
  private ghCache: { token: string; expiresAt: number } | null = null;

  constructor(options: {
    file: string;
    env?: NodeJS.ProcessEnv;
    runGh?: RunGhCommand;
    now?: () => number;
  }) {
    this.file = options.file;
    this.env = options.env ?? process.env;
    this.runGh = options.runGh ?? defaultRunGh;
    this.now = options.now ?? (() => Date.now());
  }

  async resolve(options: { bypassCliCache?: boolean } = {}): Promise<ResolvedCredential | null> {
    const stored = await this.readStored();
    if (stored?.apiKey) return { apiKey: stored.apiKey, source: "saved" };
    const fromEnv = resolveEnvToken(this.env, ["GH_TOKEN", "GITHUB_TOKEN"]);
    if (fromEnv) return fromEnv;
    if (stored?.ghCliEnabled) {
      const token = await this.readGhToken(options.bypassCliCache ?? false);
      if (token) return { apiKey: token, source: "cli" };
    }
    return null;
  }

  /** Checks whether `gh` is installed on this host without reading or caching any token before opt-in. */
  async isGhCliAvailable(): Promise<boolean> {
    try {
      const out = await this.runGh(["--version"], {
        timeout: GH_VERSION_TIMEOUT_MS,
        env: envWithCommonPaths(this.env),
      });
      return out.length > 0;
    } catch {
      return false;
    }
  }

  /** Whether the user has explicitly opted into using the host's `gh` CLI login. */
  async isGhCliEnabled(): Promise<boolean> {
    const stored = await this.readStored();
    return Boolean(stored?.ghCliEnabled && !stored.apiKey);
  }

  /** Reads a fresh token from `gh auth token` without saving yet (for validating before opt-in). */
  async fetchGhCliToken(): Promise<string> {
    const token = await this.readGhToken(true, GH_TOKEN_TIMEOUT_MS);
    if (!token) {
      throw new Error("GitHub CLI (`gh`) is not logged in on this host. Run `gh auth login` first.");
    }
    return token;
  }

  save(apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    return this.enqueueWrite(async () => {
      await writeJsonAtomic(this.file, { apiKey: trimmed, ghCliEnabled: false });
      this.ghCache = null;
    });
  }

  enableGhCli(): Promise<void> {
    return this.enqueueWrite(async () => {
      await writeJsonAtomic(this.file, { ghCliEnabled: true });
    });
  }

  clear(): Promise<void> {
    return this.enqueueWrite(async () => {
      this.ghCache = null;
      await fs.rm(this.file, { force: true });
    });
  }

  invalidateCliCache(): void {
    this.ghCache = null;
  }

  keyHint(apiKey: string): string {
    return formatKeyHint(apiKey);
  }

  private async readGhToken(bypassCache: boolean, timeout = GH_TOKEN_TIMEOUT_MS): Promise<string | null> {
    if (!bypassCache && this.ghCache && this.ghCache.expiresAt > this.now()) {
      return this.ghCache.token;
    }
    if (this.ghInFlight) return this.ghInFlight;

    const run = (async () => {
      try {
        // Strip GH_TOKEN/GITHUB_TOKEN when asking `gh` for its own stored login so env vars don't shadow it.
        const baseEnv = envWithCommonPaths(this.env);
        const cleanEnv = { ...baseEnv };
        delete cleanEnv.GH_TOKEN;
        delete cleanEnv.GITHUB_TOKEN;
        const token = (await this.runGh(["auth", "token"], { timeout, env: cleanEnv })).trim();
        if (!token) return null;
        this.ghCache = { token, expiresAt: this.now() + GH_TOKEN_CACHE_TTL_MS };
        return token;
      } catch {
        return null;
      } finally {
        this.ghInFlight = null;
      }
    })();

    this.ghInFlight = run;
    return run;
  }

  private async readStored(): Promise<GitHubStoredData | null> {
    const json = await readJson(this.file);
    if (!json) return null;
    const parsed = githubStoredSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  }
}

async function readJson(file: string): Promise<unknown> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const dir = path.dirname(file);
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.chmod(dir, 0o700);
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, JSON.stringify(data), { mode: 0o600 });
    await fs.chmod(temp, 0o600);
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}
