// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { memo, useEffect } from "react";
import { Animated, Easing, Platform, StyleSheet, Text, View } from "react-native";
import type { ThreadState } from "./model/types.js";

const FILLED_DOT_SIZE = 6;
const RING_GAP = 1.5;
const RING_STROKE = 1.5;
const RING_SIZE = FILLED_DOT_SIZE + (RING_GAP + RING_STROKE) * 2;
const RING_FRAME_SIZE = RING_SIZE + 2;
const RING_TRACK_OPACITY = 0.3;
const RING_HEAD_OPACITY = 0.9;
const RING_PERIOD_MS = 900;

// One rotation shared by every ring, so rings that mount mid-turn stay in phase.
const rotation = new Animated.Value(0);
let ringCount = 0;
let ringLoop: Animated.CompositeAnimation | null = null;

function acquireRing(): void {
  ringCount += 1;
  if (ringCount > 1) return;
  rotation.setValue(0);
  ringLoop = Animated.loop(
    Animated.timing(rotation, {
      toValue: 1,
      duration: RING_PERIOD_MS,
      easing: Easing.linear,
      useNativeDriver: Platform.OS !== "web",
      isInteraction: false,
    }),
  );
  ringLoop.start();
}

function releaseRing(): void {
  ringCount -= 1;
  if (ringCount > 0) return;
  ringLoop?.stop();
  ringLoop = null;
}

const spin = rotation.interpolate({
  inputRange: [0, 1],
  outputRange: ["0deg", "360deg"],
});

/** Running: a dot inside a track with a rotating quarter arc. */
const StatusRing = memo(function StatusRing({ color }: { color: string }) {
  useEffect(() => {
    acquireRing();
    return releaseRing;
  }, []);
  return (
    <View style={styles.ringFrame}>
      <View
        style={[
          styles.ringCircle,
          { borderColor: color, opacity: RING_TRACK_OPACITY },
        ]}
      />
      <Animated.View
        style={[
          styles.ringCircle,
          {
            borderColor: "transparent",
            borderTopColor: color,
            opacity: RING_HEAD_OPACITY,
            transform: [{ rotate: spin }],
          },
        ]}
      />
      <View style={[styles.filledDot, { backgroundColor: color }]} />
    </View>
  );
});

/** Subagent capsule running mark: rotating track and quarter arc without a center dot. */
export const HollowStatusRing = memo(function HollowStatusRing({
  color,
  size = 11,
}: {
  color: string;
  size?: number;
}) {
  useEffect(() => {
    acquireRing();
    return releaseRing;
  }, []);
  const radius = size / 2;
  const circleStyle = {
    position: "absolute" as const,
    width: size,
    height: size,
    borderRadius: radius,
    borderWidth: RING_STROKE,
  };
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <View style={[circleStyle, { borderColor: color, opacity: RING_TRACK_OPACITY }]} />
      <Animated.View
        style={[
          circleStyle,
          {
            borderColor: "transparent",
            borderTopColor: color,
            opacity: RING_HEAD_OPACITY,
            transform: [{ rotate: spin }],
          },
        ]}
      />
    </View>
  );
});

/** Needs input: a solid amber disc with a crisp centered exclamation mark. */
export const NeedsInputAlert = memo(function NeedsInputAlert({
  theme,
  size = 13,
}: {
  theme: PluginTheme;
  size?: number;
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: theme.colors.statusWarning,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text
        style={{
          color: theme.colors.surface0,
          fontWeight: "700",
          fontSize: Math.round(size * 0.78),
          lineHeight: size,
          textAlign: "center",
          includeFontPadding: false,
        }}
      >
        !
      </Text>
    </View>
  );
});

function stateAccessibilityLabel(state: ThreadState): string | undefined {
  switch (state) {
    case "needs_input":
      return "Needs input";
    case "failed":
      return "Failed";
    case "running":
      return "Running";
    case "waiting":
      return "Waiting on background work";
    case "unread":
      return "Unread";
    case "none":
      return undefined;
  }
}

export const StateMark = memo(function StateMark({
  state,
  theme,
}: {
  state: ThreadState;
  theme: PluginTheme;
}) {
  if (state === "none") return null;
  const label = stateAccessibilityLabel(state);
  if (state === "needs_input") {
    return (
      <View style={styles.stateSlot} accessibilityLabel={label}>
        <NeedsInputAlert theme={theme} />
      </View>
    );
  }
  if (state === "failed") {
    return (
      <View style={styles.stateSlot} accessibilityLabel={label}>
        <Icon name="CircleX" size={13} color={theme.colors.statusDanger} />
      </View>
    );
  }
  if (state === "running") {
    return (
      <View style={styles.stateSlot} accessibilityLabel={label}>
        <StatusRing color={theme.colors.statusSuccess} />
      </View>
    );
  }
  if (state === "waiting") {
    return (
      <View style={styles.stateSlot} accessibilityLabel={label}>
        <Icon name="CircleDashed" size={RING_SIZE} color={theme.colors.foregroundMuted} />
      </View>
    );
  }
  return (
    <View style={styles.stateSlot} accessibilityLabel={label}>
      <View style={[styles.filledDot, { backgroundColor: theme.colors.accent }]} />
    </View>
  );
});

export function isLightTheme(theme: PluginTheme): boolean {
  const hex = theme.colors.surface0.replace("#", "");
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((c) => c + c)
          .join("")
      : hex.slice(0, 6);
  const value = Number.parseInt(full, 16);
  if (Number.isNaN(value)) return false;
  const luminance = 0.299 * (value >> 16) + 0.587 * ((value >> 8) & 255) + 0.114 * (value & 255);
  return luminance > 128;
}

/** Paseo's sidebar merged purple; the plugin theme has no merged color, so pick by surface brightness. */
export function mergedPrColor(theme: PluginTheme): string {
  return isLightTheme(theme) ? "#7347af" : "#a890d5";
}

export function providerBrandColor(provider: string, theme: PluginTheme): string | null {
  const id = provider.toLowerCase();
  const light = isLightTheme(theme);
  if (id === "claude" || id.startsWith("claude")) {
    return light ? "#c25a38" : "#d98262";
  }
  if (id === "antigravity" || id === "gemini" || id.startsWith("antigravity") || id.startsWith("gemini")) {
    return light ? "#3568cc" : "#6b9bf2";
  }
  if (id === "codex" || id === "openai" || id.startsWith("codex") || id.startsWith("openai")) {
    return light ? "#1d7d63" : "#3da88c";
  }
  if (id === "opencode" || id.startsWith("opencode")) {
    return light ? "#6652b8" : "#9d8ae0";
  }
  return null;
}

export function diffStatColors(theme: PluginTheme): { add: string; del: string } {
  return isLightTheme(theme)
    ? { add: "#5a7a63", del: "#9a635e" }
    : { add: "#6a8f75", del: "#a8716b" };
}

export function subordinateInkColor(theme: PluginTheme): string {
  return isLightTheme(theme) ? "#686872" : "#858a88";
}

/** Solid danger button colors matching Doop (6.82:1 contrast in both light and dark modes). */
export function solidDangerColors(_theme: PluginTheme): {
  background: string;
  hoverBackground: string;
  text: string;
} {
  return {
    background: "#9d433b",
    hoverBackground: "#b04d44",
    text: "#ffffff",
  };
}

const styles = StyleSheet.create({
  stateSlot: {
    width: 16,
    height: 16,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  ringFrame: {
    width: RING_FRAME_SIZE,
    height: RING_FRAME_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  ringCircle: {
    position: "absolute",
    width: RING_SIZE,
    height: RING_SIZE,
    borderRadius: RING_SIZE / 2,
    borderWidth: RING_STROKE,
  },
  filledDot: {
    width: FILLED_DOT_SIZE,
    height: FILLED_DOT_SIZE,
    borderRadius: FILLED_DOT_SIZE / 2,
  },
});
