import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import type { PluginTheme } from "./parts.js";
import { extraColors } from "./theme.js";

let openKey: string | null = null;
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * A floating panel for inside-composer chips, which have no host popover to call. One panel is open at
 * a time across the plugin; tapping the backdrop or toggling the trigger closes it.
 */
export function FloatingPopover({
  popoverKey,
  theme,
  preferredWidth = 360,
  trigger,
  children,
}: {
  popoverKey: string;
  theme: PluginTheme;
  preferredWidth?: number;
  trigger: (toggle: () => void) => ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const open = useSyncExternalStore(
    subscribe,
    () => openKey === popoverKey,
    () => openKey === popoverKey,
  );
  const windowSize = useWindowDimensions();
  const close = () => {
    if (openKey !== popoverKey) return;
    openKey = null;
    emitChange();
  };
  const toggle = () => {
    openKey = open ? null : popoverKey;
    emitChange();
  };
  useEffect(
    () => () => {
      if (openKey === popoverKey) {
        openKey = null;
        emitChange();
      }
    },
    [popoverKey],
  );
  const panelWidth = Math.min(preferredWidth, windowSize.width - 16);
  const panelHeight = Math.min(520, Math.round(windowSize.height * 0.75));
  return (
    <View>
      {trigger(toggle)}
      <Modal transparent visible={open} animationType="fade" onRequestClose={close}>
        <View style={{ flex: 1, justifyContent: "flex-end", alignItems: "center", padding: 8, paddingBottom: 12 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={close}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: "rgba(0, 0, 0, 0.55)",
            }}
          />
          <View
            style={{
              width: panelWidth,
              height: panelHeight,
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: extraColors(theme).borderStrong,
              borderRadius: 12,
              overflow: "hidden",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.35)",
              shadowColor: "#000000",
              shadowOpacity: 0.35,
              shadowRadius: 24,
              shadowOffset: { width: 0, height: 12 },
              elevation: 12,
            }}
          >
            {children(close)}
          </View>
        </View>
      </Modal>
    </View>
  );
}
