import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type Ref, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import type { DiffFile } from "../shared/contracts.js";
import type { ResolvedModelDisplay } from "./models/model-label.js";
import type { StatusTone } from "./models/thread-status.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { isTruncated, setElementTitle } from "./web.js";

export type PillTone = "primary" | "secondary" | "ghost" | "danger";
export type NoticeTone = Exclude<StatusTone, "neutral">;

const TOUCH_MAX_WIDTH = 768;

/** Reads the screen instead of a prop because sheets render outside the panel's tree. */
export function useTouchTargets(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS !== "web" || width < TOUCH_MAX_WIDTH;
}

/** Tells whether a text is cut off. `content` changes when the text does, to measure it again. */
export function useTruncated(content: string) {
  const ref = useRef<Text | null>(null);
  const [truncated, setTruncated] = useState(false);
  const measure = useCallback(() => setTruncated(isTruncated(ref.current)), []);
  useLayoutEffect(measure, [content, measure]);
  return { ref, truncated, onLayout: measure };
}

export const FILE_STATUS: Record<DiffFile["status"], { letter: string; label: string; tone: StatusTone }> = {
  added: { letter: "A", label: "Added", tone: "success" },
  modified: { letter: "M", label: "Modified", tone: "warning" },
  deleted: { letter: "D", label: "Deleted", tone: "danger" },
  renamed: { letter: "R", label: "Renamed", tone: "info" },
  untracked: { letter: "U", label: "Untracked", tone: "success" },
};

export function toneColors(p: Palette, tone: StatusTone): { background: string; foreground: string; border: string } {
  switch (tone) {
    case "neutral":
      return { background: p.surface2, foreground: p.foreground, border: p.border };
    case "info":
      return { background: p.infoTint, foreground: p.infoText, border: "transparent" };
    case "success":
      return { background: p.successTint, foreground: p.statusSuccess, border: "transparent" };
    case "warning":
      return { background: p.warnTint, foreground: p.statusWarning, border: "transparent" };
    case "danger":
      return { background: p.dangerTint, foreground: p.statusDanger, border: "transparent" };
  }
}

function pillColors(p: Palette, tone: PillTone): { background: string; foreground: string } {
  switch (tone) {
    case "primary":
      return { background: p.accent, foreground: p.accentForeground };
    case "secondary":
      return { background: p.surface3, foreground: p.foreground };
    case "ghost":
      return { background: "transparent", foreground: p.foregroundMuted };
    case "danger":
      return { background: p.destructive, foreground: p.accentForeground };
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
  size = "sm",
  icon,
  label,
  disabled = false,
  onPress,
  theme,
}: {
  tone: PillTone;
  size?: "sm" | "md";
  icon?: string;
  label: string;
  disabled?: boolean;
  onPress(): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const colors = pillColors(p, tone);
  const compact = size === "sm";
  const paddingHorizontal = compact ? 12 : 16;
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
        minHeight: touch ? 44 : compact ? 28 : 32,
        paddingHorizontal,
        ...(icon === undefined ? null : { paddingLeft: paddingHorizontal - 2 }),
        borderRadius: 999,
        backgroundColor: colors.background,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      {icon === undefined ? null : <Icon name={icon} size={14} color={colors.foreground} />}
      <Text
        numberOfLines={1}
        style={{ color: colors.foreground, fontSize: compact ? p.fontSize.sm : p.fontSize.base, fontWeight: "500" }}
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
  const size = touch ? 32 : 26;
  const attachRef = useCallback(
    (node: View | null) => {
      setElementTitle(node, label);
      if (typeof buttonRef === "function") buttonRef(node);
      else if (buttonRef && "current" in buttonRef) (buttonRef as { current: View | null }).current = node;
    },
    [buttonRef, label],
  );
  return (
    <Pressable
      ref={attachRef}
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
        borderRadius: 6,
        backgroundColor: active ? p.surface2 : "transparent",
        opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
      })}
    >
      <Icon name={icon} size={16} color={active ? p.foreground : p.foregroundMuted} />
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
        justifyContent: "center",
        gap: 4,
        height: 20,
        backgroundColor: colors.background,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: 999,
        paddingHorizontal: 8,
      }}
    >
      {icon === undefined ? null : <Icon name={icon} size={14} color={colors.foreground} />}
      <Text
        numberOfLines={1}
        style={{
          color: colors.foreground,
          fontSize: p.fontSize.sm,
          fontWeight: "400",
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

export function SpinningIcon({
  name = "Loader",
  size = 14,
  color,
}: {
  name?: string;
  size?: number;
  color: string;
}) {
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    progress.setValue(0);
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress]);
  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <Animated.View
      style={{
        flexShrink: 0,
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        transform: [{ rotate }],
      }}
    >
      <Icon name={name} size={size} color={color} />
    </Animated.View>
  );
}

export function PulsingView({ children }: { children: ReactNode }) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    opacity.setValue(1);
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.45,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== "web",
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== "web",
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);
  return <Animated.View style={{ opacity, flexShrink: 0 }}>{children}</Animated.View>;
}

export function ModelChip({ model, theme }: { model: ResolvedModelDisplay; theme: PluginTheme }) {
  const p = palette(theme);
  const tooltip =
    model.thinkingLabel === null ? model.modelLabel : `${model.modelLabel} · Thinking: ${model.thinkingLabel}`;
  const attachTitle = useCallback((node: View | null) => setElementTitle(node, tooltip), [tooltip]);
  return (
    <View
      ref={attachTitle}
      style={{
        flexShrink: 1,
        minWidth: 0,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 22,
        paddingHorizontal: 7,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface2,
      }}
    >
      {typeof ProviderIcon === "function" ? <ProviderIcon provider={model.provider} size={12} /> : null}
      <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.sm }}>
        {model.modelLabel}
      </Text>
      {model.thinkingLabel === null ? null : (
        <View style={{ flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 3 }}>
          <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>·</Text>
          <Icon name="Brain" size={11} color={p.foregroundMuted} />
          <Text numberOfLines={1} style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
            {model.thinkingLabel}
          </Text>
        </View>
      )}
    </View>
  );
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
        borderRadius: 999,
        padding: 2,
        opacity: disabled ? 0.5 : 1,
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
              borderRadius: 999,
              backgroundColor: selected ? p.segmentThumb : "transparent",
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: selected ? p.foreground : p.foregroundMuted,
                fontSize: touch ? p.fontSize.base : p.fontSize.sm,
                fontWeight: "500",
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
        backgroundColor: "transparent",
        borderWidth: 1,
        borderColor: `${colors.foreground}80`,
        borderRadius: 12,
        paddingHorizontal: 12,
        paddingVertical: 10,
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
