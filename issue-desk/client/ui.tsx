import type { PluginHostProps } from "@getpaseo/plugin/client";
import { FlatList, Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useState } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import type { IssueLabel, IssueStateType, IssueSummary } from "../shared/types.js";
import {
  cycleLabel,
  dueDateTone,
  formatDueDate,
  formatRelativeTime,
  isClosedState,
  type StatusTab,
  type Tone,
} from "./helpers.js";

export type PluginTheme = PluginHostProps["theme"];

export function sizes(theme: PluginTheme) {
  return {
    xs: Math.max(11, (theme.fontSize?.sm ?? 13) - 1),
    sm: theme.fontSize?.sm ?? 13,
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

/** The box of an input. A View takes only these, so text styles stay out of it. */
function fieldBoxStyle(theme: PluginTheme) {
  return {
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface0,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
  };
}

/** A TextInput: the box plus its text. */
export function fieldStyle(theme: PluginTheme) {
  return {
    ...fieldBoxStyle(theme),
    color: theme.colors.foreground,
    fontSize: sizes(theme).base,
  };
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
  /** Position in a sequence, such as "01" in the launch form. */
  step?: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  const sz = sizes(theme);
  return (
    <View
      style={{
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        borderRadius: 12,
        padding: 16,
        gap: 12,
      }}
    >
      {title === undefined ? null : (
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8, minHeight: 24 }}>
          {step === undefined ? null : (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs, fontVariant: ["tabular-nums"] }}>
              {step}
            </Text>
          )}
          <Text
            accessibilityRole="header"
            style={{ flexGrow: 1, color: theme.colors.foreground, fontSize: sz.base, fontWeight: "600" }}
          >
            {title}
          </Text>
          {trailing}
        </View>
      )}
      {children}
    </View>
  );
}

export function Muted({ theme, children }: { theme: PluginTheme; children: string }) {
  const sz = sizes(theme);
  return (
    <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, lineHeight: sz.sm * 1.45 }}>{children}</Text>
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
      <Icon name={icon} size={24} color={theme.colors.foregroundMuted} />
      <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "600", textAlign: "center" }}>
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
        gap: 10,
        borderWidth: 1,
        borderColor: toneColor(theme, tone),
        backgroundColor: theme.colors.surface1,
        borderRadius: 10,
        paddingHorizontal: 14,
        paddingVertical: 10,
      }}
    >
      <Icon name="TriangleAlert" size={16} color={toneColor(theme, tone)} />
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
  size?: "sm" | "md";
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
    danger: theme.colors.statusDanger,
  }[variant];
  const blocked = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: blocked, busy: loading }}
      disabled={blocked}
      onPress={onPress}
      style={({ pressed }) => ({
        flexGrow: grow ? 1 : 0,
        alignSelf: grow || inline ? "auto" : "flex-start",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        paddingHorizontal: small ? 10 : 14,
        paddingVertical: small ? 5 : 8,
        borderRadius: small ? 7 : 8,
        borderWidth: 1,
        borderColor:
          variant === "danger"
            ? theme.colors.statusDanger
            : variant === "secondary"
              ? theme.colors.border
              : "transparent",
        backgroundColor:
          variant === "primary"
            ? theme.colors.accent
            : variant === "secondary"
              ? theme.colors.surface2
              : "transparent",
        opacity: blocked ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      {loading ? (
        <ActivityIndicator size="small" color={color} />
      ) : icon === undefined ? null : (
        <Icon name={icon} size={small ? 13 : 15} color={color} />
      )}
      <Text style={{ color, fontSize: small ? sz.xs : sz.sm, fontWeight: "500" }}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({
  theme,
  icon,
  label,
  onPress,
  disabled = false,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={6}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 8,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
        opacity: disabled ? 0.45 : 1,
      })}
    >
      <Icon name={icon} size={16} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

/** A selectable pill. `icon` can be any node, such as a state dot. */
export function Chip({
  theme,
  label,
  selected = false,
  onPress,
  leading,
  trailingIcon,
  count,
  role = "button",
}: {
  theme: PluginTheme;
  label: string;
  selected?: boolean;
  onPress: () => void;
  leading?: ReactNode;
  trailingIcon?: string;
  count?: number;
  role?: "button" | "tab" | "checkbox";
}) {
  const sz = sizes(theme);
  const color = selected ? theme.colors.foreground : theme.colors.foregroundMuted;
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      accessibilityState={role === "checkbox" ? { checked: selected } : { selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface1,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {leading}
      <Text numberOfLines={1} style={{ maxWidth: 200, color, fontSize: sz.sm, fontWeight: "500" }}>
        {label}
      </Text>
      {count === undefined ? null : (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs, fontVariant: ["tabular-nums"] }}>
          {count}
        </Text>
      )}
      {trailingIcon === undefined ? null : <Icon name={trailingIcon} size={13} color={color} />}
    </Pressable>
  );
}

export interface SegmentOption<Value extends string> {
  value: Value;
  label: string;
  icon?: string;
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
        gap: 2,
        padding: 2,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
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
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 11,
              paddingVertical: 5,
              borderRadius: 7,
              backgroundColor: selected ? theme.colors.surface2 : "transparent",
            }}
          >
            {option.icon === undefined ? null : <Icon name={option.icon} size={14} color={color} />}
            <Text style={{ color, fontSize: sizes(theme).sm, fontWeight: "500" }}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** One choice in a vertical radio list. */
export function OptionRow({
  theme,
  title,
  detail,
  leading,
  trailing,
  selected,
  onPress,
}: {
  theme: PluginTheme;
  title: string;
  detail?: string;
  leading?: ReactNode;
  trailing?: ReactNode;
  selected: boolean;
  onPress: () => void;
}) {
  const sz = sizes(theme);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderRadius: 9,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected ? theme.colors.surface2 : theme.colors.surface0,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      {leading}
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={1} style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>
          {title}
        </Text>
        {detail ? (
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing}
      {selected ? <Icon name="Check" size={15} color={theme.colors.accent} /> : null}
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
        <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "500" }}>{label}</Text>
        {hint ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>{hint}</Text> : null}
      </View>
      <View
        style={{
          width: 36,
          height: 20,
          padding: 2,
          borderRadius: 10,
          alignItems: value ? "flex-end" : "flex-start",
          backgroundColor: value ? theme.colors.accent : theme.colors.border,
        }}
      >
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: value ? theme.colors.accentForeground : theme.colors.foregroundMuted,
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

/** The option list behind `FilterPicker` and `SelectField`, in Paseo's dialog or bottom sheet. */
function PickerModal({
  theme,
  title,
  open,
  value,
  options,
  onClose,
  onChange,
}: {
  theme: PluginTheme;
  title: string;
  open: boolean;
  value: string;
  options: readonly PickerOption[];
  onClose: () => void;
  onChange: (value: string) => void;
}) {
  const sz = sizes(theme);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const visible = needle
    ? options.filter((option) => `${option.label} ${option.detail ?? ""}`.toLowerCase().includes(needle))
    : options;
  const close = () => {
    setQuery("");
    onClose();
  };
  const row = (option: PickerOption) => {
    const selected = option.value === value;
    return (
      <Pressable
        key={option.value}
        accessibilityRole="radio"
        accessibilityLabel={option.label}
        accessibilityState={{ checked: selected }}
        onPress={() => {
          onChange(option.value);
          close();
        }}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          minHeight: 40,
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderRadius: 8,
          backgroundColor: selected || pressed ? theme.colors.surface2 : "transparent",
        })}
      >
        {option.leading}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: theme.colors.foreground, fontSize: sz.base }}>{option.label}</Text>
          {option.detail ? (
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>{option.detail}</Text>
          ) : null}
        </View>
        {selected ? <Icon name="Check" size={16} color={theme.colors.accent} /> : null}
      </Pressable>
    );
  };
  // Paseo sizes its own scrolling body to the content, but gives a plugin's list the full dialog height.
  const long = options.length >= SEARCHABLE_FROM;
  return (
    <Modal title={title} open={open} onOpenChange={(next) => (next ? undefined : close())}>
      {long ? (
        <Modal.Content scrollable={false} contentContainerStyle={{ padding: 0, gap: 0 }}>
          <View style={{ flex: 1, minHeight: 0 }}>
            <View style={{ paddingHorizontal: 16, paddingBottom: 8, paddingTop: 12 }}>
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder="Search"
                placeholderTextColor={theme.colors.foregroundMuted}
                accessibilityLabel={`Search ${title.toLowerCase()}`}
                autoCapitalize="none"
                autoCorrect={false}
                style={fieldStyle(theme)}
              />
            </View>
            <FlatList
              style={{ flex: 1, minHeight: 0 }}
              contentContainerStyle={{ padding: 8 }}
              keyboardShouldPersistTaps="handled"
              data={visible}
              extraData={value}
              keyExtractor={(option) => option.value}
              ListEmptyComponent={
                <View style={{ padding: 12 }}>
                  <Muted theme={theme}>Nothing matches your search.</Muted>
                </View>
              }
              renderItem={({ item }) => row(item)}
            />
          </View>
        </Modal.Content>
      ) : (
        <Modal.Content contentContainerStyle={{ padding: 8, gap: 0 }}>{options.map(row)}</Modal.Content>
      )}
    </Modal>
  );
}

/** A filter chip that opens a list. It highlights and names its value when that differs from `defaultValue`. */
export function FilterPicker({
  theme,
  title,
  value,
  defaultValue,
  showDefault = false,
  options,
  onChange,
}: {
  theme: PluginTheme;
  title: string;
  value: string;
  defaultValue: string;
  /** Names the value even when it is the default. */
  showDefault?: boolean;
  options: readonly PickerOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  const active = value !== defaultValue;
  return (
    <>
      <Chip
        theme={theme}
        label={(active || showDefault) && current ? `${title}: ${current.label}` : title}
        selected={active}
        trailingIcon="ChevronDown"
        onPress={() => setOpen(true)}
      />
      <PickerModal
        theme={theme}
        title={title}
        open={open}
        value={value}
        options={options}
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
}: {
  theme: PluginTheme;
  label: string;
  value: string;
  options: readonly PickerOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((option) => option.value === value);
  const text = current?.label ?? (value || placeholder);
  return (
    <View style={{ gap: 6 }}>
      <FieldLabel theme={theme}>{label}</FieldLabel>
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
        <Icon name="ChevronDown" size={15} color={theme.colors.foregroundMuted} />
      </Pressable>
      <PickerModal
        theme={theme}
        title={label}
        open={open}
        value={value}
        options={options}
        onClose={() => setOpen(false)}
        onChange={onChange}
      />
    </View>
  );
}

// Issue parts

export function Badge({
  theme,
  label,
  tone = "muted",
  leading,
}: {
  theme: PluginTheme;
  label: string;
  tone?: Tone;
  leading?: ReactNode;
}) {
  return (
    <View
      style={{
        flexShrink: 1,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        borderWidth: 1,
        borderColor: tone === "muted" ? theme.colors.border : toneColor(theme, tone),
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      {leading}
      <Text
        numberOfLines={1}
        style={{ flexShrink: 1, color: toneColor(theme, tone), fontSize: sizes(theme).xs, fontWeight: "500" }}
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

export function StatePill({
  theme,
  state,
}: {
  theme: PluginTheme;
  state: { name: string; color: string; type: IssueStateType };
}) {
  return (
    <Badge theme={theme} label={state.name} leading={<StateDot color={state.color} type={state.type} size={10} />} />
  );
}

const PRIORITY_BARS: Record<number, number> = { 2: 3, 3: 2, 4: 1 };

/** Linear priorities: 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
export function PriorityBadge({
  theme,
  priority,
  label,
  iconOnly = false,
}: {
  theme: PluginTheme;
  priority: number;
  label: string;
  iconOnly?: boolean;
}) {
  if (priority === 0) return null;
  const urgent = priority === 1;
  const color = urgent ? theme.colors.statusDanger : theme.colors.foregroundMuted;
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
                backgroundColor: index < filled ? color : theme.colors.border,
              }}
            />
          ))}
        </View>
      )}
      {iconOnly ? null : (
        <Text style={{ color, fontSize: sizes(theme).xs, fontWeight: urgent ? "600" : "400" }}>{label}</Text>
      )}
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
        <Badge
          key={label.id}
          theme={theme}
          label={label.name}
          leading={<View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: label.color }} />}
        />
      ))}
      {hidden > 0 ? <Badge theme={theme} label={`+${hidden}`} /> : null}
    </>
  );
}

function MetaText({
  theme,
  icon,
  text,
  label,
  tone = "muted",
}: {
  theme: PluginTheme;
  icon?: string;
  text: string;
  label?: string;
  tone?: Tone;
}) {
  const color = toneColor(theme, tone);
  return (
    <View
      accessible
      accessibilityLabel={label ?? text}
      style={{ flexShrink: 1, flexDirection: "row", alignItems: "center", gap: 4 }}
    >
      {icon === undefined ? null : <Icon name={icon} size={12} color={color} />}
      <Text numberOfLines={1} style={{ flexShrink: 1, color, fontSize: sizes(theme).xs }}>
        {text}
      </Text>
    </View>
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
    <MetaText
      theme={theme}
      icon="Calendar"
      text={text}
      label={tone === "danger" ? `Overdue, was due ${text}` : `Due ${text}`}
      tone={tone}
    />
  );
}

/** The issue card that the list and the board share. */
export function IssueCard({
  theme,
  issue,
  selected,
  showState,
  onPress,
}: {
  theme: PluginTheme;
  issue: IssueSummary;
  selected: boolean;
  /** The board leaves the state to its column header. */
  showState: boolean;
  onPress: () => void;
}) {
  const sz = sizes(theme);
  const prs = issue.linkedPrs;
  const prText = prs.length === 1 && prs[0].number !== null ? `#${prs[0].number}` : String(prs.length);
  const hasTags = issue.cycle !== null || issue.labels.length > 0;
  const tags = (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
      {issue.cycle ? <Badge theme={theme} label={cycleLabel(issue.cycle)} /> : null}
      <LabelPills theme={theme} labels={issue.labels} max={3} />
    </View>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${issue.identifier}, ${issue.title}, ${issue.state.name}`}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        gap: 8,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: selected ? theme.colors.accent : theme.colors.border,
        backgroundColor: selected || pressed ? theme.colors.surface2 : theme.colors.surface1,
      })}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {showState ? <StateDot color={issue.state.color} type={issue.state.type} /> : null}
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs, fontVariant: ["tabular-nums"] }}>
          {issue.identifier}
        </Text>
        <PriorityBadge theme={theme} priority={issue.priority} label={issue.priorityLabel} iconOnly={!showState} />
        <View style={{ flex: 1 }} />
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>
          {formatRelativeTime(issue.updatedAt)}
        </Text>
      </View>
      <Text
        numberOfLines={showState ? 2 : 3}
        style={{ color: theme.colors.foreground, fontSize: sz.base, lineHeight: sz.base * 1.4, fontWeight: "500" }}
      >
        {issue.title}
      </Text>
      {/* The wide list has room for one line. Narrow board columns read better with tags above the people. */}
      <View style={showState ? { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 12, rowGap: 6 } : { gap: 8 }}>
        {hasTags && !showState ? tags : null}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 20 }}>
          <MetaText
            theme={theme}
            icon="CircleUser"
            text={issue.assignee?.displayName ?? "Unassigned"}
            label={issue.assignee ? `Assigned to ${issue.assignee.displayName}` : "Unassigned"}
          />
          {prs.length > 0 ? (
            <MetaText
              theme={theme}
              icon="GitPullRequest"
              text={prText}
              label={`${prs.length} linked pull ${prs.length === 1 ? "request" : "requests"}`}
            />
          ) : null}
          <DueDate theme={theme} issue={issue} />
        </View>
        {hasTags && showState ? tags : null}
      </View>
    </Pressable>
  );
}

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
      contentContainerStyle={{ gap: 6, paddingHorizontal: 16, paddingVertical: 10 }}
    >
      {tabs.map((tab) => (
        <Chip
          key={tab.stateName ?? "all"}
          theme={theme}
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
