export interface ProviderThinkingLike {
  readonly id: string;
  readonly label: string;
}

export interface ProviderModelLike {
  readonly id: string;
  readonly label: string;
  readonly aliases?: readonly string[];
  readonly isDefault?: boolean;
  readonly defaultThinkingOptionId?: string;
  readonly thinkingOptions?: readonly ProviderThinkingLike[];
}

export interface ProviderEntryLike {
  readonly provider: string;
  readonly status?: string;
  readonly enabled?: boolean;
  readonly label?: string;
  readonly models?: readonly ProviderModelLike[];
}

export interface ResolvedModelDisplay {
  provider: string;
  modelLabel: string;
  thinkingLabel: string | null;
}

const KNOWN_THINKING_LABELS: Record<string, string> = {
  off: "Off",
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  med: "Medium",
  high: "High",
  xhigh: "XHigh",
  max: "Max",
  auto: "Auto",
};

export function formatThinkingFallback(id: string): string {
  const trimmed = id.trim();
  if (trimmed === "") return "";
  const known = KNOWN_THINKING_LABELS[trimmed.toLowerCase()];
  if (known !== undefined) return known;
  return trimmed
    .replace(/[_-]+/g, " ")
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

export function resolveModelDisplay(
  providers: readonly ProviderEntryLike[],
  input: { provider: string; model: string | null; thinking: string | null },
): ResolvedModelDisplay {
  const entry = providers.find((item) => item.provider === input.provider);
  const modelDef =
    input.model !== null
      ? entry?.models?.find((m) => m.id === input.model || m.aliases?.includes(input.model!))
      : entry?.models?.find((m) => m.isDefault) ?? entry?.models?.[0];

  const modelLabel = modelDef?.label ?? input.model ?? entry?.label ?? input.provider;
  const effectiveThinking = input.thinking ?? modelDef?.defaultThinkingOptionId ?? null;
  const thinkingDef =
    effectiveThinking !== null
      ? modelDef?.thinkingOptions?.find((option) => option.id === effectiveThinking)
      : undefined;

  let thinkingLabel: string | null = null;
  if (thinkingDef !== undefined) {
    thinkingLabel = thinkingDef.label;
  } else if (input.thinking !== null && input.thinking.trim() !== "") {
    thinkingLabel = formatThinkingFallback(input.thinking);
  }

  return {
    provider: input.provider,
    modelLabel,
    thinkingLabel,
  };
}

export function resolveFallbackAgentModel(
  providers: readonly ProviderEntryLike[],
  agent: { provider: string; model: string | null; thinkingOptionId?: string | null } | null | undefined,
): ResolvedModelDisplay | null {
  if (agent != null) {
    return resolveModelDisplay(providers, {
      provider: agent.provider,
      model: agent.model,
      thinking: agent.thinkingOptionId ?? null,
    });
  }
  const ready = providers.find(
    (entry) => entry.status === "ready" && entry.enabled !== false && (entry.models?.length ?? 0) > 0,
  );
  if (ready === undefined) return null;
  const selected = ready.models?.find((m) => m.isDefault) ?? ready.models?.[0];
  if (selected === undefined) return null;
  return resolveModelDisplay(providers, {
    provider: ready.provider,
    model: selected.id,
    thinking: selected.defaultThinkingOptionId ?? null,
  });
}
