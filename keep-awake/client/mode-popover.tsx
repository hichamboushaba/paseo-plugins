import { type PluginHostProps, useSettings, useSubscription } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Switch, Text, View } from "react-native";
import {
  KEEP_AWAKE_MODES,
  keepAwakeSettings,
  type KeepAwakeSettings,
} from "../shared/settings.js";
import { statusSubscription, type KeepAwakeStatus } from "../shared/status.js";
import { MODE_PRESENTATION } from "./modes.js";
import { extraColors, softTint } from "./theme.js";
import { sizes } from "./ui-helpers.js";

// Paseo 0.22 hands header-button popovers a raw bounded canvas (280–420 wide
// on desktop, a bottom sheet capped at 80% height on compact layouts) with no
// host padding and no scroll wrapper, so the popover owns both: a flexible
// ScrollView from the plugin UI kit (so sheet gestures keep working) and its
// own outer padding. Rows inside carry paddingHorizontal: 8 so the header,
// mode icons, toggle label and footer line up on one inset.
const TRAILING_COLUMN = 16;

// PluginHostProps & { close } is the common denominator of the header-button popover
// (PluginButtonContentProps) and the sidebar item popover (PluginPopoverProps): both supply
// theme/layout and close(), and ignore everything else a host adds. Typing the popover
// against this lets one component serve both surfaces without casts.
type ModePopoverProps = PluginHostProps & {
  close(): void;
  openSettings(id: string): void;
};

export type KeepAwakeModePopoverProps = PluginHostProps & { close(): void };

function ModePopover({ theme, host, layout, close, openSettings }: ModePopoverProps) {
  const settings = useSettings(keepAwakeSettings);
  const [status, setStatus] = useState<KeepAwakeStatus | null>(null);

  const subscriptionState = useSubscription(statusSubscription, {}, (next) => {
    setStatus(next);
  });

  const sz = sizes(theme);
  const ready = settings.status === "ready";
  const values = ready ? settings.values : null;
  const hasCustomCommand = (values?.customCommand ?? "") !== "";
  const toggleDisabled = !ready || settings.saving || hasCustomCommand;
  const displayValue = values?.keepDisplayAwake ?? false;
  const toggleHint = hasCustomCommand ? "Disabled while a custom command is set." : undefined;

  const loadError =
    settings.status === "error" || settings.status === "invalid" ? settings.error : null;
  const errorText = settings.saveError ?? loadError;

  const statusUnavailable =
    status === null &&
    (subscriptionState.status === "error" || subscriptionState.status === "closed");

  const live =
    status === null
      ? {
          label: statusUnavailable ? "Unavailable" : "Connecting…",
          color: theme.colors.foregroundMuted,
          soft: false,
        }
      : !status.supported
        ? { label: "Unsupported", color: theme.colors.statusWarning, soft: true }
        : status.holding
          ? { label: "Holding", color: theme.colors.statusSuccess, soft: true }
          : { label: "Idle", color: theme.colors.foregroundMuted, soft: false };

  const hostLabel = host.label.trim();
  const holdDetail = status?.holding && status.holdReason !== null ? status.holdReason : null;
  const subtitleParts = [hostLabel, holdDetail].filter(
    (part): part is string => part !== null && part !== "",
  );
  const subtitleText = subtitleParts.length > 0 ? subtitleParts.join(" · ") : null;
  const commandError = status?.commandError ?? null;

  const compact = layout.compact;

  const styles = useMemo(() => {
    const rowPaddingVertical = compact ? 12 : 6;
    return {
      content: { padding: compact ? 16 : 12 },
      headerBlock: { gap: 2, paddingBottom: 6 },
      headerRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        flexWrap: "wrap" as const,
        gap: 8,
        paddingHorizontal: 8,
        paddingVertical: 4,
      },
      heading: {
        color: theme.colors.foreground,
        fontSize: sz.base,
        lineHeight: sz.base + 6,
        fontWeight: "500" as const,
      },
      livePill: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        height: 20,
        borderRadius: 999,
        paddingHorizontal: 8,
      },
      liveDot: { width: 8, height: 8, borderRadius: 4 },
      liveText: { fontSize: sz.sm, lineHeight: sz.sm + 4, fontWeight: "400" as const },
      subtitle: {
        fontSize: sz.sm,
        lineHeight: sz.sm + 4,
        paddingHorizontal: 8,
      },
      row: {
        flexDirection: "row" as const,
        alignItems: "flex-start" as const,
        gap: 8,
        paddingVertical: rowPaddingVertical,
        paddingHorizontal: 8,
        borderRadius: 8,
        minHeight: compact ? 44 : 32,
      },
      rowPressed: { backgroundColor: theme.colors.surface2 },
      rowDisabled: { opacity: 0.5 },
      leadingIcon: { width: 14, alignItems: "center" as const, flexShrink: 0, paddingTop: 3 },
      trailingCheck: { width: TRAILING_COLUMN, alignItems: "center" as const, flexShrink: 0, paddingTop: 3 },
      text: { flex: 1, minWidth: 0, gap: 2 },
      label: { color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.base + 6 },
      hint: { color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: sz.sm + 4 },
      divider: { height: 1, backgroundColor: theme.colors.border, marginVertical: 6, marginHorizontal: 8 },
      toggleRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 12,
        paddingVertical: rowPaddingVertical,
        paddingHorizontal: 8,
        borderRadius: 8,
        minHeight: compact ? 44 : 32,
      },
      toggleText: { flex: 1, minWidth: 0, gap: 2 },
      toggleLabel: { color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.base + 6 },
      toggleHint: { color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: sz.sm + 4 },
      error: {
        color: theme.colors.statusDanger,
        fontSize: sz.sm,
        lineHeight: sz.sm + 4,
        paddingHorizontal: 8,
        paddingTop: 4,
      },
      footerRow: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 8,
        paddingVertical: rowPaddingVertical,
        paddingHorizontal: 8,
        borderRadius: 8,
        minHeight: compact ? 44 : 32,
      },
      footerLabel: {
        flex: 1,
        minWidth: 0,
        color: theme.colors.foreground,
        fontSize: sz.base,
        lineHeight: sz.base + 6,
      },
      footerIcon: { width: 14, alignItems: "center" as const, flexShrink: 0 },
      footerChevron: { width: TRAILING_COLUMN, alignItems: "center" as const, flexShrink: 0 },
    };
  }, [theme, sz.base, sz.sm, compact]);

  const write = async (patch: Partial<KeepAwakeSettings>): Promise<boolean> => {
    if (settings.status !== "ready") {
      return false;
    }
    return settings.save({ ...settings.values, ...patch }, settings.revision);
  };

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <ScrollView style={{ flex: 1 }}>
        <View style={styles.content}>
          <View style={styles.headerBlock}>
            <View style={styles.headerRow}>
              <Text style={styles.heading}>Keep the host awake</Text>
              <View
                style={[
                  styles.livePill,
                  { backgroundColor: live.soft ? softTint(theme, live.color) : theme.colors.surface2 },
                ]}
              >
                <View accessible={false} style={[styles.liveDot, { backgroundColor: live.color }]} />
                <Text style={[styles.liveText, { color: live.color }]}>{live.label}</Text>
              </View>
            </View>
            {subtitleText === null ? null : (
              <Text selectable style={[styles.subtitle, { color: theme.colors.foregroundMuted }]}>
                {subtitleText}
              </Text>
            )}
            {commandError === null ? null : (
              <Text selectable style={[styles.subtitle, { color: theme.colors.statusDanger }]}>
                {commandError}
              </Text>
            )}
          </View>

          {KEEP_AWAKE_MODES.map((mode) => {
            const { label, hint, icon } = MODE_PRESENTATION[mode];
            const selected = values?.mode === mode;
            return (
              <Pressable
                key={mode}
                accessibilityRole="menuitem"
                accessibilityState={{ selected, disabled: !ready || settings.saving }}
                accessibilityLabel={label}
                accessibilityHint={hint}
                disabled={!ready || settings.saving}
                onPress={() => {
                  if (selected) {
                    close();
                    return;
                  }
                  void write({ mode }).then((saved) => {
                    if (saved) {
                      close();
                    }
                  });
                }}
                style={({ pressed }) => [
                  styles.row,
                  pressed && styles.rowPressed,
                  (!ready || settings.saving) && styles.rowDisabled,
                ]}
              >
                <View accessible={false} style={styles.leadingIcon}>
                  <Icon name={icon} size={14} color={theme.colors.foregroundMuted} />
                </View>
                <View style={styles.text}>
                  <Text style={[styles.label, { fontWeight: selected ? "500" : "400" }]}>
                    {label}
                  </Text>
                  <Text style={styles.hint}>{hint}</Text>
                </View>
                <View accessible={false} style={styles.trailingCheck}>
                  {selected ? (
                    <Icon name="Check" size={14} color={theme.colors.statusSuccess} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}

          <View style={styles.divider} />

          <View style={[styles.toggleRow, toggleDisabled && styles.rowDisabled]}>
            <Pressable
              accessible={false}
              disabled={toggleDisabled}
              onPress={() => {
                if (!toggleDisabled) {
                  void write({ keepDisplayAwake: !displayValue });
                }
              }}
              style={styles.toggleText}
            >
              <Text style={styles.toggleLabel}>Keep the display on too</Text>
              {toggleHint === undefined ? null : <Text style={styles.toggleHint}>{toggleHint}</Text>}
            </Pressable>
            <Switch
              accessibilityLabel="Keep the display on too"
              accessibilityHint={toggleHint}
              value={displayValue}
              disabled={toggleDisabled}
              onValueChange={(next) => {
                if (!toggleDisabled) {
                  void write({ keepDisplayAwake: next });
                }
              }}
              trackColor={{ false: extraColors(theme).surface3, true: theme.colors.accent }}
            />
          </View>

          {errorText === null ? null : <Text style={styles.error}>{errorText}</Text>}

          <View style={styles.divider} />

          <Pressable
            accessibilityRole="menuitem"
            accessibilityLabel="Settings"
            accessibilityHint="Open Keep awake settings"
            onPress={() => {
              openSettings("keep-awake");
              close();
            }}
            style={({ pressed }) => [styles.footerRow, pressed && styles.rowPressed]}
          >
            <View accessible={false} style={styles.footerIcon}>
              <Icon name="Settings" size={14} color={theme.colors.foregroundMuted} />
            </View>
            <Text style={styles.footerLabel}>Settings</Text>
            <View accessible={false} style={styles.footerChevron}>
              <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
            </View>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

/**
 * Builds the popover component once per registration so Paseo receives a
 * stable component reference that already knows how to open this plugin's
 * settings screen.
 */
export function createKeepAwakeModePopover(openSettings: ModePopoverProps["openSettings"]) {
  return function KeepAwakeModePopover(props: KeepAwakeModePopoverProps) {
    return <ModePopover {...props} openSettings={openSettings} />;
  };
}
