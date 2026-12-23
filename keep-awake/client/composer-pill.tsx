import {
  type PluginComposerPillItemProps,
  type PluginComposerPillPopoverProps,
  useSettings,
  useSubscription,
} from "@getpaseo/plugin/client";
import { ComposerPill } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ComponentType } from "react";
import { keepAwakeSettings } from "../shared/settings.js";
import { statusSubscription, type KeepAwakeStatus } from "../shared/status.js";
import { composerPillPresentation } from "./composer-pill-state.js";

export function createKeepAwakeComposerPill(
  modePopover: ComponentType<PluginComposerPillPopoverProps>,
): ComponentType<PluginComposerPillItemProps> {
  return function KeepAwakeComposerPill({ openPopover }: PluginComposerPillItemProps) {
    const settings = useSettings(keepAwakeSettings);
    const [status, setStatus] = useState<KeepAwakeStatus | null>(null);

    useSubscription(statusSubscription, {}, (next) => {
      setStatus(next);
    });

    const ready = settings.status === "ready";
    const mode = ready ? settings.values.mode : "auto";
    const { reload } = settings;

    // Same mount guard as KeepAwakeIcon and the sidebar row: useSettings is a stale-forever
    // replica query, so a pill remounted after a settings change was pushed while unmounted
    // would show the old mode forever without one re-read per mount.
    useEffect(() => {
      void reload().catch(() => undefined);
    }, []);

    const { icon, label, title } = composerPillPresentation(mode, status);

    return (
      <ComposerPill
        icon={icon}
        label={label}
        title={title}
        onPress={() => openPopover(modePopover)}
      />
    );
  };
}
