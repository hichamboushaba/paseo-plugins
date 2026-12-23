import type { KeepAwakeMode } from "../shared/settings.js";
import type { KeepAwakeStatus } from "../shared/status.js";
import { MODE_PRESENTATION } from "./modes.js";

export interface ComposerPillPresentation {
  icon: string;
  label: string;
  title: string;
}

export function composerPillPresentation(
  mode: KeepAwakeMode,
  status: KeepAwakeStatus | null,
): ComposerPillPresentation {
  const icon = MODE_PRESENTATION[mode].icon;
  const label =
    status?.commandError != null
      ? "Error"
      : status !== null && !status.supported
        ? "Unsupported"
        : status?.holding
          ? "Holding"
          : "Keep awake";
  return {
    icon,
    label,
    title: label === "Keep awake" ? "Keep awake" : `Keep awake · ${label}`,
  };
}
