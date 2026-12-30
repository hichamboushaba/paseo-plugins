import type { PluginTheme } from "@getpaseo/plugin";
import type { ProjectRef } from "@getpaseo/plugin/client";
import { Icon, Modal as PaseoModal, ProjectIcon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import {
  Dimensions,
  Platform,
  Pressable,
  Modal as RNModal,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { GroupColor } from "../shared/layout.js";
import {
  ArchiveThreadBody,
  ArchiveWorkspaceBody,
  DeleteGroupBody,
  NamePromptBody,
  RemoveProjectBody,
  type ArchivePromptDecision,
} from "./dialogs.js";
import { GroupEditorBody, type GroupEditorValue } from "./group-editor.js";
import type { GetMenuItemsOptions, MenuItem } from "./menu-items.js";
import { getMenuItems } from "./menu-items.js";
import { ROW_BORDER_RADIUS, type FontSizes } from "./metrics.js";
import type { RemoveProjectInfo } from "./model/project-ops.js";
import type { Project, Row, Thread, Workspace } from "./model/types.js";
import { attachEscapeListener, attachPopoverLayer } from "./web.js";

const MENU_WIDTH = 220;
const MENU_MARGIN = 8;
const MENU_ITEM_HEIGHT = 30;
const MENU_HEADER_HEIGHT = 28;
const MENU_VERTICAL_PADDING = 10;

type SheetPage =
  | "menu"
  | "move_to_group"
  | "rename"
  | "new_group"
  | "edit_group"
  | "delete_group"
  | "archive_thread"
  | "archive_workspace"
  | "remove_project";

export interface MenuState {
  rowKey: string;
  x: number;
  y: number;
}

export interface RowMenuProps {
  menu: MenuState | null;
  row: Row | null;
  rowLabel: string;
  menuOptions: GetMenuItemsOptions;
  compact: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onClose: () => void;
  onStartInlineRename: (rowKey: string, renameTarget?: "thread" | "workspace") => void;
  onCommitThreadRename: (thread: Thread, title: string) => void;
  onCommitWorkspaceRename: (workspace: Workspace, title: string) => void;
  onCommitProjectRename: (placements: readonly Project[], name: string) => void;
  onCommitGroupRename: (groupId: string, name: string) => void;
  onCommitGroupEdit: (groupId: string, value: GroupEditorValue) => void;
  onCopyBranch: (branch: string) => void;
  onCopyPath: (path: string) => void;
  onMarkThreadRead: (thread: Thread) => void;
  onMarkWorkspaceRead: (workspace: Workspace) => void;
  onMarkWorkspaceUnread: (workspace: Workspace) => void;
  onPin: (threadKey: string) => void;
  onUnpin: (threadKey: string) => void;
  onNewThread: (rowKey: string) => void;
  onMoveProjectToGroup: (placementKeys: readonly string[], groupId: string | null) => void;
  onOpenCreateGroupDialog: (movePlacements: readonly string[]) => void;
  onCreateGroupAndMove: (value: GroupEditorValue, movePlacements: readonly string[]) => void;
  onOpenEditGroupDialog: (
    groupId: string,
    name: string,
    color: GroupColor | null,
    icon: string | null,
  ) => void;
  onHideProject: (placementKeys: readonly string[]) => void;
  onOpenBulkArchive: (scope: { title: string; projectKeys?: readonly string[] }) => void;
  getGroupProjectKeys: (groupId: string) => readonly string[];
  getRemoveProjectInfo: (
    placements: readonly Project[],
    fallbackName: string,
    scope: "project" | "host",
    iconRef?: ProjectRef,
  ) => RemoveProjectInfo;
  onOpenRemoveProjectDialog: (info: RemoveProjectInfo) => void;
  onRemoveProject: (info: RemoveProjectInfo) => void;
  onOpenDeleteGroupDialog: (groupId: string, groupName: string) => void;
  onDeleteGroup: (groupId: string) => void;
  onMoveStep: (row: Row, direction: "up" | "down") => void;
  getArchiveThreadDecision: (thread: Thread, workspace: Workspace) => ArchivePromptDecision | null;
  onOpenArchiveThreadDialog: (
    thread: Thread,
    workspace: Workspace,
    threadTitle: string,
    decision: ArchivePromptDecision,
  ) => void;
  onArchiveThreadImmediate: (thread: Thread) => void;
  onArchiveThreadOnly: (thread: Thread) => void;
  onArchiveThreadAndWorkspace: (workspace: Workspace) => void;
  getWorkspaceArchiveInfo: (workspace: Workspace) => {
    threadCount: number;
    pinnedKeys: readonly string[];
  };
  onOpenArchiveWorkspaceDialog: (
    workspace: Workspace,
    workspaceName: string,
    threadCount: number,
    pinnedKeys: readonly string[],
  ) => void;
  onArchiveWorkspace: (workspace: Workspace, pinnedKeys: readonly string[]) => void;
}

function SheetBackRow({
  theme,
  fontSizes,
  onPress,
}: {
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Back"
      onPress={onPress}
      style={[styles.sheetBackRow, { borderBottomColor: theme.colors.border }]}
    >
      <Icon name="ChevronLeft" size={16} color={theme.colors.foregroundMuted} />
      <Text
        style={{
          color: theme.colors.foregroundMuted,
          fontSize: fontSizes.sm,
          fontWeight: "500",
        }}
      >
        Back
      </Text>
    </Pressable>
  );
}

function PopoverItemRow({
  item,
  theme,
  fontSizes,
  onPress,
}: {
  item: MenuItem;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const textColor = item.disabled
    ? theme.colors.foregroundMuted
    : item.danger
      ? theme.colors.statusDanger
      : theme.colors.foreground;
  const iconColor = item.disabled
    ? theme.colors.foregroundMuted
    : item.danger
      ? theme.colors.statusDanger
      : theme.colors.foregroundMuted;

  return (
    <Pressable
      accessibilityRole="menuitem"
      accessibilityState={{ disabled: Boolean(item.disabled) }}
      disabled={item.disabled}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[
        styles.popoverItem,
        hovered && !item.disabled ? { backgroundColor: theme.colors.surface1 } : undefined,
        item.disabled ? styles.disabledItem : undefined,
      ]}
    >
      <Icon name={item.icon} size={14} color={iconColor} />
      <Text
        numberOfLines={1}
        style={[
          styles.itemText,
          { color: textColor, fontSize: fontSizes.md },
        ]}
      >
        {item.label}
      </Text>
      {item.children ? (
        <Icon name="ChevronRight" size={13} color={theme.colors.foregroundMuted} />
      ) : null}
    </Pressable>
  );
}

function SheetItemRow({
  item,
  theme,
  fontSizes,
  onPress,
}: {
  item: MenuItem;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onPress: () => void;
}) {
  const textColor = item.disabled
    ? theme.colors.foregroundMuted
    : item.danger
      ? theme.colors.statusDanger
      : theme.colors.foreground;
  const iconColor = item.disabled
    ? theme.colors.foregroundMuted
    : item.danger
      ? theme.colors.statusDanger
      : theme.colors.foregroundMuted;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(item.disabled) }}
      disabled={item.disabled}
      onPress={onPress}
      style={[
        styles.sheetItem,
        item.disabled ? styles.disabledItem : undefined,
      ]}
    >
      <Icon name={item.icon} size={16} color={iconColor} />
      <Text
        numberOfLines={1}
        style={[
          styles.itemText,
          { color: textColor, fontSize: Math.round(15 * (fontSizes.base / 14)) },
        ]}
      >
        {item.label}
      </Text>
      {item.children ? (
        <Icon name="ChevronRight" size={15} color={theme.colors.foregroundMuted} />
      ) : null}
    </Pressable>
  );
}

function getSheetTitle(
  page: SheetPage,
  row: Row | null,
  rowLabel: string,
  archiveDecision: ArchivePromptDecision | null,
  capturedRenameTarget: "thread" | "workspace" | null,
): string {
  switch (page) {
    case "menu":
      return rowLabel;
    case "move_to_group":
      return "Move to group";
    case "rename":
      if (row?.kind === "group") return "Rename group";
      if (row?.kind === "project") return "Rename project";
      if (
        row?.kind === "workspace" ||
        capturedRenameTarget === "workspace" ||
        (capturedRenameTarget === null &&
          row?.kind === "thread" &&
          row.renameTarget === "workspace")
      ) {
        return "Rename workspace";
      }
      return "Rename thread";
    case "new_group":
      return "New group";
    case "edit_group":
      return "Edit group";
    case "delete_group":
      return "Delete group";
    case "archive_thread":
      return archiveDecision?.kind === "workspace_last"
        ? "Archive last thread in workspace?"
        : "Archive thread?";
    case "archive_workspace":
      return "Archive workspace?";
    case "remove_project":
      return "Remove project?";
  }
}

export function RowMenu({
  menu,
  row,
  rowLabel,
  menuOptions,
  compact,
  theme,
  fontSizes,
  onClose,
  onStartInlineRename,
  onCommitThreadRename,
  onCommitWorkspaceRename,
  onCommitProjectRename,
  onCommitGroupRename,
  onCommitGroupEdit,
  onCopyBranch,
  onCopyPath,
  onMarkThreadRead,
  onMarkWorkspaceRead,
  onMarkWorkspaceUnread,
  onPin,
  onUnpin,
  onNewThread,
  onMoveProjectToGroup,
  onOpenCreateGroupDialog,
  onCreateGroupAndMove,
  onOpenEditGroupDialog,
  onHideProject,
  onOpenBulkArchive,
  getGroupProjectKeys,
  getRemoveProjectInfo,
  onOpenRemoveProjectDialog,
  onRemoveProject,
  onOpenDeleteGroupDialog,
  onDeleteGroup,
  onMoveStep,
  getArchiveThreadDecision,
  onOpenArchiveThreadDialog,
  onArchiveThreadImmediate,
  onArchiveThreadOnly,
  onArchiveThreadAndWorkspace,
  getWorkspaceArchiveInfo,
  onOpenArchiveWorkspaceDialog,
  onArchiveWorkspace,
}: RowMenuProps) {
  const windowSize = useWindowDimensions();
  const [page, setPage] = useState<SheetPage>("menu");
  const [capturedRenameTarget, setCapturedRenameTarget] = useState<"thread" | "workspace" | null>(
    null,
  );
  const [archiveDecision, setArchiveDecision] = useState<ArchivePromptDecision | null>(null);
  const [workspaceArchiveInfo, setWorkspaceArchiveInfo] = useState<{
    threadCount: number;
    pinnedKeys: readonly string[];
  }>({ threadCount: 0, pinnedKeys: [] });
  const [removeProjectInfo, setRemoveProjectInfo] = useState<RemoveProjectInfo | null>(null);
  const [popoverNode, setPopoverNode] = useState<unknown>(null);

  const openKey = menu?.rowKey ?? null;

  useEffect(() => {
    setPage("menu");
    setCapturedRenameTarget(null);
    setArchiveDecision(null);
    setRemoveProjectInfo(null);
  }, [openKey]);

  useEffect(() => {
    if (!menu || compact) return;
    return attachEscapeListener(onClose);
  }, [menu, compact, onClose]);

  const items = row ? getMenuItems(row, menuOptions) : [];
  const desktopOpen = !compact && menu !== null && row !== null && items.length > 0;

  useEffect(() => {
    if (!desktopOpen || !popoverNode) return;
    return attachPopoverLayer(popoverNode);
  }, [desktopOpen, popoverNode]);
  const moveSubmenuItem = items.find((item) => item.id === "move_to_group" && item.children);
  const visibleItems =
    page === "move_to_group" && moveSubmenuItem?.children
      ? moveSubmenuItem.children
      : items;

  const handleSelectItem = (item: MenuItem) => {
    if (!row || item.disabled) return;

    if (item.id === "move_to_group" && item.children) {
      setPage("move_to_group");
      return;
    }

    switch (item.id) {
      case "rename": {
        const target =
          row.kind === "thread"
            ? row.renameTarget
            : row.kind === "workspace"
              ? "workspace"
              : undefined;
        if (compact) {
          setCapturedRenameTarget(target ?? null);
          setPage("rename");
        } else {
          const targetKey = row.key;
          onClose();
          setTimeout(() => onStartInlineRename(targetKey, target), 0);
        }
        return;
      }
      case "mark_read": {
        if (row.kind === "thread") {
          const thread = row.thread;
          onClose();
          onMarkThreadRead(thread);
        } else if (row.kind === "workspace") {
          const workspace = row.workspace;
          onClose();
          onMarkWorkspaceRead(workspace);
        } else {
          onClose();
        }
        return;
      }
      case "mark_unread": {
        if (row.kind === "thread" || row.kind === "workspace") {
          const workspace = row.workspace;
          onClose();
          onMarkWorkspaceUnread(workspace);
        } else {
          onClose();
        }
        return;
      }
      case "pin": {
        if (row.kind === "thread") {
          onClose();
          onPin(row.thread.key);
        }
        return;
      }
      case "unpin": {
        if (row.kind === "thread") {
          onClose();
          onUnpin(row.thread.key);
        }
        return;
      }
      case "new_thread":
      case "new_thread_in_workspace":
      case "new_thread_on_host": {
        // Close the sheet FIRST before running navigation (critical iOS rule).
        const targetKey = row.key;
        onClose();
        if (Platform.OS === "ios") {
          setTimeout(() => onNewThread(targetKey), 250);
        } else {
          onNewThread(targetKey);
        }
        return;
      }
      case "move_to_group": {
        if (row.kind === "project") {
          const placements = row.placements.map((placement) => placement.key);
          onClose();
          onMoveProjectToGroup(placements, item.groupId ?? null);
        }
        return;
      }
      case "no_group": {
        if (row.kind === "project") {
          const placements = row.placements.map((placement) => placement.key);
          onClose();
          onMoveProjectToGroup(placements, null);
        }
        return;
      }
      case "new_group": {
        if (row.kind !== "project") return;
        if (compact) {
          setPage("new_group");
        } else {
          const placements = row.placements.map((placement) => placement.key);
          onClose();
          onOpenCreateGroupDialog(placements);
        }
        return;
      }
      case "delete": {
        if (row.kind !== "group") return;
        if (compact) {
          setPage("delete_group");
        } else {
          onClose();
          onOpenDeleteGroupDialog(row.groupId, row.name);
        }
        return;
      }
      case "archive": {
        if (row.kind !== "thread") return;
        const decision = getArchiveThreadDecision(row.thread, row.workspace);
        if (decision === null) {
          onClose();
          onArchiveThreadImmediate(row.thread);
        } else if (compact) {
          setArchiveDecision(decision);
          setPage("archive_thread");
        } else {
          onClose();
          onOpenArchiveThreadDialog(row.thread, row.workspace, rowLabel, decision);
        }
        return;
      }
      case "archive_workspace": {
        if (row.kind !== "workspace") return;
        const info = getWorkspaceArchiveInfo(row.workspace);
        if (compact) {
          setWorkspaceArchiveInfo(info);
          setPage("archive_workspace");
        } else {
          onClose();
          onOpenArchiveWorkspaceDialog(row.workspace, row.name, info.threadCount, info.pinnedKeys);
        }
        return;
      }
      case "move_up": {
        onClose();
        onMoveStep(row, "up");
        return;
      }
      case "move_down": {
        onClose();
        onMoveStep(row, "down");
        return;
      }
      case "copy_branch": {
        if ((row.kind === "workspace" || row.kind === "thread") && row.workspace.branch) {
          const branch = row.workspace.branch;
          onClose();
          onCopyBranch(branch);
        } else {
          onClose();
        }
        return;
      }
      case "copy_path": {
        if (row.kind === "workspace" || row.kind === "thread") {
          const path = row.workspace.directory;
          onClose();
          onCopyPath(path);
        } else {
          onClose();
        }
        return;
      }
      case "edit_group": {
        if (row.kind !== "group") return;
        if (compact) {
          setPage("edit_group");
        } else {
          onClose();
          onOpenEditGroupDialog(row.groupId, row.name, row.color, row.icon);
        }
        return;
      }
      case "hide_project": {
        if (row.kind !== "project") return;
        const placements = row.placements.map((placement) => placement.key);
        onClose();
        onHideProject(placements);
        return;
      }
      case "bulk_archive": {
        if (row.kind !== "project" && row.kind !== "group") return;
        const scope =
          row.kind === "project"
            ? {
                title: `Bulk archive · ${row.name}`,
                projectKeys: row.placements.map((placement) => placement.key),
              }
            : {
                title: `Bulk archive · ${row.name}`,
                projectKeys: getGroupProjectKeys(row.groupId),
              };
        onClose();
        if (Platform.OS === "ios") {
          setTimeout(() => onOpenBulkArchive(scope), 250);
        } else {
          onOpenBulkArchive(scope);
        }
        return;
      }
      case "remove_project": {
        if (row.kind !== "project") return;
        const info = getRemoveProjectInfo(row.placements, row.name, "project", row.iconRef);
        if (compact) {
          setRemoveProjectInfo(info);
          setPage("remove_project");
        } else {
          onClose();
          onOpenRemoveProjectDialog(info);
        }
        return;
      }
      case "remove_project_host": {
        if (row.kind !== "host" && row.kind !== "project") return;
        const placement = row.kind === "host" ? row.placement : row.placements[0];
        if (placement === null) return;
        const info = getRemoveProjectInfo([placement], placement.name, "host", placement.ref);
        if (compact) {
          setRemoveProjectInfo(info);
          setPage("remove_project");
        } else {
          onClose();
          onOpenRemoveProjectDialog(info);
        }
        return;
      }
    }
  };

  if (!compact) {
    const win = windowSize.width > 0 ? windowSize : Dimensions.get("window");
    const rowCount = visibleItems.length + (page === "move_to_group" ? 1 : 0);
    const maxHeight = Math.max(120, win.height - MENU_MARGIN * 2);
    const estHeight = Math.min(
      maxHeight,
      MENU_HEADER_HEIGHT + rowCount * MENU_ITEM_HEIGHT + MENU_VERTICAL_PADDING,
    );
    const left = menu
      ? Math.max(MENU_MARGIN, Math.min(menu.x, Math.max(MENU_MARGIN, win.width - MENU_WIDTH - MENU_MARGIN)))
      : 0;
    const top = menu
      ? Math.max(MENU_MARGIN, Math.min(menu.y, Math.max(MENU_MARGIN, win.height - estHeight - MENU_MARGIN)))
      : 0;

    return (
      <RNModal
        visible={desktopOpen}
        transparent
        animationType="none"
        onRequestClose={onClose}
      >
        <Pressable style={styles.backdrop} onPress={onClose}>
          {desktopOpen && menu && row ? (
            <>
              <View
                ref={setPopoverNode}
                pointerEvents="none"
                style={styles.popoverSentinel}
              />
              <Pressable
              onPress={(event) => event.stopPropagation?.()}
              style={[
                styles.popoverCard,
                {
                  left,
                  top,
                  maxHeight,
                  backgroundColor: theme.colors.surface2,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              {page === "move_to_group" ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setPage("menu")}
                  style={[styles.popoverBack, { borderBottomColor: theme.colors.border }]}
                >
                  <Icon name="ChevronLeft" size={13} color={theme.colors.foregroundMuted} />
                  <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes.sm, fontWeight: "500" }}>
                    Back
                  </Text>
                </Pressable>
              ) : (
                <Text
                  numberOfLines={1}
                  style={[
                    styles.popoverHeading,
                    { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
                  ]}
                >
                  {rowLabel}
                </Text>
              )}
              <ScrollView>
                {visibleItems.map((item, index) => (
                  <View key={`${item.id}:${item.groupId ?? index}`}>
                    {item.dividerBefore && index > 0 ? (
                      <View style={[styles.popoverDivider, { backgroundColor: theme.colors.border }]} />
                    ) : null}
                    <PopoverItemRow
                      item={item}
                      theme={theme}
                      fontSizes={fontSizes}
                      onPress={() => handleSelectItem(item)}
                    />
                  </View>
                ))}
              </ScrollView>
            </Pressable>
            </>
          ) : null}
        </Pressable>
      </RNModal>
    );
  }

  return (
    <PaseoModal
      title={
        page === "remove_project" && removeProjectInfo
          ? `Remove ${removeProjectInfo.name}?`
          : getSheetTitle(page, row, rowLabel, archiveDecision, capturedRenameTarget)
      }
      icon={
        page === "remove_project" && removeProjectInfo ? (
          <ProjectIcon
            project={removeProjectInfo.iconRef}
            size={20}
            displayName={removeProjectInfo.name}
          />
        ) : undefined
      }
      open={menu !== null && row !== null && items.length > 0}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PaseoModal.Content>
        {row && page === "menu" ? (
          <View style={styles.sheetStack}>
            {items.map((item, index) => (
              <View key={`${item.id}:${item.groupId ?? index}`} style={styles.sheetItemWrap}>
                {item.dividerBefore && index > 0 ? (
                  <View style={[styles.sheetDivider, { backgroundColor: theme.colors.border }]} />
                ) : null}
                <SheetItemRow
                  item={item}
                  theme={theme}
                  fontSizes={fontSizes}
                  onPress={() => handleSelectItem(item)}
                />
              </View>
            ))}
          </View>
        ) : row && page === "move_to_group" ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            {visibleItems.map((item, index) => (
              <SheetItemRow
                key={`${item.id}:${item.groupId ?? index}`}
                item={item}
                theme={theme}
                fontSizes={fontSizes}
                onPress={() => handleSelectItem(item)}
              />
            ))}
          </View>
        ) : row &&
          page === "rename" &&
          (row.kind === "thread" ||
            row.kind === "group" ||
            row.kind === "project" ||
            row.kind === "workspace") ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            <NamePromptBody
              key={`rename:${row.key}`}
              initialValue={row.kind === "group" ? row.name : rowLabel}
              placeholder={
                row.kind === "group"
                  ? "Group name"
                  : row.kind === "project"
                    ? "Project name"
                    : row.kind === "workspace" ||
                        capturedRenameTarget === "workspace" ||
                        (capturedRenameTarget === null && row.renameTarget === "workspace")
                      ? "Workspace name"
                      : "Thread title"
              }
              label={
                row.kind === "group"
                  ? "Group name"
                  : row.kind === "project"
                    ? "Project name"
                    : row.kind === "workspace" ||
                        capturedRenameTarget === "workspace" ||
                        (capturedRenameTarget === null && row.renameTarget === "workspace")
                      ? "Workspace name"
                      : "Thread title"
              }
              submitLabel="Save"
              cancelLabel="Cancel"
              theme={theme}
              fontSizes={fontSizes}
              onSubmit={(value) => {
                onClose();
                if (row.kind === "group") {
                  onCommitGroupRename(row.groupId, value);
                } else if (row.kind === "project") {
                  onCommitProjectRename(row.placements, value);
                } else if (
                  row.kind === "workspace" ||
                  capturedRenameTarget === "workspace" ||
                  (capturedRenameTarget === null && row.renameTarget === "workspace")
                ) {
                  onCommitWorkspaceRename(row.workspace, value);
                } else {
                  onCommitThreadRename(row.thread, value);
                }
              }}
              onCancel={onClose}
            />
          </View>
        ) : row && page === "new_group" && row.kind === "project" ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            <GroupEditorBody
              key={`new_group:${row.key}`}
              initialName=""
              initialColor={null}
              initialIcon={null}
              submitLabel="Create"
              cancelLabel="Cancel"
              theme={theme}
              fontSizes={fontSizes}
              onSubmit={(value) => {
                const placements = row.placements.map((placement) => placement.key);
                onClose();
                onCreateGroupAndMove(value, placements);
              }}
              onCancel={onClose}
            />
          </View>
        ) : row && page === "edit_group" && row.kind === "group" ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            <GroupEditorBody
              key={`edit_group:${row.groupId}`}
              initialName={row.name}
              initialColor={row.color}
              initialIcon={row.icon}
              submitLabel="Save"
              cancelLabel="Cancel"
              theme={theme}
              fontSizes={fontSizes}
              onSubmit={(value) => {
                onClose();
                onCommitGroupEdit(row.groupId, value);
              }}
              onCancel={onClose}
            />
          </View>
        ) : row && page === "delete_group" && row.kind === "group" ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            <DeleteGroupBody
              groupName={row.name}
              cancelLabel="Cancel"
              theme={theme}
              fontSizes={fontSizes}
              onConfirm={() => {
                onClose();
                onDeleteGroup(row.groupId);
              }}
              onCancel={onClose}
            />
          </View>
        ) : row && page === "archive_thread" && row.kind === "thread" && archiveDecision ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            <ArchiveThreadBody
              threadTitle={rowLabel}
              workspaceName={row.workspace.title ?? row.workspace.name}
              workspaceKind={row.workspace.kind}
              decision={archiveDecision}
              cancelLabel="Cancel"
              theme={theme}
              fontSizes={fontSizes}
              onArchiveThreadOnly={() => {
                onClose();
                onArchiveThreadOnly(row.thread);
              }}
              onArchiveThreadAndWorkspace={() => {
                onClose();
                onArchiveThreadAndWorkspace(row.workspace);
              }}
              onCancel={onClose}
            />
          </View>
        ) : row && page === "archive_workspace" && row.kind === "workspace" ? (
          <View style={styles.sheetStack}>
            <SheetBackRow theme={theme} fontSizes={fontSizes} onPress={() => setPage("menu")} />
            <ArchiveWorkspaceBody
              workspaceName={row.name}
              workspaceKind={row.workspace.kind}
              threadCount={workspaceArchiveInfo.threadCount}
              cancelLabel="Cancel"
              theme={theme}
              fontSizes={fontSizes}
              onConfirm={() => {
                onClose();
                onArchiveWorkspace(row.workspace, workspaceArchiveInfo.pinnedKeys);
              }}
              onCancel={onClose}
            />
          </View>
        ) : row && page === "remove_project" && removeProjectInfo ? (
          <View style={styles.sheetStack}>
            <RemoveProjectBody
              info={removeProjectInfo}
              cancelLabel="Cancel"
              compact
              theme={theme}
              fontSizes={fontSizes}
              onConfirm={() => {
                onClose();
                onRemoveProject(removeProjectInfo);
              }}
              onHideInstead={
                removeProjectInfo.scope === "host"
                  ? undefined
                  : () => {
                      const keys = removeProjectInfo.placements.map((placement) => placement.key);
                      onClose();
                      onHideProject(keys);
                    }
              }
              onCancel={onClose}
            />
          </View>
        ) : null}
      </PaseoModal.Content>
    </PaseoModal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
  },
  popoverSentinel: {
    position: "absolute",
    width: 0,
    height: 0,
    borderWidth: 0,
    padding: 0,
    margin: 0,
    backgroundColor: "transparent",
    overflow: "hidden",
  },
  popoverCard: {
    position: "absolute",
    width: MENU_WIDTH,
    borderWidth: 1,
    borderRadius: 10,
    padding: 5,
  },
  popoverHeading: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontWeight: "600",
  },
  popoverBack: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: 2,
  },
  popoverDivider: {
    height: 1,
    marginVertical: 4,
    marginHorizontal: 8,
  },
  popoverItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    borderRadius: 6,
    minHeight: MENU_ITEM_HEIGHT,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  itemText: {
    flex: 1,
  },
  disabledItem: {
    opacity: 0.45,
  },
  sheetStack: {
    gap: 8,
  },
  sheetItemWrap: {
    gap: 8,
  },
  sheetDivider: {
    height: 1,
    marginVertical: 2,
  },
  sheetBackRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    marginBottom: 2,
  },
  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 14,
    minHeight: 46,
    borderRadius: ROW_BORDER_RADIUS + 2,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
});
