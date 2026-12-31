import type { PluginTheme } from "@getpaseo/plugin";
import { Modal as PaseoModal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Dimensions, Pressable, Modal as RNModal, StyleSheet, View } from "react-native";
import type { FontSizes } from "./metrics.js";
import { extraColors } from "./theme.js";
import { attachEscapeListener, attachPopoverLayer } from "./web.js";

export interface PopoverAnchor {
  x: number;
  y: number;
}

/** A header button's options: a popover on desktop, a bottom sheet on compact layouts. */
export function OptionsPopover({
  title,
  anchor,
  compact,
  theme,
  fontSizes,
  onClose,
  children,
}: {
  title: string;
  /** Null while closed. */
  anchor: PopoverAnchor | null;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onClose: () => void;
  children: ReactNode;
}) {
  const open = anchor !== null;
  const [sentinel, setSentinel] = useState<unknown>(null);

  useEffect(() => {
    if (!open || compact) return;
    return attachEscapeListener(onClose);
  }, [open, compact, onClose]);

  useEffect(() => {
    if (!open || compact || !sentinel) return;
    return attachPopoverLayer(sentinel);
  }, [open, compact, sentinel]);

  if (compact) {
    return (
      <PaseoModal
        title={title}
        open={open}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <PaseoModal.Content>
          <ScrollView>{children}</ScrollView>
        </PaseoModal.Content>
      </PaseoModal>
    );
  }

  const win = Dimensions.get("window");
  const width = Math.max(296, fontSizes.base * 21);
  const maxHeight = Math.min(540, Math.max(160, win.height - 80));
  const estimatedHeight = Math.min(maxHeight, 520);
  const { x, y } = anchor ?? { x: 0, y: 0 };
  const left = Math.max(12, Math.min(x - width + 16, Math.max(12, win.width - width - 12)));
  const top = Math.max(12, Math.min(y + 18, Math.max(12, win.height - estimatedHeight - 12)));

  return (
    <RNModal transparent visible={open} animationType="none" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        {open ? <View ref={setSentinel} pointerEvents="none" style={styles.sentinel} /> : null}
        <Pressable
          onPress={(event) => event.stopPropagation?.()}
          style={[
            styles.card,
            {
              left,
              top,
              width,
              maxHeight,
              backgroundColor: theme.colors.surface1,
              borderColor: extraColors(theme).borderStrong,
            },
          ]}
        >
          <ScrollView>{children}</ScrollView>
        </Pressable>
      </Pressable>
    </RNModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  sentinel: {
    position: "absolute",
    width: 0,
    height: 0,
    borderWidth: 0,
    padding: 0,
    margin: 0,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  card: {
    position: "absolute",
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 6,
  },
});
