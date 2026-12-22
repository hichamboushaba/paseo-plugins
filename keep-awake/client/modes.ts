import type { KeepAwakeMode } from "../shared/settings.js";

interface ModePresentation {
  readonly label: string;
  readonly hint: string;
  readonly icon: string;
}

export const MODE_PRESENTATION: Record<KeepAwakeMode, ModePresentation> = {
  off: {
    label: "Off",
    hint: "Never hold the host awake.",
    icon: "Moon",
  },
  auto: {
    label: "While an agent is working",
    hint: "Hold while agents, subagents, or background tasks run, plus 1 min after.",
    icon: "Coffee",
  },
  always: {
    label: "Always",
    hint: "Hold for as long as Paseo is running.",
    icon: "Zap",
  },
};
