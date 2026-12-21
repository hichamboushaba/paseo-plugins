import type { ReportClientErrorInput } from "../shared/error-report.js";

const WINDOW_MS = 60_000;
const MAX_LOGS_PER_WINDOW = 10;

export function createClientErrorLogger(log: (message: string) => void = console.error) {
  let loggedTimestamps: number[] = [];

  return function handleClientErrorReport(input: ReportClientErrorInput): { logged: boolean } {
    const now = Date.now();
    loggedTimestamps = loggedTimestamps.filter((ts) => now - ts < WINDOW_MS);
    if (loggedTimestamps.length >= MAX_LOGS_PER_WINDOW) {
      return { logged: false };
    }
    loggedTimestamps.push(now);

    const header = `[client-error] surface=${input.surface} platform=${input.platform} os=${input.osVersion || "unknown"} compact=${input.compact} at=${input.timestamp}`;
    const errorLine = input.name ? `${input.name}: ${input.message}` : input.message;
    const parts = [header, errorLine];
    if (input.stack) {
      parts.push(`stack:\n${input.stack}`);
    }
    if (input.componentStack) {
      parts.push(`componentStack:\n${input.componentStack}`);
    }
    log(parts.join("\n"));
    return { logged: true };
  };
}
