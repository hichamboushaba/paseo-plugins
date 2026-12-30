import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal as PaseoModal, ProjectIcon, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { GroupColor } from "../shared/layout.js";
import { GroupEditorBody, type GroupEditorValue } from "./group-editor.js";
import type { ArchiveDecision } from "./menu-items.js";
import { ROW_BORDER_RADIUS, type FontSizes } from "./metrics.js";
import type { RemoveProjectInfo } from "./model/project-ops.js";
import type { Thread, Workspace } from "./model/types.js";
import { solidDangerColors } from "./status-indicator.js";

const IS_WEB = Platform.OS === "web";

export type ArchivePromptDecision = Exclude<ArchiveDecision, { kind: "immediate" }>;

export type DialogState =
  | { kind: "new_group"; movePlacements?: readonly string[] }
  | {
      kind: "edit_group";
      groupId: string;
      name: string;
      color: GroupColor | null;
      icon: string | null;
    }
  | { kind: "delete_group"; groupId: string; groupName: string }
  | {
      kind: "archive_thread";
      thread: Thread;
      workspace: Workspace;
      threadTitle: string;
      decision: ArchivePromptDecision;
    }
  | {
      kind: "archive_workspace";
      workspace: Workspace;
      workspaceName: string;
      threadCount: number;
      pinnedKeys: readonly string[];
    }
  | {
      kind: "archive_blocked";
      workspace: Workspace;
      warnings: readonly string[];
    }
  | {
      kind: "remove_project";
      info: RemoveProjectInfo;
    };

function describeArchiveConsequences(running: boolean, sameWorkspaceSubagents: number): string | null {
  const parts: string[] = [];
  if (running) {
    parts.push("This thread is running and will stop.");
  }
  if (sameWorkspaceSubagents > 0) {
    const noun = sameWorkspaceSubagents === 1 ? "subagent" : "subagents";
    parts.push(`${sameWorkspaceSubagents} ${noun} in this workspace will also be archived.`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

const WORKTREE_ARCHIVE_NOTE =
  "If the worktree has uncommitted changes, Paseo asks before deleting them. The workspace can be restored from Archived at the bottom of the sidebar.";

export function NamePromptBody({
  initialValue,
  placeholder,
  label,
  submitLabel,
  cancelLabel,
  theme,
  fontSizes,
  onSubmit,
  onCancel,
}: {
  initialValue: string;
  placeholder: string;
  label: string;
  submitLabel: string;
  cancelLabel: string;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initialValue);
  const trimmed = value.trim();
  const canSubmit = trimmed.length > 0;

  const handleSubmit = () => {
    if (!canSubmit) return;
    onSubmit(trimmed);
  };

  return (
    <View style={styles.body}>
      <TextInput
        autoFocus
        selectTextOnFocus
        value={value}
        onChangeText={setValue}
        onSubmitEditing={handleSubmit}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.foregroundMuted}
        returnKeyType="done"
        accessibilityLabel={label}
        style={[
          styles.input,
          {
            color: theme.colors.foreground,
            backgroundColor: theme.colors.surface0,
            borderColor: theme.colors.border,
            fontSize: fontSizes.md,
          },
        ]}
      />
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.button, { borderColor: theme.colors.border }]}
        >
          <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
            {cancelLabel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={handleSubmit}
          style={[
            styles.button,
            {
              backgroundColor: theme.colors.accent,
              borderColor: theme.colors.accent,
              opacity: canSubmit ? 1 : 0.45,
            },
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              {
                color: theme.colors.accentForeground,
                fontSize: fontSizes.sm,
                fontWeight: "600",
              },
            ]}
          >
            {submitLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function DeleteGroupBody({
  groupName,
  cancelLabel,
  theme,
  fontSizes,
  onConfirm,
  onCancel,
}: {
  groupName: string;
  cancelLabel: string;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <View style={styles.body}>
      <Text style={[styles.message, { color: theme.colors.foreground, fontSize: fontSizes.md }]}>
        Delete group "{groupName}"? Its projects will move back to the ungrouped list.
      </Text>
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.button, { borderColor: theme.colors.border }]}
        >
          <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
            {cancelLabel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onConfirm}
          style={[
            styles.button,
            {
              borderColor: theme.colors.statusDanger,
              backgroundColor: theme.colors.surface0,
            },
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              {
                color: theme.colors.statusDanger,
                fontSize: fontSizes.sm,
                fontWeight: "600",
              },
            ]}
          >
            Delete
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ArchiveThreadBody({
  threadTitle,
  workspaceName,
  workspaceKind,
  decision,
  cancelLabel,
  theme,
  fontSizes,
  onArchiveThreadOnly,
  onArchiveThreadAndWorkspace,
  onCancel,
}: {
  threadTitle: string;
  workspaceName: string;
  workspaceKind: Workspace["kind"];
  decision: ArchivePromptDecision;
  cancelLabel: string;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onArchiveThreadOnly: () => void;
  onArchiveThreadAndWorkspace: () => void;
  onCancel: () => void;
}) {
  const consequences = describeArchiveConsequences(
    decision.running,
    decision.sameWorkspaceSubagents,
  );

  if (decision.kind === "workspace_last") {
    return (
      <View style={styles.body}>
        <Text style={[styles.message, { color: theme.colors.foreground, fontSize: fontSizes.md }]}>
          "{threadTitle}" is the last thread in workspace "{workspaceName}".
        </Text>
        {consequences ? (
          <Text style={[styles.message, { color: theme.colors.foreground, fontSize: fontSizes.sm }]}>
            {consequences}
          </Text>
        ) : null}
        {workspaceKind === "worktree" ? (
          <Text style={[styles.note, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
            {WORKTREE_ARCHIVE_NOTE}
          </Text>
        ) : null}
        <View style={styles.stackedActions}>
          <Pressable
            accessibilityRole="button"
            onPress={onArchiveThreadOnly}
            style={[styles.fullButton, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface0 }]}
          >
            <Text style={[styles.buttonText, { color: theme.colors.foreground, fontSize: fontSizes.sm, fontWeight: "500" }]}>
              Archive thread only
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onArchiveThreadAndWorkspace}
            style={[
              styles.fullButton,
              {
                borderColor: theme.colors.statusDanger,
                backgroundColor: theme.colors.surface0,
              },
            ]}
          >
            <Text
              style={[
                styles.buttonText,
                {
                  color: theme.colors.statusDanger,
                  fontSize: fontSizes.sm,
                  fontWeight: "600",
                },
              ]}
            >
              Archive thread and workspace
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={onCancel}
            style={[styles.fullButton, { borderColor: theme.colors.border }]}
          >
            <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
              {cancelLabel}
            </Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.body}>
      <Text style={[styles.message, { color: theme.colors.foreground, fontSize: fontSizes.md }]}>
        Archive "{threadTitle}"?
      </Text>
      {consequences ? (
        <Text style={[styles.note, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
          {consequences}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.button, { borderColor: theme.colors.border }]}
        >
          <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
            {cancelLabel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onArchiveThreadOnly}
          style={[
            styles.button,
            {
              borderColor: theme.colors.statusDanger,
              backgroundColor: theme.colors.surface0,
            },
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              {
                color: theme.colors.statusDanger,
                fontSize: fontSizes.sm,
                fontWeight: "600",
              },
            ]}
          >
            Archive
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function ArchiveWorkspaceBody({
  workspaceName,
  workspaceKind,
  threadCount,
  cancelLabel,
  theme,
  fontSizes,
  onConfirm,
  onCancel,
}: {
  workspaceName: string;
  workspaceKind: Workspace["kind"];
  threadCount: number;
  cancelLabel: string;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const countLabel =
    threadCount === 0
      ? "No threads in this workspace."
      : threadCount === 1
        ? "1 thread in this workspace will be archived with it."
        : `${threadCount} threads in this workspace will be archived with it.`;

  return (
    <View style={styles.body}>
      <Text style={[styles.message, { color: theme.colors.foreground, fontSize: fontSizes.md }]}>
        Archive workspace "{workspaceName}"? {countLabel}
      </Text>
      {workspaceKind === "worktree" ? (
        <Text style={[styles.note, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
          {WORKTREE_ARCHIVE_NOTE}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.button, { borderColor: theme.colors.border }]}
        >
          <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
            {cancelLabel}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onConfirm}
          style={[
            styles.button,
            {
              borderColor: theme.colors.statusDanger,
              backgroundColor: theme.colors.surface0,
            },
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              {
                color: theme.colors.statusDanger,
                fontSize: fontSizes.sm,
                fontWeight: "600",
              },
            ]}
          >
            Archive workspace
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ArchiveBlockedBody({
  workspaceName,
  warnings,
  theme,
  fontSizes,
  onConfirm,
  onCancel,
}: {
  workspaceName: string;
  warnings: readonly string[];
  theme: PluginTheme;
  fontSizes: FontSizes;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <View style={styles.body}>
      <Text style={[styles.message, { color: theme.colors.foreground, fontSize: fontSizes.md }]}>
        If you archive "{workspaceName}" now:
      </Text>
      {warnings.map((warning, index) => (
        <Text
          key={index}
          style={[styles.message, { color: theme.colors.statusWarning, fontSize: fontSizes.md }]}
        >
          {warning}
        </Text>
      ))}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          onPress={onCancel}
          style={[styles.button, { borderColor: theme.colors.border }]}
        >
          <Text style={[styles.buttonText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
            Cancel
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={onConfirm}
          style={[
            styles.button,
            {
              borderColor: theme.colors.statusDanger,
              backgroundColor: theme.colors.surface0,
            },
          ]}
        >
          <Text
            style={[
              styles.buttonText,
              {
                color: theme.colors.statusDanger,
                fontSize: fontSizes.sm,
                fontWeight: "600",
              },
            ]}
          >
            Archive anyway
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function RemoveProjectBody({
  info,
  cancelLabel,
  compact = false,
  theme,
  fontSizes,
  onConfirm,
  onHideInstead,
  onCancel,
}: {
  info: RemoveProjectInfo;
  cancelLabel: string;
  compact?: boolean;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onConfirm: () => void;
  onHideInstead?: () => void;
  onCancel: () => void;
}) {
  const [dangerHovered, setDangerHovered] = useState(false);
  const dangerColors = solidDangerColors(theme);
  const wsNoun = info.workspaceCount === 1 ? "workspace" : "workspaces";
  const threadNoun = info.threadCount === 1 ? "thread" : "threads";
  const countsLine = `Paseo will archive ${info.workspaceCount} ${wsNoun} and ${info.threadCount} ${threadNoun} and close their terminals.`;
  const diskLine =
    info.worktreeCount > 0
      ? "Worktree folders created by Paseo will be deleted, but their branches stay. All other files stay on disk."
      : "Files stay on disk.";
  const refusalLine =
    info.runningCount > 0
      ? `Paseo won't remove the project while threads are running (${info.runningCount} now).`
      : info.worktreeCount > 0
        ? "Paseo won't remove the project if a worktree has uncommitted changes."
        : null;

  const hostEntries: string[] = [...info.onlineHosts];
  for (const host of info.offlineHosts) {
    hostEntries.push(`${host} (offline, not removed)`);
  }

  return (
    <View style={styles.body}>
      <Text style={[styles.message, { color: theme.colors.foregroundMuted, fontSize: fontSizes.md }]}>
        {countsLine}
      </Text>
      <Text style={[styles.note, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
        {diskLine}
      </Text>
      {refusalLine ? (
        <Text style={[styles.note, { color: theme.colors.statusWarning, fontSize: fontSizes.sm }]}>
          {refusalLine}
        </Text>
      ) : null}
      {hostEntries.length > 0 ? (
        <View style={styles.hostPillRow}>
          <View
            style={[
              styles.hostPill,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface0,
              },
            ]}
          >
            <Icon name="Server" size={12} color={theme.colors.foregroundMuted} />
            <Text style={[styles.hostPillText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs }]}>
              On: {hostEntries.join(", ")}
            </Text>
          </View>
        </View>
      ) : null}
      {info.blockedHosts.length > 0 ? (
        <Text style={[styles.note, { color: theme.colors.statusWarning, fontSize: fontSizes.sm }]}>
          Paseo can't remove the last project on {info.blockedHosts.join(", ")} from here. Use Settings, then Projects.
        </Text>
      ) : null}
      {compact ? (
        <View style={styles.stackedActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !info.canRemove }}
            disabled={!info.canRemove}
            onPress={onConfirm}
            style={[
              styles.fullButton,
              styles.removeDangerButton,
              {
                minHeight: 42,
                borderRadius: 10,
                backgroundColor: dangerColors.background,
                opacity: info.canRemove ? 1 : 0.45,
              },
            ]}
          >
            <Text
              style={[
                styles.buttonText,
                {
                  color: dangerColors.text,
                  fontSize: fontSizes.md,
                  fontWeight: "500",
                },
              ]}
            >
              Remove project
            </Text>
          </Pressable>
          {onHideInstead ? (
            <Pressable
              accessibilityRole="button"
              onPress={onHideInstead}
              style={[
                styles.fullButton,
                {
                  minHeight: 42,
                  borderRadius: 10,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color: theme.colors.foreground,
                    fontSize: fontSizes.md,
                    fontWeight: "500",
                  },
                ]}
              >
                Hide instead
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            onPress={onCancel}
            style={[
              styles.fullButton,
              {
                minHeight: 42,
                borderRadius: 10,
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.surface1,
              },
            ]}
          >
            <Text
              style={[
                styles.buttonText,
                {
                  color: theme.colors.foreground,
                  fontSize: fontSizes.md,
                  fontWeight: "500",
                },
              ]}
            >
              {cancelLabel}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.splitActions}>
          {onHideInstead ? (
            <Pressable
              accessibilityRole="button"
              onPress={onHideInstead}
              style={[
                styles.actionButton,
                {
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color: theme.colors.foreground,
                    fontSize: fontSizes.sm,
                    fontWeight: "500",
                  },
                ]}
              >
                Hide instead
              </Text>
            </Pressable>
          ) : (
            <View />
          )}
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              onPress={onCancel}
              style={[
                styles.actionButton,
                {
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.surface1,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color: theme.colors.foreground,
                    fontSize: fontSizes.sm,
                    fontWeight: "500",
                  },
                ]}
              >
                {cancelLabel}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !info.canRemove }}
              disabled={!info.canRemove}
              onPress={onConfirm}
              onHoverIn={IS_WEB && info.canRemove ? () => setDangerHovered(true) : undefined}
              onHoverOut={IS_WEB ? () => setDangerHovered(false) : undefined}
              style={[
                styles.actionButton,
                styles.removeDangerButton,
                {
                  backgroundColor:
                    dangerHovered && info.canRemove
                      ? dangerColors.hoverBackground
                      : dangerColors.background,
                  opacity: info.canRemove ? 1 : 0.45,
                },
              ]}
            >
              <Text
                style={[
                  styles.buttonText,
                  {
                    color: dangerColors.text,
                    fontSize: fontSizes.sm,
                    fontWeight: "500",
                  },
                ]}
              >
                Remove project
              </Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );
}

function getDialogTitle(dialog: DialogState | null): string {
  if (!dialog) return "";
  switch (dialog.kind) {
    case "new_group":
      return "New group";
    case "edit_group":
      return "Edit group";
    case "delete_group":
      return "Delete group";
    case "archive_thread":
      return dialog.decision.kind === "workspace_last"
        ? "Archive last thread in workspace?"
        : "Archive thread?";
    case "archive_workspace":
      return "Archive workspace?";
    case "archive_blocked":
      return "Archive anyway?";
    case "remove_project":
      return `Remove ${dialog.info.name}?`;
  }
}

export function DesktopDialogHost({
  dialog,
  theme,
  fontSizes,
  onClose,
  onCreateGroup,
  onEditGroup,
  onDeleteGroup,
  onArchiveThreadOnly,
  onArchiveThreadAndWorkspace,
  onArchiveWorkspace,
  onForceArchiveWorkspace,
  onRemoveProject,
  onHideInstead,
}: {
  dialog: DialogState | null;
  theme: PluginTheme;
  fontSizes: FontSizes;
  onClose: () => void;
  onCreateGroup: (value: GroupEditorValue, movePlacements?: readonly string[]) => void;
  onEditGroup: (groupId: string, value: GroupEditorValue) => void;
  onDeleteGroup: (groupId: string) => void;
  onArchiveThreadOnly: (thread: Thread) => void;
  onArchiveThreadAndWorkspace: (workspace: Workspace) => void;
  onArchiveWorkspace: (workspace: Workspace, pinnedKeys: readonly string[]) => void;
  onForceArchiveWorkspace: (workspace: Workspace) => void;
  onRemoveProject: (info: RemoveProjectInfo) => void;
  onHideInstead: (placementKeys: readonly string[]) => void;
}) {
  return (
    <PaseoModal
      title={getDialogTitle(dialog)}
      icon={
        dialog?.kind === "remove_project" ? (
          <ProjectIcon
            project={dialog.info.iconRef}
            size={20}
            displayName={dialog.info.name}
          />
        ) : undefined
      }
      open={dialog !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <PaseoModal.Content>
        {dialog?.kind === "new_group" ? (
          <GroupEditorBody
            key={`new_group:${dialog.movePlacements?.join(",") ?? ""}`}
            initialName=""
            initialColor={null}
            initialIcon={null}
            submitLabel="Create"
            cancelLabel="Cancel"
            theme={theme}
            fontSizes={fontSizes}
            onSubmit={(value) => {
              onClose();
              onCreateGroup(value, dialog.movePlacements);
            }}
            onCancel={onClose}
          />
        ) : dialog?.kind === "edit_group" ? (
          <GroupEditorBody
            key={`edit_group:${dialog.groupId}`}
            initialName={dialog.name}
            initialColor={dialog.color}
            initialIcon={dialog.icon}
            submitLabel="Save"
            cancelLabel="Cancel"
            theme={theme}
            fontSizes={fontSizes}
            onSubmit={(value) => {
              onClose();
              onEditGroup(dialog.groupId, value);
            }}
            onCancel={onClose}
          />
        ) : dialog?.kind === "delete_group" ? (
          <DeleteGroupBody
            groupName={dialog.groupName}
            cancelLabel="Cancel"
            theme={theme}
            fontSizes={fontSizes}
            onConfirm={() => {
              onClose();
              onDeleteGroup(dialog.groupId);
            }}
            onCancel={onClose}
          />
        ) : dialog?.kind === "archive_thread" ? (
          <ArchiveThreadBody
            threadTitle={dialog.threadTitle}
            workspaceName={dialog.workspace.title ?? dialog.workspace.name}
            workspaceKind={dialog.workspace.kind}
            decision={dialog.decision}
            cancelLabel="Cancel"
            theme={theme}
            fontSizes={fontSizes}
            onArchiveThreadOnly={() => {
              onClose();
              onArchiveThreadOnly(dialog.thread);
            }}
            onArchiveThreadAndWorkspace={() => {
              onClose();
              onArchiveThreadAndWorkspace(dialog.workspace);
            }}
            onCancel={onClose}
          />
        ) : dialog?.kind === "archive_workspace" ? (
          <ArchiveWorkspaceBody
            workspaceName={dialog.workspaceName}
            workspaceKind={dialog.workspace.kind}
            threadCount={dialog.threadCount}
            cancelLabel="Cancel"
            theme={theme}
            fontSizes={fontSizes}
            onConfirm={() => {
              onClose();
              onArchiveWorkspace(dialog.workspace, dialog.pinnedKeys);
            }}
            onCancel={onClose}
          />
        ) : dialog?.kind === "archive_blocked" ? (
          <ArchiveBlockedBody
            workspaceName={dialog.workspace.title ?? dialog.workspace.name}
            warnings={dialog.warnings}
            theme={theme}
            fontSizes={fontSizes}
            onConfirm={() => {
              onClose();
              onForceArchiveWorkspace(dialog.workspace);
            }}
            onCancel={onClose}
          />
        ) : dialog?.kind === "remove_project" ? (
          <RemoveProjectBody
            info={dialog.info}
            cancelLabel="Cancel"
            compact={false}
            theme={theme}
            fontSizes={fontSizes}
            onConfirm={() => {
              onClose();
              onRemoveProject(dialog.info);
            }}
            onHideInstead={
              dialog.info.scope === "host"
                ? undefined
                : () => {
                    const keys = dialog.info.placements.map((placement) => placement.key);
                    onClose();
                    onHideInstead(keys);
                  }
            }
            onCancel={onClose}
          />
        ) : null}
      </PaseoModal.Content>
    </PaseoModal>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: 12,
  },
  message: {
    lineHeight: 20,
  },
  note: {
    lineHeight: 18,
  },
  input: {
    borderWidth: 1,
    borderRadius: ROW_BORDER_RADIUS,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: 8,
  },
  splitActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
  },
  hostPillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  hostPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  hostPillText: {
    lineHeight: 16,
  },
  stackedActions: {
    gap: 8,
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
  },
  actionButton: {
    minHeight: 34,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  fullButton: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  removeDangerButton: {
    borderWidth: 0,
  },
  buttonText: {
    textAlign: "center",
  },
});
