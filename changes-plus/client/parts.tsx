import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode, Ref } from "react";
import { Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import type { DiffFile } from "../shared/contracts.js";
import type { StatusTone } from "./models/thread-status.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";

export type PillTone = "primary" | "secondary" | "ghost" | "danger";
export type NoticeTone = Exclude<StatusTone, "neutral">;

const TOUCH_MAX_WIDTH = 768;

/** Reads the screen instead of a prop because sheets render outside the panel's tree. */
export function useTouchTargets(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS !== "web" || width < TOUCH_MAX_WIDTH;
}

export const FILE_STATUS: Record<DiffFile["status"], { letter: string; label: string; tone: StatusTone }> = {
  added: { letter: "A", label: "Added", tone: "success" },
  modified: { letter: "M", label: "Modified", tone: "warning" },
  deleted: { letter: "D", label: "Deleted", tone: "danger" },
  renamed: { letter: "R", label: "Renamed", tone: "info" },
  untracked: { letter: "U", label: "Untracked", tone: "success" },
};

export function toneColors(p: Palette, tone: StatusTone): { background: string; foreground: string } {
  switch (tone) {
    case "neutral":
      return { background: p.surface2, foreground: p.foreground };
    case "info":
      return { background: p.infoTint, foreground: p.infoText };
    case "success":
      return { background: p.successTint, foreground: p.statusSuccess };
    case "warning":
      return { background: p.warnTint, foreground: p.statusWarning };
    case "danger":
      return { background: p.dangerTint, foreground: p.statusDanger };
  }
}

function pillColors(p: Palette, tone: PillTone): { background: string; foreground: string } {
  switch (tone) {
    case "primary":
      return { background: p.accent, foreground: p.accentForeground };
    case "secondary":
      return { background: p.surface2, foreground: p.foreground };
    case "ghost":
      return { background: "transparent", foreground: p.foreground };
    case "danger":
      return { background: p.dangerTint, foreground: p.statusDanger };
  }
}

const NOTICE_ICON: Record<NoticeTone, string> = {
  info: "Info",
  warning: "TriangleAlert",
  danger: "TriangleAlert",
  success: "Check",
};

export function PillButton({
  tone,
  icon,
  label,
  disabled = false,
  onPress,
  theme,
}: {
  tone: PillTone;
  icon?: string;
  label: string;
  disabled?: boolean;
  onPress(): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const colors = pillColors(p, tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: touch ? 44 : 28,
        paddingHorizontal: touch ? 14 : 10,
        borderRadius: 8,
        backgroundColor: colors.background,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      {icon === undefined ? null : <Icon name={icon} size={14} color={colors.foreground} />}
      <Text
        numberOfLines={1}
        style={{ color: colors.foreground, fontSize: touch ? p.fontSize.base : p.fontSize.sm, fontWeight: "500" }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  icon,
  label,
  active = false,
  disabled = false,
  buttonRef,
  onPress,
  theme,
}: {
  icon: string;
  label: string;
  active?: boolean;
  disabled?: boolean;
  buttonRef?: Ref<View>;
  onPress(): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const size = touch ? 44 : 28;
  return (
    <Pressable
      ref={buttonRef}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, expanded: active }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexShrink: 0,
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: active ? p.surface2 : "transparent",
        opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
      })}
    >
      <Icon name={icon} size={touch ? 18 : 15} color={active ? p.foreground : p.foregroundMuted} />
    </Pressable>
  );
}

export function StatusBadge({
  tone,
  mono = false,
  icon,
  label,
  theme,
}: {
  tone: StatusTone;
  mono?: boolean;
  icon?: string;
  label: string;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const colors = toneColors(p, tone);
  return (
    <View
      style={{
        flexShrink: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        backgroundColor: colors.background,
        borderRadius: 6,
        paddingHorizontal: 6,
        paddingVertical: 2,
      }}
    >
      {icon === undefined ? null : <Icon name={icon} size={12} color={colors.foreground} />}
      <Text
        numberOfLines={1}
        style={{
          color: colors.foreground,
          fontSize: p.fontSize.sm,
          fontWeight: "500",
          fontFamily: mono ? p.mono : undefined,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export function StatusDot({ tone, theme }: { tone: StatusTone; theme: PluginTheme }) {
  const p = palette(theme);
  const color = tone === "neutral" ? p.foregroundMuted : toneColors(p, tone).foreground;
  return <View style={{ width: 8, height: 8, borderRadius: 4, flexShrink: 0, backgroundColor: color }} />;
}

export function LineStats({
  additions,
  deletions,
  theme,
}: {
  additions: number;
  deletions: number;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  if (additions === 0 && deletions === 0) return null;
  return (
    <Text style={{ flexShrink: 0, fontSize: p.fontSize.sm, fontVariant: ["tabular-nums"], color: p.statusSuccess }}>
      {`+${additions} `}
      <Text style={{ color: p.statusDanger }}>{`−${deletions}`}</Text>
    </Text>
  );
}

export function SegmentedPill<Value extends string>({
  options,
  value,
  disabled = false,
  onChange,
  theme,
}: {
  options: readonly { value: Value; label: string }[];
  value: Value;
  disabled?: boolean;
  onChange(value: Value): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  return (
    <View
      style={{
        flexShrink: 0,
        flexDirection: "row",
        backgroundColor: p.surface2,
        borderRadius: 8,
        padding: 2,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            style={{
              minHeight: touch ? 40 : 24,
              justifyContent: "center",
              paddingHorizontal: touch ? 14 : 10,
              borderRadius: 6,
              backgroundColor: selected ? p.surface0 : "transparent",
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: selected ? p.foreground : p.foregroundMuted,
                fontSize: touch ? p.fontSize.base : p.fontSize.sm,
                fontWeight: selected ? "600" : "500",
              }}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function InlineNotice({
  tone,
  text,
  action,
  theme,
}: {
  tone: NoticeTone;
  text: string;
  action?: ReactNode;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const colors = toneColors(p, tone);
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        backgroundColor: colors.background,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <Icon name={NOTICE_ICON[tone]} size={14} color={colors.foreground} />
      <Text style={{ flex: 1, minWidth: 160, color: p.foreground, fontSize: p.fontSize.sm, lineHeight: 18 }}>
        {text}
      </Text>
      {action}
    </View>
  );
}
