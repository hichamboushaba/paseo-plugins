import type { PluginSvgIcon } from "@getpaseo/plugin";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { createContext, memo, type ReactNode, type RefObject, useContext, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal as RNModal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { type IssueLabel, type IssueStateType, type IssueSummary, isClosedState } from "../shared/types.js";
import {
  dueDateTone,
  formatAssigneesSummary,
  formatDueDate,
  formatRelativeTime,
  initials,
  partitionPickerOptions,
  placeAnchoredPopover,
  type PopoverPlacement,
  type StatusTab,
  type Tone,
} from "./helpers.js";
import { extraColors, softTint } from "./theme.js";

export type PluginTheme = PluginHostProps["theme"];

export const LayoutContext = createContext(false);

/** Tells pickers whether the screen is compact, where they open as a bottom sheet. */
export function LayoutProvider({ compact, children }: { compact: boolean; children: ReactNode }) {
  return <LayoutContext.Provider value={compact}>{children}</LayoutContext.Provider>;
}

export function sizes(theme: PluginTheme) {
  return {
    sm: theme.fontSize?.sm ?? 12,
    base: theme.fontSize?.base ?? 14,
    lg: theme.fontSize?.lg ?? 16,
    xl: theme.fontSize?.xl ?? 20,
    code: theme.fontSize?.code ?? 12,
  };
}

export const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

function toneColor(theme: PluginTheme, tone: Tone): string {
  switch (tone) {
    case "accent":
      return theme.colors.accent;
    case "success":
      return theme.colors.statusSuccess;
    case "warning":
      return theme.colors.statusWarning;
    case "danger":
      return theme.colors.statusDanger;
    case "muted":
      return theme.colors.foregroundMuted;
  }
}

/** React Native for Web also reports hover. Phones leave it out. */
type PressState = { pressed: boolean; hovered?: boolean };

/** A Lucide name or an inline SVG, such as a brand mark. */
export type IconSource = string | PluginSvgIcon;

export function Glyph({ icon, size, color }: { icon: IconSource; size: number; color: string }) {
  return typeof icon === "string" ? (
    <Icon name={icon} size={size} color={color} />
  ) : (
    <Icon icon={icon} size={size} color={color} />
  );
}

function useHover() {
  const [hovered, setHovered] = useState(false);
  // A press can open a modal or switch views before the pointer leaves, so the tint is cleared on press.
  const reset = () => setHovered(false);
  return { hovered, reset, handlers: { onHoverIn: () => setHovered(true), onHoverOut: reset } };
}

/** The box of an input. A View takes only these, so text styles stay out of it. */
export function fieldBoxStyle(theme: PluginTheme, focused = false) {
  return {
    borderWidth: 1,
    borderColor: focused ? theme.colors.accent : extraColors(theme).borderStrong,
    backgroundColor: theme.colors.surface2,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: Platform.OS === "web" ? 32 : 44,
  };
}

/** Removes the browser's focus ring. Browsers ignore the width of their automatic outline, so the style changes too. */
export const NO_OUTLINE = { outlineStyle: "solid", outlineWidth: 0 } as const;

/** A text input in Paseo's field style. Its border shows the focus, in place of the browser's outline. */
export function Field({
  theme,
  style,
  ...input
}: Omit<TextInputProps, "onFocus" | "onBlur" | "placeholderTextColor"> & { theme: PluginTheme }) {
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      {...input}
      placeholderTextColor={theme.colors.foregroundMuted}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={[
        fieldBoxStyle(theme, focused),
        {
          color: theme.colors.foreground,
          fontSize: sizes(theme).base,
          ...NO_OUTLINE,
          textAlignVertical: input.multiline ? "top" : "center",
        },
        style,
      ]}
    />
  );
}

// Containers

export function Card({
  theme,
  title,
  step,
  trailing,
  children,
}: {
  theme: PluginTheme;
  title?: string;
  /** Position in a sequence, such as the steps of the launch form. */
  step?: number;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const sz = sizes(theme);
  return (
    <View
      style={{
        // Cards that share a row are equally tall.
        flexGrow: 1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        borderRadius: 8,
      }}
    >
      {title === undefined ? null : (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            alignContent: "center",
            flexWrap: "wrap",
            gap: 10,
            minHeight: 48,
            paddingHorizontal: 16,
            paddingTop: 8,
          }}
        >
          {step === undefined ? null : (
            <View
              style={{
                minWidth: 20,
                height: 20,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 10,
                backgroundColor: extraColors(theme).surface3,
              }}
            >
              <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>{step}</Text>
            </View>
          )}
          <Text
            accessibilityRole="header"
            style={{ flexGrow: 1, color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}
          >
            {title}
          </Text>
          {trailing}
        </View>
      )}
      <View style={{ gap: 12, padding: 16, paddingTop: title === undefined ? 16 : 8 }}>{children}</View>
    </View>
  );
}

/** A heading above its content, for parts of a page that need no card around them. */
export function Section({
  theme,
  title,
  note,
  children,
}: {
  theme: PluginTheme;
  title: string;
  /** A count or a short status beside the title. */
  note?: string;
  children: ReactNode;
}) {
  const sz = sizes(theme);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
        <Text accessibilityRole="header" style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>
          {title}
        </Text>
        {note ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontVariant: ["tabular-nums"] }}>
            {note}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** A bordered stack of rows. The rows draw their own dividers. */
export function ListBox({
  theme,
  inset = false,
  role,
  children,
}: {
  theme: PluginTheme;
  /** For a list inside a card, which needs a fill of its own. */
  inset?: boolean;
  role?: "radiogroup";
  children: ReactNode;
}) {
  return (
    <View
      accessibilityRole={role}
      style={{
        overflow: "hidden",
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        backgroundColor: inset ? theme.colors.surface0 : theme.colors.surface1,
      }}
    >
      {children}
    </View>
  );
}

/** Secondary text. Backticks mark code, as in Markdown. */
export function Muted({ theme, children }: { theme: PluginTheme; children: string }) {
  const sz = sizes(theme);
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: sz.sm * 1.45 }}>
      {children.split("`").map((part, index) =>
        index % 2 === 0 ? (
          part
        ) : (
          <Text key={index} style={{ color: theme.colors.foreground, fontFamily: MONO }}>
            {part}
          </Text>
        ),
      )}
    </Text>
  );
}

export function FieldLabel({ theme, children }: { theme: PluginTheme; children: string }) {
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes(theme).sm, fontWeight: "500" }}>
      {children}
    </Text>
  );
}

export function EmptyState({
  theme,
  icon,
  title,
  message,
  action,
}: {
  theme: PluginTheme;
  icon: string;
  title: string;
  message: string;
  action?: ReactNode;
}) {
  const sz = sizes(theme);
  return (
    <View style={{ flexGrow: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 32 }}>
      <View
        style={{
          width: 44,
          height: 44,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 22,
          backgroundColor: theme.colors.surface2,
        }}
      >
        <Icon name={icon} size={20} color={theme.colors.foregroundMuted} />
      </View>
      <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500", textAlign: "center" }}>
        {title}
      </Text>
      <Text
        style={{
          maxWidth: 360,
          color: theme.colors.foregroundMuted,
          fontSize: sz.sm,
          lineHeight: sz.sm * 1.45,
          textAlign: "center",
        }}
      >
        {message}
      </Text>
      {action}
    </View>
  );
}

export function ErrorBanner({
  theme,
  message,
  tone = "danger",
  onRetry,
}: {
  theme: PluginTheme;
  message: string;
  tone?: "danger" | "warning";
  onRetry?: () => void;
}) {
  const sz = sizes(theme);
  return (
    <View
      accessibilityRole="alert"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        borderWidth: 1,
        borderColor: `${toneColor(theme, tone)}80`,
        borderRadius: 12,
        paddingHorizontal: 16,
        paddingVertical: 12,
      }}
    >
      <Icon name="TriangleAlert" size={14} color={toneColor(theme, tone)} />
      <Text
        selectable
        style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: sz.sm, lineHeight: sz.sm * 1.45 }}
      >
        {message}
      </Text>
      {onRetry ? <Button theme={theme} inline size="sm" label="Try again" onPress={onRetry} /> : null}
    </View>
  );
}

export function InlineLoading({ theme, label }: { theme: PluginTheme; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 24 }}>
      <ActivityIndicator size="small" color={theme.colors.foregroundMuted} />
      <Muted theme={theme}>{label}</Muted>
    </View>
  );
}

// Controls

export function Button({
  theme,
  label,
  onPress,
  variant = "secondary",
  size = "md",
  icon,
  disabled = false,
  loading = false,
  grow = false,
  inline = false,
}: {
  theme: PluginTheme;
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "subtle" | "danger";
  /** `lg` is the thumb-sized button of the bottom bars on narrow screens. */
  size?: "sm" | "md" | "lg";
  icon?: string;
  disabled?: boolean;
  loading?: boolean;
  /** Shares the row's width with its siblings. */
  grow?: boolean;
  /** Follows the alignment of the row it sits in. */
  inline?: boolean;
}) {
  const sz = sizes(theme);
  const small = size === "sm";
  const color = {
    primary: theme.colors.accentForeground,
    secondary: theme.colors.foreground,
    subtle: theme.colors.foregroundMuted,
    danger: theme.colors.accentForeground,
  }[variant];
  const blocked = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: blocked, busy: loading }}
      disabled={blocked}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        flexGrow: grow ? 1 : 0,
        flexBasis: grow ? 0 : "auto",
        alignSelf: grow || inline ? "auto" : "flex-start",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight: { sm: 28, md: 32, lg: 44 }[size],
        paddingHorizontal: small ? 12 : 16,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor:
          variant === "primary"
            ? theme.colors.accent
            : variant === "secondary"
              ? extraColors(theme).surface3
              : variant === "danger"
                ? extraColors(theme).destructive
                : "transparent",
        opacity: blocked ? 0.5 : pressed ? 0.75 : hovered ? 0.88 : 1,
      })}
    >
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : icon === undefined ? null : (
        <Icon name={icon} size={14} color={color} />
      )}
      <Text numberOfLines={1} style={{ color, fontSize: small ? sz.sm : sz.base, fontWeight: "500" }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function IconButton({
  theme,
  icon,
  label,
  onPress,
  disabled = false,
  compact = false,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        width: compact ? 32 : 26,
        height: compact ? 32 : 26,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <Icon name={icon} size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/** Clears the search field it sits in. The field's parent centers its children vertically. */
export function FieldClearButton({ theme, onPress }: { theme: PluginTheme; onPress: () => void }) {
  return (
    <View style={{ position: "absolute", right: 5 }}>
      <IconButton theme={theme} icon="X" label="Clear search" onPress={onPress} />
    </View>
  );
}

const CHIP_CLEAR_WIDTH = 32;

/** A selectable pill. `leading` can be any node, such as a state dot. */
export function Chip({
  theme,
  label,
  value,
  selected = false,
  quiet = false,
  onPress,
  leading,
  trailingIcon,
  count,
  role = "button",
  clearLabel,
  onClear,
}: {
  theme: PluginTheme;
  label: string;
  /** The current choice, shown after the label. */
  value?: string;
  selected?: boolean;
  /** Drops the outline, so tabs do not look like another row of filters. */
  quiet?: boolean;
  onPress: () => void;
  leading?: ReactNode;
  trailingIcon?: string;
  count?: number;
  role?: "button" | "tab" | "checkbox";
  clearLabel?: string;
  /** Puts a clear button at the end of the chip, in place of `trailingIcon`. */
  onClear?: () => void;
}) {
  const sz = sizes(theme);
  const color = selected ? theme.colors.foreground : theme.colors.foregroundMuted;
  const pill = (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={[label, value, count].filter((part) => part !== undefined).join(", ")}
      accessibilityState={role === "checkbox" ? { checked: selected } : { selected }}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 28,
        paddingLeft: 12,
        paddingRight: onClear ? CHIP_CLEAR_WIDTH : 12,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected || quiet ? "transparent" : extraColors(theme).borderStrong,
        backgroundColor:
          selected && !quiet ? extraColors(theme).surface3 : selected || hovered ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {leading}
      <Text
        numberOfLines={1}
        style={{
          maxWidth: 200,
          color: value === undefined ? color : theme.colors.foregroundMuted,
          fontSize: sz.sm,
          fontWeight: "400",
        }}
      >
        {label}
      </Text>
      {value === undefined ? null : (
        <Text numberOfLines={1} style={{ maxWidth: 160, color, fontSize: sz.sm, fontWeight: "400" }}>
          {value}
        </Text>
      )}
      {count === undefined ? null : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontVariant: ["tabular-nums"] }}>
          {count}
        </Text>
      )}
      {trailingIcon === undefined || onClear ? null : <Icon name={trailingIcon} size={14} color={color} />}
    </Pressable>
  );
  if (!onClear) return pill;
  // Beside the pill instead of inside it, because screen readers cannot reach a button within a button.
  return (
    <View>
      {pill}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={clearLabel}
        hitSlop={{ top: 8, bottom: 8, right: 3 }}
        onPress={onClear}
        style={({ pressed }) => ({
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          width: CHIP_CLEAR_WIDTH,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.5 : 1,
        })}
      >
        <Icon name="X" size={14} color={color} />
      </Pressable>
    </View>
  );
}

export interface SegmentOption<Value extends string> {
  value: Value;
  label: string;
  icon?: IconSource;
}

export function SegmentedControl<Value extends string>({
  theme,
  label,
  value,
  options,
  onChange,
}: {
  theme: PluginTheme;
  label: string;
  value: Value;
  options: readonly SegmentOption<Value>[];
  onChange: (value: Value) => void;
}) {
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={label}
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        maxWidth: "100%",
        padding: 2,
        borderRadius: 999,
        backgroundColor: theme.colors.surface2,
      }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const color = selected ? theme.colors.foreground : theme.colors.foregroundMuted;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityLabel={option.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{
              flexShrink: 1,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minHeight: 28,
              paddingHorizontal: 12,
              paddingVertical: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: selected ? theme.colors.border : "transparent",
              backgroundColor: selected ? extraColors(theme).segmentThumb : "transparent",
            }}
          >
            {option.icon === undefined ? null : <Glyph icon={option.icon} size={14} color={color} />}
            <Text numberOfLines={1} style={{ flexShrink: 1, color, fontSize: sizes(theme).sm, fontWeight: "400" }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One choice of a list. Put the rows in a `ListBox`. */
export function RadioRow({
  theme,
  title,
  detail,
  leading,
  selected,
  divider = false,
  onPress,
}: {
  theme: PluginTheme;
  title: string;
  detail?: string;
  leading?: ReactNode;
  selected: boolean;
  divider?: boolean;
  onPress: () => void;
}) {
  const sz = sizes(theme);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderTopWidth: divider ? 1 : 0,
        borderTopColor: theme.colors.border,
        backgroundColor: selected || hovered ? theme.colors.surface2 : "transparent",
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View
        accessible={false}
        style={{
          width: 16,
          height: 16,
          borderRadius: 8,
          borderWidth: 1,
          alignItems: "center",
          justifyContent: "center",
          borderColor: selected ? theme.colors.accent : theme.colors.foregroundMuted,
          backgroundColor: selected ? theme.colors.accent : "transparent",
        }}
      >
        {selected ? <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: theme.colors.accentForeground }} /> : null}
      </View>
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text
          numberOfLines={1}
          style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.base * 1.4 }}
        >
          {title}
        </Text>
        {detail ? (
          <Text
            numberOfLines={1}
            style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: sz.sm * 1.4 }}
          >
            {detail}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A row that opens something. Put the rows in a `ListBox`. */
export function LinkRow({
  theme,
  role,
  accessibilityLabel,
  divider,
  onPress,
  children,
}: {
  theme: PluginTheme;
  role: "button" | "link";
  accessibilityLabel: string;
  divider: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      style={({ pressed, hovered }: PressState) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 40,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderTopWidth: divider ? 1 : 0,
        borderTopColor: theme.colors.border,
        backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}

export function ToggleRow({
  theme,
  label,
  hint,
  value,
  onChange,
}: {
  theme: PluginTheme;
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  const sz = sizes(theme);
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={hint}
      accessibilityState={{ checked: value }}
      onPress={() => onChange(!value)}
      style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 36 }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: sz.base }}>{label}</Text>
        {hint ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>{hint}</Text> : null}
      </View>
      <View
        style={{
          width: 34,
          height: 20,
          padding: 2,
          borderRadius: 10,
          alignItems: value ? "flex-end" : "flex-start",
          backgroundColor: value ? theme.colors.accent : extraColors(theme).surface3,
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: "#ffffff",
          }}
        />
      </View>
    </Pressable>
  );
}

export interface PickerOption {
  value: string;
  label: string;
  detail?: string;
  leading?: ReactNode;
}

const SEARCHABLE_FROM = 9;
const POPOVER_MAX_WIDTH = 420;
const POPOVER_MAX_HEIGHT = 400;

/** A floating card attached to `anchorRef`. It is as tall as its content, up to the room beside the anchor. */
function AnchoredPopover({
  theme,
  title,
  anchorRef,
  minWidth,
  onClose,
  children,
}: {
  theme: PluginTheme;
  title: string;
  anchorRef: RefObject<View | null>;
  minWidth: number;
  onClose: () => void;
  children: ReactNode;
}) {
  const stageRef = useRef<View>(null);
  const [placement, setPlacement] = useState<PopoverPlacement | null>(null);
  const measure = () => {
    stageRef.current?.measureInWindow((stageX, stageY, stageWidth, stageHeight) => {
      anchorRef.current?.measureInWindow((x, y, width, height) => {
        setPlacement(
          placeAnchoredPopover(
            { x, y, width, height },
            { x: stageX, y: stageY, width: stageWidth, height: stageHeight },
            { width: Math.max(minWidth, Math.min(width, POPOVER_MAX_WIDTH)), maxHeight: POPOVER_MAX_HEIGHT },
          ),
        );
      });
    });
  };
  return (
    <RNModal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      accessibilityLabel={title}
      onShow={measure}
      onRequestClose={onClose}
    >
      <View ref={stageRef} collapsable={false} onLayout={measure} style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Close ${title.toLowerCase()}`}
          onPress={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents={placement ? "auto" : "none"}
          style={{
            position: "absolute",
            left: placement?.left ?? 0,
            top: placement?.top,
            bottom: placement?.bottom,
            width: placement?.width ?? minWidth,
            maxHeight: placement?.maxHeight ?? POPOVER_MAX_HEIGHT,
            // Hidden until it is measured, so it does not flash in the corner.
            opacity: placement ? 1 : 0,
            overflow: "hidden",
            borderWidth: 1,
            borderColor: extraColors(theme).borderStrong,
            borderRadius: 12,
            backgroundColor: theme.colors.surface0,
            shadowColor: "#000000",
            shadowOpacity: theme.appearance === "light" ? 0.12 : 0.36,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 8 },
            elevation: 8,
          }}
        >
          {children}
        </View>
      </View>
    </RNModal>
  );
}

/** A list of options in a popover beside `anchorRef`, or in Paseo's bottom sheet on compact screens. */
export function PickerModal({
  theme,
  title,
  open,
  value = "",
  selectedValues,
  multi = false,
  options,
  status,
  clearValue,
  clearLabel = "Clear",
  pinSelected = !multi && (clearValue !== undefined || options.length >= SEARCHABLE_FROM),
  searchable,
  anchorRef,
  popoverWidth = 300,
  onClose,
  onChange,
  onToggle,
  onClearAll,
  onQueryChange,
}: {
  theme: PluginTheme;
  title: string;
  open: boolean;
  value?: string;
  selectedValues?: readonly string[];
  /** Multi-select mode keeps the popover open and toggles checkmarks per row. */
  multi?: boolean;
  options: readonly PickerOption[];
  /** Shown under the options, such as while more of them load. */
  status?: ReactNode;
  /** The value that means "no choice". Pressing the pinned option goes back to it. */
  clearValue?: string;
  clearLabel?: string;
  /** Shows the selected option above the others. */
  pinSelected?: boolean;
  /** Force showing the search box (for example, when server-side search is enabled). */
  searchable?: boolean;
  /** The trigger that the popover attaches to on wide screens. */
  anchorRef: RefObject<View | null>;
  /** The popover grows past this to match a wider trigger. */
  popoverWidth?: number;
  onClose: () => void;
  onChange?: (value: string) => void;
  onToggle?: (value: string) => void;
  onClearAll?: () => void;
  onQueryChange?: (query: string) => void;
}) {
  const sz = sizes(theme);
  const compact = useContext(LayoutContext);
  const [query, setQuery] = useState("");
  const updateQuery = (next: string) => {
    setQuery(next);
    onQueryChange?.(next);
  };
  const selectedSet = new Set(multi ? (selectedValues ?? []) : [value]);
  // A closed picker has nothing to list, so it skips the work of sorting and filtering its options.
  const { pinned, items } = open
    ? partitionPickerOptions(options, value, { pinSelected: !multi && pinSelected, clearValue, query })
    : { pinned: null, items: [] };
  const close = () => {
    updateQuery("");
    onClose();
  };
  const rowStyle = {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
  } as const;
  const optionText = (option: PickerOption, selected: boolean) => (
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: selected ? "500" : undefined }}>
        {option.label}
      </Text>
      {option.detail ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>{option.detail}</Text>
      ) : null}
    </View>
  );
  const optionRow = (option: PickerOption) => {
    const selected = selectedSet.has(option.value);
    return (
      <Pressable
        key={option.value}
        accessibilityRole={multi ? "checkbox" : "radio"}
        accessibilityLabel={option.label}
        accessibilityState={{ checked: selected }}
        onPress={() => {
          if (multi) {
            onToggle?.(option.value);
          } else {
            onChange?.(option.value);
            close();
          }
        }}
        style={({ pressed, hovered }: PressState) => ({
          ...rowStyle,
          borderRadius: 8,
          backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
        })}
      >
        {option.leading}
        {optionText(option, selected)}
        {selected ? <Icon name="Check" size={14} color={theme.colors.statusSuccess} /> : null}
      </Pressable>
    );
  };
  // The selected option, shown with one action: a Check when nothing clears the picker, otherwise the clear action.
  const pinnedRow = (option: PickerOption) => (
    <View style={rowStyle}>
      {option.leading}
      {optionText(option, true)}
      {clearValue === undefined ? (
        <Icon name="Check" size={14} color={theme.colors.statusSuccess} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${clearLabel} ${option.label}`}
          hitSlop={8}
          onPress={() => {
            onChange?.(clearValue);
            close();
          }}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 4, opacity: pressed ? 0.6 : 1 })}
        >
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontWeight: "500" }}>{clearLabel}</Text>
          <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      )}
    </View>
  );
  const multiClearSection =
    multi && onClearAll && (selectedValues?.length ?? 0) > 0 && query.trim() === "" ? (
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={clearLabel}
          onPress={() => {
            onClearAll();
            close();
          }}
          style={({ pressed, hovered }: PressState) => ({
            ...rowStyle,
            borderRadius: 8,
            backgroundColor: pressed || hovered ? theme.colors.surface2 : "transparent",
          })}
        >
          <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.base }}>{clearLabel}</Text>
        </Pressable>
        {items.length > 0 ? (
          <View style={{ height: 1, marginVertical: 6, backgroundColor: theme.colors.border }} />
        ) : null}
      </View>
    ) : null;
  const pinnedSection = multiClearSection ?? (pinned ? (
    <View>
      <View style={{ paddingHorizontal: 12, paddingTop: 4 }}>
        <FieldLabel theme={theme}>Selected</FieldLabel>
      </View>
      {pinnedRow(pinned)}
      {items.length > 0 ? (
        <View style={{ height: 1, marginVertical: 8, backgroundColor: theme.colors.border }} />
      ) : null}
    </View>
  ) : null);
  const long = searchable || options.length >= SEARCHABLE_FROM;
  const footer = status ? <View style={{ padding: 12 }}>{status}</View> : null;
  const searchField = (placeholder: string, autoFocus: boolean) => (
    <View style={{ justifyContent: "center" }}>
      <Field
        theme={theme}
        value={query}
        onChangeText={updateQuery}
        autoFocus={autoFocus}
        placeholder={placeholder}
        accessibilityLabel={`Search ${title.toLowerCase()}`}
        autoCapitalize="none"
        autoCorrect={false}
        style={{ paddingRight: 36 }}
      />
      {query.length > 0 ? <FieldClearButton theme={theme} onPress={() => updateQuery("")} /> : null}
    </View>
  );
  const list = (style: ViewStyle) => (
    <FlatList
      style={style}
      contentContainerStyle={{ padding: 8 }}
      keyboardShouldPersistTaps="handled"
      data={items}
      extraData={multi ? selectedValues : value}
      keyExtractor={(option) => option.value}
      ListHeaderComponent={pinnedSection}
      ListEmptyComponent={
        <View style={{ alignItems: "center", gap: 8, paddingHorizontal: 12, paddingVertical: 32 }}>
          <Muted theme={theme}>No matches</Muted>
          <Button theme={theme} inline variant="subtle" size="sm" label="Clear search" onPress={() => updateQuery("")} />
        </View>
      }
      ListFooterComponent={footer}
      renderItem={({ item }) => optionRow(item)}
    />
  );
  // The options, shared by the popover and the bottom sheet.
  const rows = (
    <>
      {pinnedSection}
      {items.map((option) => optionRow(option))}
      {footer}
    </>
  );
  // A long list starts with a search field. In the popover the list is only as tall as its rows, so it scrolls once the
  // popover reaches its maximum height. In the bottom sheet the list fills the dialog.
  const searchableList = (fill: boolean) => (
    <View style={fill ? { flex: 1, minHeight: 0 } : undefined}>
      <View style={{ padding: 8, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}>
        {searchField(fill ? "Search" : `Search ${title.toLowerCase()}…`, !fill)}
      </View>
      {list(fill ? { flex: 1, minHeight: 0 } : { flexGrow: 0, flexShrink: 1 })}
    </View>
  );
  if (!compact) {
    if (!open) return null;
    return (
      <AnchoredPopover theme={theme} title={title} anchorRef={anchorRef} minWidth={popoverWidth} onClose={close}>
        {long ? (
          searchableList(false)
        ) : (
          <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ padding: 8 }}>
            {rows}
          </ScrollView>
        )}
      </AnchoredPopover>
    );
  }
  // Paseo sizes its own scrolling body to the content, but gives a plugin's list the full dialog height.
  return (
    <Modal title={title} open={open} onOpenChange={(next) => (next ? undefined : close())}>
      {long ? (
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          {searchableList(true)}
        </Modal.Content>
      ) : (
        <Modal.Content contentContainerStyle={{ padding: 8, gap: 0 }}>{rows}</Modal.Content>
      )}
    </Modal>
  );
}

/** A filter chip that names its value and opens a list. It stands out when the value differs from `defaultValue`. */
export function FilterPicker({
  theme,
  title,
  value,
  defaultValue,
  options,
  status,
  clearable = false,
  onChange,
}: {
  theme: PluginTheme;
  title: string;
  value: string;
  defaultValue: string;
  options: readonly PickerOption[];
  status?: ReactNode;
  /** Lets the user go back to `defaultValue` from the chip and from the top of the list. */
  clearable?: boolean;
  onChange: (value: string) => void;
}) {
  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  const active = value !== defaultValue;
  return (
    <>
      <View ref={anchorRef} collapsable={false}>
        <Chip
          theme={theme}
          label={title}
          // A saved value has no name until the options load, or when Linear no longer has it.
          value={current?.label ?? "Selected"}
          selected={active}
          trailingIcon="ChevronDown"
          onPress={() => setOpen(true)}
          clearLabel={`Clear ${title.toLowerCase()} filter`}
          onClear={clearable && active ? () => onChange(defaultValue) : undefined}
        />
      </View>
      <PickerModal
        theme={theme}
        title={title}
        open={open}
        value={value}
        options={options}
        status={status}
        clearValue={clearable ? defaultValue : undefined}
        pinSelected={clearable}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        onChange={onChange}
      />
    </>
  );
}

/** A labeled form field that opens a list. */
export function SelectField({
  theme,
  label,
  value,
  options,
  onChange,
  placeholder = "Choose",
  pinSelected,
}: {
  theme: PluginTheme;
  label: string;
  value: string;
  options: readonly PickerOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  /** See `PickerModal`. By default, only long lists do this. */
  pinSelected?: boolean;
}) {
  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  const text = current?.label ?? (value || placeholder);
  return (
    <View style={{ gap: 6 }}>
      <FieldLabel theme={theme}>{label}</FieldLabel>
      <View ref={anchorRef} collapsable={false}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${text}`}
          onPress={() => setOpen(true)}
          style={({ pressed }) => ({
            ...fieldBoxStyle(theme),
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            opacity: pressed ? 0.8 : 1,
          })}
        >
          {current?.leading}
          <Text
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: current || value ? theme.colors.foreground : theme.colors.foregroundMuted,
              fontSize: sizes(theme).base,
            }}
          >
            {text}
          </Text>
          <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
        </Pressable>
      </View>
      <PickerModal
        theme={theme}
        title={label}
        open={open}
        value={value}
        options={options}
        pinSelected={pinSelected}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        onChange={onChange}
      />
    </View>
  );
}

// Issue parts

export function Avatar({ theme, name }: { theme: PluginTheme; name: string }) {
  const { sm } = sizes(theme);
  // Grows with the text, so the letters always fit.
  const size = Math.round(sm * 1.85);
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: size / 2,
        backgroundColor: extraColors(theme).surface3,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontSize: sm - 1, fontWeight: "500" }}>{initials(name)}</Text>
    </View>
  );
}

/** An icon and a word, for facts about an issue that are not labels. */
function Fact({
  theme,
  icon,
  label,
  tone = "muted",
  accessibilityLabel,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  tone?: Tone;
  accessibilityLabel?: string;
}) {
  const color = toneColor(theme, tone);
  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 5, minHeight: 20 }}
    >
      <Icon name={icon} size={13} color={color} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color, fontSize: sizes(theme).sm }}>
        {label}
      </Text>
    </View>
  );
}

export function Badge({
  theme,
  label,
  tone = "muted",
  leading,
  accessibilityLabel,
}: {
  theme: PluginTheme;
  label: string;
  tone?: Tone;
  leading?: ReactNode;
  accessibilityLabel?: string;
}) {
  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={{
        flexShrink: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        height: 20,
        borderWidth: 1,
        borderColor: tone === "muted" ? theme.colors.border : "transparent",
        backgroundColor:
          tone === "muted" ? theme.colors.surface2 : softTint(theme, toneColor(theme, tone)),
        borderRadius: 999,
        paddingHorizontal: 8,
      }}
    >
      {leading}
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, color: toneColor(theme, tone), fontSize: sizes(theme).sm }}
      >
        {label}
      </Text>
    </View>
  );
}

/** Linear's color for the state, with a shape for its type so it does not rely on color alone. */
export function StateDot({ color, type, size = 12 }: { color: string; type: IssueStateType; size?: number }) {
  const inner = isClosedState(type) ? size : type === "started" ? size - 6 : 0;
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: size / 2,
        borderWidth: 1.5,
        borderStyle: type === "triage" || type === "backlog" ? "dashed" : "solid",
        borderColor: color,
        overflow: "hidden",
        opacity: type === "canceled" || type === "duplicate" ? 0.5 : 1,
      }}
    >
      {inner === 0 ? null : (
        <View style={{ width: inner, height: inner, borderRadius: inner / 2, backgroundColor: color }} />
      )}
    </View>
  );
}

/** A value that opens a list to change it, such as the status of an issue. */
export function ValueButton({
  theme,
  name,
  value,
  leading,
  saving,
  onPress,
}: {
  theme: PluginTheme;
  /** What the value is, for screen readers. */
  name: string;
  value: string;
  leading: ReactNode;
  saving: boolean;
  onPress: () => void;
}) {
  const { hovered, reset, handlers } = useHover();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}: ${value}`}
      accessibilityHint={`Changes the ${name.toLowerCase()}`}
      accessibilityState={{ disabled: saving, busy: saving }}
      disabled={saving}
      hitSlop={8}
      onPress={() => {
        reset();
        onPress();
      }}
      {...handlers}
      style={({ pressed }) => ({
        flexShrink: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 28,
        paddingLeft: 10,
        paddingRight: 8,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: extraColors(theme).borderStrong,
        backgroundColor: hovered && !saving ? extraColors(theme).surface3 : theme.colors.surface2,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {/* The spinner takes the place of the leading node, so the pill keeps its width. */}
      <View style={{ width: 14, height: 14, alignItems: "center", justifyContent: "center" }}>
        {saving ? (
          <ActivityIndicator size="small" color={theme.colors.foregroundMuted} style={{ transform: [{ scale: 0.7 }] }} />
        ) : (
          leading
        )}
      </View>
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: sizes(theme).sm, fontWeight: "500" }}
      >
        {value}
      </Text>
      <Icon name="ChevronDown" size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

const PRIORITY_BARS: Record<number, number> = { 2: 3, 3: 2, 4: 1 };

/** Linear priorities: 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
export function PriorityBadge({
  theme,
  priority,
  label,
}: {
  theme: PluginTheme;
  priority: number;
  label: string;
}) {
  if (priority === 0) return null;
  const urgent = priority === 1;
  const color = toneColor(theme, urgent ? "danger" : priority === 2 ? "warning" : "muted");
  const filled = PRIORITY_BARS[priority] ?? 0;
  return (
    <View accessible accessibilityLabel={`Priority: ${label}`} style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
      {urgent ? (
        <Icon name="TriangleAlert" size={13} color={color} />
      ) : (
        <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 1.5, height: 11 }}>
          {[5, 8, 11].map((height, index) => (
            <View
              key={height}
              style={{
                width: 3,
                height,
                borderRadius: 1,
                backgroundColor: index < filled ? color : extraColors(theme).borderStrong,
              }}
            />
          ))}
        </View>
      )}
      <Text style={{ color, fontSize: sizes(theme).sm, fontWeight: "400" }}>{label}</Text>
    </View>
  );
}

export function LabelPills({
  theme,
  labels,
  max = Infinity,
}: {
  theme: PluginTheme;
  labels: readonly IssueLabel[];
  max?: number;
}) {
  const hidden = labels.length - max;
  return (
    <>
      {labels.slice(0, max).map((label) => (
        <View
          key={label.id}
          style={{
            flexShrink: 1,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            minHeight: 20,
            paddingHorizontal: 8,
            borderWidth: 1,
            borderColor: extraColors(theme).borderStrong,
            borderRadius: 999,
          }}
        >
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: label.color }} />
          <Text
            numberOfLines={1}
            style={{ flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: sizes(theme).sm }}
          >
            {label.name}
          </Text>
        </View>
      ))}
      {hidden > 0 ? <Muted theme={theme}>{`+${hidden}`}</Muted> : null}
    </>
  );
}

export function DueDate({
  theme,
  issue,
}: {
  theme: PluginTheme;
  issue: Pick<IssueSummary, "dueDate" | "state">;
}) {
  if (!issue.dueDate) return null;
  const text = formatDueDate(issue.dueDate);
  // A finished issue is no longer late.
  const tone = isClosedState(issue.state.type) ? "muted" : dueDateTone(issue.dueDate);
  return (
    <Fact
      theme={theme}
      icon="Calendar"
      label={text}
      tone={tone}
      accessibilityLabel={tone === "danger" ? `Overdue, was due ${text}` : `Due ${text}`}
    />
  );
}

/**
 * The issue card that the list and the board share. It reports its own ID to `onSelect`, so a parent can pass the same
 * function to every card and a memoized card skips re-rendering when the list changes.
 */
export const IssueCard = memo(function IssueCard({
  theme,
  issue,
  selected,
  showState,
  onSelect,
}: {
  theme: PluginTheme;
  issue: IssueSummary;
  selected: boolean;
  /** The board leaves the state to its column header. */
  showState: boolean;
  onSelect: (issueId: string) => void;
}) {
  const sz = sizes(theme);
  const { hovered, reset, handlers } = useHover();
  const prs = issue.linkedPrs;
  const prText = prs.length === 1 && prs[0].number !== null ? `#${prs[0].number}` : String(prs.length);
  const assignee = formatAssigneesSummary(issue.assignees);
  const cardId = issue.cardIdentifier ?? issue.identifier;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${cardId}, ${issue.title}, ${issue.state.name}, ${assignee}`}
      accessibilityState={{ selected }}
      onPress={() => {
        reset();
        onSelect(issue.id);
      }}
      {...handlers}
      style={({ pressed }) => ({
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: selected
          ? theme.colors.accent
          : hovered
            ? extraColors(theme).borderStrong
            : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {showState ? <StateDot color={issue.state.color} type={issue.state.type} size={11} /> : null}
        <Text
          numberOfLines={1}
          style={{
            flexShrink: 1,
            color: theme.colors.foregroundMuted,
            fontSize: sz.sm,
            fontVariant: ["tabular-nums"],
          }}
        >
          {cardId}
        </Text>
        <PriorityBadge theme={theme} priority={issue.priority} label={issue.priorityLabel} />
        <View style={{ flex: 1 }} />
        <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>
          {formatRelativeTime(issue.updatedAt)}
        </Text>
      </View>
      <Text
        numberOfLines={showState ? 2 : 3}
        style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.base * 1.4, fontWeight: "500" }}
      >
        {issue.title}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12, paddingTop: 2 }}>
        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            columnGap: 8,
            rowGap: 6,
          }}
        >
          {prs.length > 0 ? <Fact theme={theme} icon="GitPullRequest" label={prText} /> : null}
          {issue.period ? (
            <Fact
              theme={theme}
              icon={issue.provider === "github" ? "Milestone" : "Repeat"}
              label={issue.period.label}
            />
          ) : null}
          <DueDate theme={theme} issue={issue} />
          <LabelPills theme={theme} labels={issue.labels} max={3} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 150, minHeight: 20 }}>
          {issue.assignees[0] ? <Avatar theme={theme} name={issue.assignees[0].displayName} /> : null}
          <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: sz.sm }}>
            {assignee}
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

export function StatusTabStrip({
  theme,
  tabs,
  active,
  onChange,
}: {
  theme: PluginTheme;
  tabs: readonly StatusTab[];
  active: string | null;
  onChange: (stateName: string | null) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
      contentContainerStyle={{ gap: 4, paddingHorizontal: 16, paddingVertical: 10 }}
    >
      {tabs.map((tab) => (
        <Chip
          key={tab.stateName ?? "all"}
          theme={theme}
          quiet
          role="tab"
          label={tab.label}
          count={tab.count}
          selected={tab.stateName === active}
          leading={tab.state ? <StateDot color={tab.state.color} type={tab.state.type} size={10} /> : undefined}
          onPress={() => onChange(tab.stateName)}
        />
      ))}
    </ScrollView>
  );
}
