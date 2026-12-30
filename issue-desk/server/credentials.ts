import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { z } from "zod";

export interface ResolvedCredential {
  apiKey: string;
  source: "saved" | "environment";
}

const storedSchema = z.object({ apiKey: z.string().min(1) });

export function defaultCredentialsFile(env: NodeJS.ProcessEnv = process.env): string {
  const paseoHome = env.PASEO_HOME?.trim() || path.join(homedir(), ".paseo");
  return path.join(paseoHome, "plugin-data", "issue-desk", "credentials.json");
}

/** Keeps the Linear API key on the daemon only. Saved keys win over LINEAR_API_KEY. */
export class CredentialStore {
  private readonly file: string;
  private readonly env: NodeJS.ProcessEnv;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: { file?: string; env?: NodeJS.ProcessEnv } = {}) {
    this.env = options.env ?? process.env;
    this.file = options.file ?? defaultCredentialsFile(this.env);
  }

  async resolve(): Promise<ResolvedCredential | null> {
    const saved = await this.readSaved();
    if (saved) return { apiKey: saved, source: "saved" };
    const fromEnv = this.env.LINEAR_API_KEY?.trim();
    return fromEnv ? { apiKey: fromEnv, source: "environment" } : null;
  }

  save(apiKey: string): Promise<void> {
    const trimmed = apiKey.trim();
    return this.enqueue(async () => {
      const dir = path.dirname(this.file);
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      await fs.chmod(dir, 0o700);
      const temp = `${this.file}.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temp, JSON.stringify({ apiKey: trimmed }), { mode: 0o600 });
        await fs.chmod(temp, 0o600);
        await fs.rename(temp, this.file);
      } catch (error) {
        await fs.rm(temp, { force: true });
        throw error;
      }
    });
  }

  clear(): Promise<void> {
    return this.enqueue(() => fs.rm(this.file, { force: true }));
  }

  keyHint(apiKey: string): string {
    return apiKey.length > 8 ? `…${apiKey.slice(-4)}` : "…";
  }

  private async readSaved(): Promise<string | null> {
    let raw: string;
    try {
      raw = await fs.readFile(this.file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return null;
    }
    const parsed = storedSchema.safeParse(json);
    return parsed.success ? parsed.data.apiKey : null;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
