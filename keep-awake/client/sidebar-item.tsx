import {
  type PluginPopoverProps,
  type PluginSidebarItemProps,
  useSettings,
  useSubscription,
} from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import { Text, View } from "react-native";
import { keepAwakeSettings } from "../shared/settings.js";
import { statusSubscription, type KeepAwakeStatus } from "../shared/status.js";
import { MODE_PRESENTATION } from "./modes.js";
import { sizes } from "./ui-helpers.js";

function StatusIndicator({
  dotColor,
  label,
  textColor,
  theme,
}: {
  dotColor: string;
  label: string;
  textColor: string;
  theme: PluginSidebarItemProps["theme"];
}) {
  const sz = sizes(theme);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      <View
        accessible={false}
        style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: dotColor }}
      />
      <Text
        style={{ color: textColor, fontSize: sz.xs, lineHeight: sz.xs + 4, fontWeight: "500" }}
      >
        {label}
      </Text>
    </View>
  );
}

/**
 * Builds one stable sidebar row component (used for both the sidebar footer and the sidebar
 * header placements) that opens the shared mode popover and shows a compact live hold status
 * in its trailing slot. Holding only subscribes to the status feed while a row is mounted, so
 * the 1s release-countdown timer on the server stops as soon as no row (or popover/settings
 * screen) is showing.
 */
export function createKeepAwakeSidebarItem(
  modePopover: ComponentType<PluginPopoverProps>,
): ComponentType<PluginSidebarItemProps> {
  return function KeepAwakeSidebarItem({ theme, openPopover }: PluginSidebarItemProps) {
    const settings = useSettings(keepAwakeSettings);
    const [status, setStatus] = useState<KeepAwakeStatus | null>(null);

    useSubscription(statusSubscription, {}, (next) => {
      setStatus(next);
    });

    const ready = settings.status === "ready";
    const mode = ready ? settings.values.mode : "auto";
    const { reload } = settings;

    // Same mount guard as KeepAwakeIcon: useSettings is a stale-forever replica query, so a
    // row remounted after a settings change was pushed while unmounted would show the old
    // mode forever without one re-read per mount.
    useEffect(() => {
      void reload().catch(() => undefined);
    }, []);

    const sz = sizes(theme);

    let trailing: ReactNode = undefined;
    if (status?.commandError != null) {
      trailing = (
        <StatusIndicator
          dotColor={theme.colors.statusDanger}
          label="Error"
          textColor={theme.colors.statusDanger}
          theme={theme}
        />
      );
    } else if (status !== null && !status.supported) {
      trailing = (
        <StatusIndicator
          dotColor={theme.colors.statusWarning}
          label="Unsupported"
          textColor={theme.colors.statusWarning}
          theme={theme}
        />
      );
    } else if (status?.holding) {
      trailing = (
        <StatusIndicator
          dotColor={theme.colors.statusSuccess}
          label="Holding"
          textColor={theme.colors.statusSuccess}
          theme={theme}
        />
      );
    } else if (ready && mode === "off") {
      trailing = (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: sz.xs,
            lineHeight: sz.xs + 4,
          }}
        >
          {"Off"}
        </Text>
      );
    }

    return (
      <SidebarRow
        icon={MODE_PRESENTATION[mode].icon}
        label="Keep awake"
        onPress={() => openPopover(modePopover)}
        trailing={trailing}
      />
    );
  };
}
