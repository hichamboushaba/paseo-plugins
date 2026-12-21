import {
  ERROR_COMPONENT_STACK_MAX,
  ERROR_MESSAGE_MAX,
  ERROR_META_MAX,
  ERROR_STACK_MAX,
  type ReportClientErrorInput,
} from "../shared/error-report.js";

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function buildClientErrorReport(params: {
  surface: string;
  error: unknown;
  componentStack?: string | null;
  platform: string;
  osVersion: string | number | undefined;
  compact: boolean;
  timestamp?: string;
}): ReportClientErrorInput {
  const err = params.error;
  const name = err instanceof Error && err.name ? err.name : "Error";
  const rawMessage =
    err instanceof Error ? err.message : typeof err === "string" ? err : String(err);
  const rawStack = err instanceof Error && typeof err.stack === "string" ? err.stack : null;
  const rawComponentStack =
    typeof params.componentStack === "string" && params.componentStack.trim().length > 0
      ? params.componentStack.trim()
      : null;

  return {
    surface: truncate(params.surface, ERROR_META_MAX),
    name: truncate(name, ERROR_META_MAX),
    message: truncate(rawMessage || "Unknown error", ERROR_MESSAGE_MAX),
    stack: rawStack ? truncate(rawStack, ERROR_STACK_MAX) : null,
    componentStack: rawComponentStack
      ? truncate(rawComponentStack, ERROR_COMPONENT_STACK_MAX)
      : null,
    platform: truncate(params.platform, ERROR_META_MAX),
    osVersion: truncate(String(params.osVersion ?? ""), ERROR_META_MAX),
    compact: params.compact,
    timestamp: truncate(params.timestamp ?? new Date().toISOString(), ERROR_META_MAX),
  };
}
