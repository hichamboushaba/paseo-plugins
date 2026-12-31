import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal as PaseoModal, ProjectIcon, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import type { GroupColor } from "../shared/layout.js";
import { Button } from "./button.js";
import { GroupEditorBody, type GroupEditorValue } from "./group-editor.js";
import type { ArchiveDecision } from "./menu-items.js";
import type { FontSizes } from "./metrics.js";
import type { RemoveProjectInfo } from "./model/project-ops.js";
import type { Thread, Workspace } from "./model/types.js";
import { extraColors } from "./theme.js";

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
            backgroundColor: theme.colors.surface2,
            borderColor: extraColors(theme).borderStrong,
            fontSize: fontSizes.base,
          },
        ]}
      />
      <View style={styles.actions}>
        <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" />
        <Button
          label={submitLabel}
          onPress={handleSubmit}
          theme={theme}
          fontSizes={fontSizes}
          variant="primary"
          disabled={!canSubmit}
        />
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
        <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" />
        <Button label="Delete" onPress={onConfirm} theme={theme} fontSizes={fontSizes} variant="danger" />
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
          <Button label="Archive thread only" onPress={onArchiveThreadOnly} theme={theme} fontSizes={fontSizes} variant="secondary" />
          <Button label="Archive thread and workspace" onPress={onArchiveThreadAndWorkspace} theme={theme} fontSizes={fontSizes} variant="danger" />
          <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" />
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
        <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" />
        <Button label="Archive" onPress={onArchiveThreadOnly} theme={theme} fontSizes={fontSizes} variant="danger" />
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
        <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" />
        <Button label="Archive workspace" onPress={onConfirm} theme={theme} fontSizes={fontSizes} variant="danger" />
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
        <Button label="Cancel" onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" />
        <Button label="Archive anyway" onPress={onConfirm} theme={theme} fontSizes={fontSizes} variant="danger" />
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
      <Text style={[styles.message, { color: theme.colors.foregroundMuted, fontSize: fontSizes.base }]}>
        {countsLine}
      </Text>
      <Text style={[styles.message, { color: theme.colors.foregroundMuted, fontSize: fontSizes.base }]}>
        {diskLine}
      </Text>
      {refusalLine ? (
        <Text style={[styles.message, { color: theme.colors.statusWarning, fontSize: fontSizes.base }]}>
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
            <Text style={[styles.hostPillText, { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }]}>
              On: {hostEntries.join(", ")}
            </Text>
          </View>
        </View>
      ) : null}
      {info.blockedHosts.length > 0 ? (
        <Text style={[styles.message, { color: theme.colors.statusWarning, fontSize: fontSizes.base }]}>
          Paseo can't remove the last project on {info.blockedHosts.join(", ")} from here. Use Settings, then Projects.
        </Text>
      ) : null}
      {compact ? (
        <View style={styles.stackedActions}>
          <Button label="Remove project" onPress={onConfirm} theme={theme} fontSizes={fontSizes} variant="danger" disabled={!info.canRemove} touch />
          {onHideInstead ? (
            <Button label="Hide instead" onPress={onHideInstead} theme={theme} fontSizes={fontSizes} variant="secondary" touch />
          ) : null}
          <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" touch />
        </View>
      ) : (
        <View style={styles.splitActions}>
          {onHideInstead ? (
            <Button label="Hide instead" onPress={onHideInstead} theme={theme} fontSizes={fontSizes} variant="secondary" touch={false} />
          ) : (
            <View />
          )}
          <View style={styles.actions}>
            <Button label={cancelLabel} onPress={onCancel} theme={theme} fontSizes={fontSizes} variant="ghost" touch={false} />
            <Button label="Remove project" onPress={onConfirm} theme={theme} fontSizes={fontSizes} variant="danger" disabled={!info.canRemove} touch={false} />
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
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: Platform.OS === "web" ? 32 : 44,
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
    borderRadius: 999,
    borderWidth: 1,
  },
  hostPillText: {
    lineHeight: 16,
  },
  stackedActions: {
    gap: 8,
  },
});
