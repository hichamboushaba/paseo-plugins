import { Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { Fragment, useEffect, useState } from "react";
import { Modal as NativeModal, Pressable, useWindowDimensions, View } from "react-native";
import type { DiffFile } from "../shared/contracts.js";
import type { FileMenuActionId, FileMenuItem } from "./models/file-actions.js";
import { MenuItem } from "./popover.js";
import { palette, type PluginTheme } from "./theme.js";
import { attachEscapeListener, attachPopoverLayer, contextMenuBackdropProps } from "./web.js";

export interface FileContextMenuTarget {
  file: DiffFile;
  x: number;
  y: number;
}

const MENU_WIDTH = 220;
const MARGIN = 8;
const ITEM_HEIGHT = 32;
const SEPARATOR_HEIGHT = 9;
const CARD_PADDING = 8;

function fileNameOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? path : path.slice(slash + 1);
}

/** Right-click context menu on desktop, bottom sheet on compact/touch layouts. */
export function FileContextMenu({
  target,
  items,
  compact,
  theme,
  onSelect,
  onClose,
}: {
  target: FileContextMenuTarget | null;
  items: readonly FileMenuItem[];
  compact: boolean;
  theme: PluginTheme;
  onSelect(action: FileMenuActionId): void;
  onClose(): void;
}) {
  const p = palette(theme);
  const content = items.map((item) => (
    <Fragment key={item.id}>
      {item.separatorBefore ? (
        <View style={{ height: 1, marginVertical: 4, marginHorizontal: 6, backgroundColor: p.border }} />
      ) : null}
      <MenuItem
        icon={item.icon}
        label={item.label}
        onPress={() => onSelect(item.id)}
        theme={theme}
      />
    </Fragment>
  ));

  if (compact) {
    return (
      <Modal
        title={target === null ? "" : fileNameOf(target.file.path)}
        open={target !== null && items.length > 0}
        onOpenChange={(next) => (next ? undefined : onClose())}
      >
        <Modal.Content contentContainerStyle={{ padding: 8, gap: 0 }}>{content}</Modal.Content>
      </Modal>
    );
  }

  if (target === null || items.length === 0) return null;
  return (
    <DesktopContextMenu
      x={target.x}
      y={target.y}
      itemCount={items.length}
      separatorCount={items.filter((item) => item.separatorBefore).length}
      theme={theme}
      onClose={onClose}
    >
      {content}
    </DesktopContextMenu>
  );
}

function DesktopContextMenu({
  x,
  y,
  itemCount,
  separatorCount,
  theme,
  onClose,
  children,
}: {
  x: number;
  y: number;
  itemCount: number;
  separatorCount: number;
  theme: PluginTheme;
  onClose(): void;
  children: React.ReactNode;
}) {
  const p = palette(theme);
  const screen = useWindowDimensions();
  const [layer, setLayer] = useState<View | null>(null);

  useEffect(() => attachEscapeListener(onClose), [onClose]);
  useEffect(() => attachPopoverLayer(layer), [layer]);

  const boxWidth = Math.min(MENU_WIDTH, Math.max(180, screen.width - MARGIN * 2));
  const maxHeight = Math.max(120, screen.height - MARGIN * 2);
  const estHeight = Math.min(
    maxHeight,
    itemCount * ITEM_HEIGHT + separatorCount * SEPARATOR_HEIGHT + CARD_PADDING,
  );
  const left = Math.max(MARGIN, Math.min(x, Math.max(MARGIN, screen.width - boxWidth - MARGIN)));
  const top = Math.max(MARGIN, Math.min(y, Math.max(MARGIN, screen.height - estHeight - MARGIN)));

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
          {...contextMenuBackdropProps(onClose)}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
        />
        <View
          {...contextMenuBackdropProps(() => {})}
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
          <ScrollView style={{ maxHeight }} contentContainerStyle={{ padding: 4 }}>
            {children}
          </ScrollView>
        </View>
      </View>
    </NativeModal>
  );
}
