import { Icon } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { type Palette, palette, type PluginTheme } from "./theme.js";

export type PillTone = "primary" | "secondary" | "ghost" | "danger";
export type BadgeTone = "neutral" | "accent" | "info" | "success" | "warning" | "danger";
export type NoticeTone = "info" | "warning" | "danger" | "success";

function pillColors(p: Palette, tone: PillTone): { background: string; foreground: string } {
  switch (tone) {
    case "primary":
      return { background: p.accent, foreground: p.accentForeground };
    case "secondary":
      return { background: p.surface2, foreground: p.foreground };
    case "ghost":
      return { background: "transparent", foreground: p.foregroundMuted };
    case "danger":
      return { background: p.statusDanger, foreground: p.accentForeground };
  }
}

function badgeColors(p: Palette, tone: BadgeTone): { background: string; foreground: string } {
  switch (tone) {
    case "neutral":
      return { background: p.surface2, foreground: p.foregroundMuted };
    case "accent":
      return { background: p.surface2, foreground: p.accent };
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

function noticeColors(p: Palette, tone: NoticeTone): { background: string; foreground: string } {
  switch (tone) {
    case "info":
      return { background: p.infoTint, foreground: p.infoText };
    case "warning":
      return { background: p.warnTint, foreground: p.statusWarning };
    case "danger":
      return { background: p.dangerTint, foreground: p.statusDanger };
    case "success":
      return { background: p.successTint, foreground: p.statusSuccess };
  }
}

const NOTICE_ICON: Record<NoticeTone, string> = {
  info: "Info",
  warning: "AlertTriangle",
  danger: "AlertTriangle",
  success: "Check",
};

export function PillButton({
  tone,
  size,
  icon,
  label,
  maxWidth,
  disabled = false,
  onPress,
  theme,
}: {
  tone: PillTone;
  size: "sm" | "md";
  icon?: string;
  label: string;
  maxWidth?: number;
  disabled?: boolean;
  onPress(): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const compact = size === "sm";
  const colors = pillColors(p, tone);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        maxWidth,
        paddingHorizontal: compact ? 10 : 12,
        paddingVertical: compact ? 4 : 6,
        borderRadius: 999,
        backgroundColor: colors.background,
        opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
      })}
    >
      {icon === undefined ? null : (
        <Icon name={icon} size={compact ? 12 : 14} color={colors.foreground} />
      )}
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          color: colors.foreground,
          fontSize: compact ? p.fontSize.xs : p.fontSize.sm,
          fontWeight: "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function StatusBadge({
  tone,
  mono = false,
  icon,
  label,
  maxWidth,
  theme,
}: {
  tone: BadgeTone;
  mono?: boolean;
  icon?: string;
  label: string;
  maxWidth?: number;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const colors = badgeColors(p, tone);
  return (
    <View
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        maxWidth,
        backgroundColor: colors.background,
        borderRadius: 999,
        paddingHorizontal: 7,
        paddingVertical: 2,
      }}
    >
      {icon === undefined ? null : <Icon name={icon} size={11} color={colors.foreground} />}
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          color: colors.foreground,
          fontSize: p.fontSize.xs,
          fontWeight: "500",
          fontFamily: mono ? p.mono : undefined,
        }}
      >
        {label}
      </Text>
    </View>
  );
}

export function SegmentedPill({
  options,
  value,
  onChange,
  theme,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange(value: string): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  return (
    <View
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        backgroundColor: p.surface2,
        borderWidth: 1,
        borderColor: p.border,
        borderRadius: 999,
        padding: 2,
      }}
    >
      {options.map((option) => (
        <SegmentOption
          key={option.value}
          option={option}
          selected={option.value === value}
          onSelect={onChange}
          theme={theme}
        />
      ))}
    </View>
  );
}

function SegmentOption({
  option,
  selected,
  onSelect,
  theme,
}: {
  option: { value: string; label: string };
  selected: boolean;
  onSelect(value: string): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const press = () => onSelect(option.value);
  const activeBg = p.isLight ? "#ffffff" : p.surface0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={press}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? p.border : "transparent",
        backgroundColor: selected ? activeBg : "transparent",
      }}
    >
      <Text
        numberOfLines={1}
        style={{
          color: selected ? p.foreground : p.foregroundMuted,
          fontSize: p.fontSize.xs,
          fontWeight: selected ? "600" : "500",
        }}
      >
        {option.label}
      </Text>
    </Pressable>
  );
}

export function InlineNotice({
  tone,
  title,
  text,
  action,
  theme,
}: {
  tone: NoticeTone;
  title?: string;
  text: string;
  action?: ReactNode;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const colors = noticeColors(p, tone);
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 10,
        backgroundColor: colors.background,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 8,
      }}
    >
      <Icon name={NOTICE_ICON[tone]} size={14} color={colors.foreground} />
      <View style={{ flex: 1, minWidth: 160, gap: 2 }}>
        {title === undefined ? null : (
          <Text style={{ color: colors.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}>{title}</Text>
        )}
        <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, lineHeight: 18 }}>{text}</Text>
      </View>
      {action}
    </View>
  );
}
