import { type PluginSurfaceProps, useSettings, useSubscription } from "@getpaseo/plugin/client";
import {
  Icon,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  type SettingsInputHandle,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { parseCommandLine } from "../shared/command-line.js";
import {
  KEEP_AWAKE_MODES,
  keepAwakeSettings,
  type KeepAwakeMode,
  type KeepAwakeSettings as KeepAwakeValues,
} from "../shared/settings.js";
import { statusSubscription, type KeepAwakeStatus } from "../shared/status.js";
import { MODE_PRESENTATION } from "./modes.js";
import { sizes, type PluginTheme } from "./ui-helpers.js";

function formatPlatform(platform: string): string {
  switch (platform) {
    case "darwin":
      return "macOS (darwin)";
    case "win32":
      return "Windows (win32)";
    case "linux":
      return "Linux";
    default:
      return platform;
  }
}

function DangerBanner({ message, theme }: { message: string; theme: PluginTheme }) {
  const sz = sizes(theme);
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        borderWidth: 1,
        borderColor: theme.colors.statusDanger,
        backgroundColor: theme.colors.surface1,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 12,
      }}
    >
      <View accessible={false} style={{ paddingTop: 2 }}>
        <Icon name="AlertTriangle" size={16} color={theme.colors.statusDanger} />
      </View>
      <Text
        selectable
        style={{
          flex: 1,
          minWidth: 0,
          color: theme.colors.foreground,
          fontSize: sz.sm,
          lineHeight: 19,
        }}
      >
        {message}
      </Text>
    </View>
  );
}

export function KeepAwakeSettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(keepAwakeSettings);
  const toast = useToast();
  const [status, setStatus] = useState<KeepAwakeStatus | null>(null);
  const [draftCommand, setDraftCommand] = useState<string | null>(null);
  const commandInputRef = useRef<SettingsInputHandle>(null);

  const subscriptionState = useSubscription(statusSubscription, {}, (next) => {
    setStatus(next);
  });

  const modeOptions = useMemo(
    () => KEEP_AWAKE_MODES.map((mode) => ({ label: MODE_PRESENTATION[mode].label, value: mode })),
    [],
  );

  const styles = useMemo(() => {
    const sz = sizes(theme);
    return {
      screen: { gap: layout.compact ? 16 : 20 },
      detail: {
        color: theme.colors.foreground,
        fontSize: sz.sm,
        lineHeight: 19,
        flexShrink: 1,
      },
      holdingValue: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 7,
        flexShrink: 1,
        minWidth: 0,
      },
      statusDot: { width: 8, height: 8, borderRadius: 4, flexShrink: 0 },
      mono: {
        color: theme.colors.foregroundMuted,
        fontSize: sz.code,
        lineHeight: 19,
        fontFamily: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
        flexShrink: 1,
        textAlign: "right" as const,
      },
      warning: {
        color: theme.colors.statusWarning,
        fontSize: sz.sm,
        lineHeight: 19,
        flexShrink: 1,
        textAlign: "right" as const,
      },
      commandError: {
        color: theme.colors.statusDanger,
        fontSize: sz.sm,
        lineHeight: 19,
        flexShrink: 1,
        textAlign: "right" as const,
      },
    };
  }, [theme, layout.compact]);

  const ready = settings.status === "ready";
  const values = ready ? settings.values : null;

  const update = async (patch: Partial<KeepAwakeValues>): Promise<boolean> => {
    if (settings.status !== "ready") {
      return false;
    }
    return settings.save({ ...settings.values, ...patch }, settings.revision);
  };

  const loadError =
    settings.status === "error" || settings.status === "invalid" ? settings.error : null;

  const savedCommand = values?.customCommand ?? "";

  useEffect(() => {
    // SettingsInput only reads initialValue at mount, so the field still shows the empty
    // string it mounted with unless we push the just-loaded value in imperatively once. This
    // intentionally depends only on `ready` — it must run once on the loading-to-ready
    // transition, not on every later savedCommand change from typing or Apply.
    if (ready) {
      commandInputRef.current?.replaceText(savedCommand);
    }
  }, [ready]);

  const hasCustomCommand = savedCommand !== "";
  const effectiveDraft = draftCommand ?? savedCommand;
  const parsed = parseCommandLine(effectiveDraft);
  const commandLineError = "error" in parsed ? parsed.error : null;
  const isDirty = effectiveDraft !== savedCommand;

  const applyCommand = async () => {
    if (commandLineError !== null) {
      return;
    }
    const saved = await update({ customCommand: effectiveDraft });
    if (saved) {
      toast.show("Custom command applied.");
    } else {
      toast.error("Could not save the custom command.");
    }
  };

  const resetCommand = async () => {
    if (savedCommand !== "") {
      const saved = await update({ customCommand: "" });
      if (!saved) {
        toast.error("Could not save the custom command.");
        return;
      }
      toast.show("Reset to built-in command.");
    }
    setDraftCommand("");
    commandInputRef.current?.replaceText("");
  };

  const statusUnavailable =
    status === null &&
    (subscriptionState.status === "error" || subscriptionState.status === "closed");

  const holdingText =
    status === null
      ? statusUnavailable
        ? "Unavailable"
        : "…"
      : !status.holding
        ? "No"
        : status.holdReason === null
          ? "Yes"
          : `Yes — ${status.holdReason}`;
  const holdingDotColor =
    status === null
      ? null
      : !status.supported
        ? theme.colors.statusWarning
        : status.holding
          ? theme.colors.statusSuccess
          : theme.colors.foregroundMuted;

  return (
    <View style={styles.screen}>
      {loadError === null ? null : <DangerBanner message={loadError} theme={theme} />}

      <SettingsSection title="Keep awake">
        <SettingsCard>
          <SettingsSelect<KeepAwakeMode>
            label="Hold the host awake"
            hint="Choose when the plugin should stop the host from going to sleep."
            value={values?.mode ?? "auto"}
            options={modeOptions}
            onValueChange={(next) => void update({ mode: next })}
            disabled={!ready || settings.saving}
          />
          <SettingsSwitch
            label="Keep the display on too"
            hint={
              hasCustomCommand
                ? "Disabled because the custom command below replaces the built-in command."
                : "macOS and Windows only. On Linux, idle inhibition already defers the screen blank on most desktops."
            }
            value={values?.keepDisplayAwake ?? false}
            onValueChange={(next) => void update({ keepDisplayAwake: next })}
            disabled={!ready || settings.saving || hasCustomCommand}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Placement">
        <SettingsCard>
          <SettingsSwitch
            label="Show in workspace header"
            hint="Adds a button to each workspace's top bar for quick access when the sidebar is collapsed."
            value={values?.showInWorkspaceHeader ?? true}
            onValueChange={(next) => void update({ showInWorkspaceHeader: next })}
            disabled={!ready || settings.saving}
          />
          <SettingsSwitch
            label="Show above the composer"
            hint="Adds a live hold pill above each agent's composer for one-tap mode changes."
            value={values?.showAboveComposer ?? false}
            onValueChange={(next) => void update({ showAboveComposer: next })}
            disabled={!ready || settings.saving}
          />
          <SettingsSwitch
            label="Show in sidebar footer"
            hint="Persistent host-wide control at the bottom of the sidebar with live hold status."
            value={values?.showInSidebarFooter ?? false}
            onValueChange={(next) => void update({ showInSidebarFooter: next })}
            disabled={!ready || settings.saving}
          />
          <SettingsSwitch
            label="Show in sidebar header"
            hint="Shows the same host-wide control at the top of the workspaces sidebar."
            value={values?.showInSidebarHeader ?? false}
            onValueChange={(next) => void update({ showInSidebarHeader: next })}
            disabled={!ready || settings.saving}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Command">
        <SettingsCard>
          <SettingsInput
            ref={commandInputRef}
            label="Custom command"
            hint={
              'Replaces the built-in command on every platform. It must block until released and exit on ' +
              'SIGTERM. Use "{pid}" so it can watch this plugin\'s process and exit on its own if the plugin dies.'
            }
            placeholder="caffeinate -i -m -w {pid}"
            initialValue={savedCommand}
            onChangeText={setDraftCommand}
            error={commandLineError}
            disabled={!ready || settings.saving}
          />
          <SettingsAction
            label="Apply the command above"
            actionLabel="Apply"
            onPress={() => void applyCommand()}
            disabled={!ready || settings.saving || !isDirty || commandLineError !== null}
          />
          <SettingsAction
            label="Reset to the built-in command"
            actionLabel="Reset"
            onPress={() => void resetCommand()}
            disabled={!ready || settings.saving || (savedCommand === "" && effectiveDraft === "")}
          />
        </SettingsCard>
      </SettingsSection>

      <SettingsSection title="Status">
        <SettingsCard>
          <SettingsRow label="Host platform">
            <Text
              selectable
              style={status === null ? [styles.detail, { color: theme.colors.foregroundMuted }] : styles.detail}
            >
              {status === null ? (statusUnavailable ? "Unavailable" : "…") : formatPlatform(status.platform)}
            </Text>
          </SettingsRow>
          <SettingsRow label="Currently holding">
            <View style={styles.holdingValue}>
              {holdingDotColor === null ? null : (
                <View accessible={false} style={[styles.statusDot, { backgroundColor: holdingDotColor }]} />
              )}
              <Text style={status === null ? [styles.detail, { color: theme.colors.foregroundMuted }] : styles.detail}>
                {holdingText}
              </Text>
            </View>
          </SettingsRow>
          {status !== null && !status.supported ? (
            <SettingsRow label="Unsupported platform">
              <Text style={styles.warning}>
                No sleep-suppression command is available for {status.platform}. The plugin runs but never holds.
              </Text>
            </SettingsRow>
          ) : null}
          {status?.command != null ? (
            <SettingsRow label="Command">
              <Text selectable style={styles.mono}>
                {status.command}
              </Text>
            </SettingsRow>
          ) : null}
          {status?.commandError != null ? (
            <SettingsRow label="Command error">
              <Text selectable style={styles.commandError}>
                {status.commandError}
              </Text>
            </SettingsRow>
          ) : null}
        </SettingsCard>
      </SettingsSection>

      {settings.saveError !== null ? (
        <DangerBanner message={`Could not save: ${settings.saveError}`} theme={theme} />
      ) : null}
    </View>
  );
}
