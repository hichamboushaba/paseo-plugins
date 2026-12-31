import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { Modal as NativeModal, Pressable, Text, useWindowDimensions, View } from "react-native";
import { useTouchTargets } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";
import { attachEscapeListener, attachPopoverLayer, hoverProps, isTruncated } from "./web.js";

interface Anchor {
  left: number;
  right: number;
  bottom: number;
}

const MARGIN = 12;
const MAX_HEIGHT = 540;
const MAX_HEIGHT_WITH_FOOTER = 600;
const MAX_FOOTER_HEIGHT = 200;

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
  onPointerLeave,
  footer,
  onFooterEnter,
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
  /** The mouse left the whole card, footer included. */
  onPointerLeave?(): void;
  /** Pass null while it is empty: the list keeps room for it, so showing it never moves the rows. */
  footer?: ReactNode;
  onFooterEnter?(): void;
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
    <PopoverCard
      triggerRef={triggerRef}
      align={align}
      width={width}
      theme={theme}
      onClose={onClose}
      onPointerLeave={onPointerLeave}
      footer={footer}
      onFooterEnter={onFooterEnter}
    >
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
  onPointerLeave,
  footer,
  onFooterEnter,
  children,
}: {
  triggerRef: RefObject<View | null>;
  align: "left" | "right";
  width: number;
  theme: PluginTheme;
  onClose(): void;
  onPointerLeave?(): void;
  footer?: ReactNode;
  onFooterEnter?(): void;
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
  const boxWidth = Math.min(width, Math.max(200, screen.width - MARGIN * 2));
  const wanted = align === "left" ? anchor.left : anchor.right - boxWidth;
  const left = Math.max(MARGIN, Math.min(wanted, screen.width - boxWidth - MARGIN));
  const spaceBelow = screen.height - anchor.bottom - MARGIN - 4;
  const hasFooter = footer !== undefined;
  const maxHeight = Math.min(hasFooter ? MAX_HEIGHT_WITH_FOOTER : MAX_HEIGHT, Math.max(220, spaceBelow));
  const footerHeight = hasFooter ? Math.min(MAX_FOOTER_HEIGHT, Math.round(maxHeight * 0.4)) : 0;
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
          {...hoverProps(() => {}, () => onPointerLeave?.())}
          style={{
            position: "absolute",
            left,
            top,
            width: boxWidth,
            maxHeight,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: p.borderStrong,
            backgroundColor: p.surface1,
            overflow: "hidden",
          }}
        >
          <ScrollView style={{ maxHeight: maxHeight - footerHeight }} contentContainerStyle={{ padding: 4 }}>
            {children}
          </ScrollView>
          {footer ? (
            <View
              {...hoverProps(() => onFooterEnter?.(), () => {})}
              style={{
                maxHeight: footerHeight,
                borderTopWidth: 1,
                borderTopColor: p.border,
                backgroundColor: p.surface0,
              }}
            >
              {footer}
            </View>
          ) : null}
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
  labelLines = 1,
  hint,
  hintIcon,
  selected,
  highlighted = false,
  tone = "default",
  disabled = false,
  onPress,
  onHover,
  theme,
}: {
  icon?: string;
  label: string;
  labelLines?: number;
  hint?: string;
  hintIcon?: string;
  /** Leave out for plain actions; choices keep room for the check mark. */
  selected?: boolean;
  /** Keeps the hover look, for a row whose details are open elsewhere. */
  highlighted?: boolean;
  tone?: "default" | "danger";
  disabled?: boolean;
  onPress(): void;
  onHover?(labelTruncated: boolean): void;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const color = tone === "danger" ? p.statusDanger : p.foreground;
  const multiline = labelLines > 1;
  const [hovered, setHovered] = useState(false);
  const labelRef = useRef<Text | null>(null);
  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      {...hoverProps(
        () => {
          setHovered(true);
          onHover?.(isTruncated(labelRef.current));
        },
        () => setHovered(false),
      )}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: multiline ? "flex-start" : "center",
        gap: 10,
        minHeight: touch ? 48 : 32,
        paddingHorizontal: 10,
        paddingVertical: multiline ? 6 : 5,
        borderRadius: 6,
        backgroundColor: selected || highlighted || hovered || pressed ? p.surface2 : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}
    >
      {icon === undefined ? null : (
        <View style={{ paddingTop: multiline ? 3 : 0 }}>
          <Icon name={icon} size={14} color={tone === "danger" ? color : p.foregroundMuted} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: multiline ? 2 : 0 }}>
        <Text ref={labelRef} numberOfLines={labelLines} style={{ color, fontSize: p.fontSize.base, lineHeight: 19 }}>
          {label}
        </Text>
        {hint === undefined ? null : (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
              {hint}
            </Text>
            {hintIcon === undefined ? null : (
              <View style={{ flexShrink: 0 }}>
                <Icon name={hintIcon} size={14} color={p.foregroundMuted} />
              </View>
            )}
          </View>
        )}
      </View>
      {selected ? (
        <View style={{ paddingTop: multiline ? 3 : 0 }}>
          <Icon name="Check" size={14} color={p.foreground} />
        </View>
      ) : null}
    </Pressable>
  );
}
