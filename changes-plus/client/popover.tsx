import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type RefObject, useEffect, useState } from "react";
import { Modal as NativeModal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useTouchTargets } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";
import { attachEscapeListener, attachPopoverLayer } from "./web.js";

interface Anchor {
  left: number;
  right: number;
  bottom: number;
}

const MARGIN = 12;

/** A menu below its trigger on desktop, a bottom sheet on compact layouts. */
export function Popover({
  title,
  open,
  triggerRef,
  align = "left",
  width = 300,
  compact,
  theme,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  triggerRef: RefObject<View | null>;
  align?: "left" | "right";
  width?: number;
  compact: boolean;
  theme: PluginTheme;
  onClose(): void;
  children: ReactNode;
}) {
  if (compact) {
    return (
      <Modal title={title} open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
        <Modal.Content contentContainerStyle={{ padding: 8, gap: 0 }}>{children}</Modal.Content>
      </Modal>
    );
  }
  if (!open) return null;
  return (
    <PopoverCard triggerRef={triggerRef} align={align} width={width} theme={theme} onClose={onClose}>
      {children}
    </PopoverCard>
  );
}

function PopoverCard({
  triggerRef,
  align,
  width,
  theme,
  onClose,
  children,
}: {
  triggerRef: RefObject<View | null>;
  align: "left" | "right";
  width: number;
  theme: PluginTheme;
  onClose(): void;
  children: ReactNode;
}) {
  const p = palette(theme);
  const screen = useWindowDimensions();
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [layer, setLayer] = useState<View | null>(null);

  useEffect(() => {
    triggerRef.current?.measureInWindow((x, y, w, h) => setAnchor({ left: x, right: x + w, bottom: y + h }));
  }, [triggerRef, screen.width]);
  useEffect(() => attachEscapeListener(onClose), [onClose]);
  useEffect(() => attachPopoverLayer(layer), [layer]);

  if (anchor === null) return null;
  const wanted = align === "left" ? anchor.left : anchor.right - width;
  const left = Math.max(MARGIN, Math.min(wanted, screen.width - width - MARGIN));
  const spaceBelow = screen.height - anchor.bottom - MARGIN - 4;
  const maxHeight = Math.min(480, Math.max(200, spaceBelow));
  const top = Math.min(anchor.bottom + 4, screen.height - maxHeight - MARGIN);

  return (
    <NativeModal transparent visible animationType="none" onRequestClose={onClose}>
      <View
        ref={setLayer}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width: screen.width,
          height: screen.height,
          borderWidth: 0,
          padding: 0,
          margin: 0,
          backgroundColor: "transparent",
        }}
      >
        <Pressable
          accessibilityLabel="Close menu"
          onPress={onClose}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          style={{
            position: "absolute",
            left,
            top,
            width,
            maxHeight,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: p.borderStrong,
            backgroundColor: p.surface1,
            overflow: "hidden",
          }}
        >
          <ScrollView contentContainerStyle={{ padding: 4 }}>{children}</ScrollView>
        </View>
      </View>
    </NativeModal>
  );
}

export function MenuSection({ label, theme }: { label: string; theme: PluginTheme }) {
  const p = palette(theme);
  return (
    <Text
      style={{
        color: p.foregroundMuted,
        fontSize: p.fontSize.sm,
        fontWeight: "500",
        paddingHorizontal: 10,
        paddingTop: 10,
        paddingBottom: 4,
      }}
    >
      {label}
    </Text>
  );
}

export function MenuItem({
  icon,
  label,
  hint,
  selected,
  tone = "default",
  disabled = false,
  onPress,
  theme,
}: {
  icon?: string;
  label: string;
  hint?: string;
  /** Leave out for plain actions; choices keep room for the check mark. */
  selected?: boolean;
  tone?: "default" | "danger";
  disabled?: boolean;
  onPress(): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const color = tone === "danger" ? p.statusDanger : p.foreground;
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: touch ? 48 : 32,
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 6,
        backgroundColor: selected || pressed ? p.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon === undefined ? null : <Icon name={icon} size={14} color={tone === "danger" ? color : p.foregroundMuted} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color, fontSize: p.fontSize.base }}>
          {label}
        </Text>
        {hint === undefined ? null : (
          <Text numberOfLines={1} style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
            {hint}
          </Text>
        )}
      </View>
      {selected ? <Icon name="Check" size={14} color={p.foreground} /> : null}
    </Pressable>
  );
}
