import type { AgentPermissionRequest } from "@getpaseo/plugin";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon, Markdown, StreamedText } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { formatLines } from "../shared/anchor.js";
import {
  deleteThreadRpc,
  type DiffScope,
  type EditSummary,
  replyThreadRpc,
  type ThreadMode,
  type ThreadView,
  undoEditRpc,
  updateThreadRpc,
} from "../shared/contracts.js";
import type { ChatMessage } from "./models/chat.js";
import { type BadgeTone, InlineNotice, PillButton, SegmentedPill, StatusBadge } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { useThreadMessages } from "./use-thread-messages.js";
import { isSubmitKey } from "./web.js";

const MODE_OPTIONS = [
  { value: "ask", label: "Ask" },
  { value: "edit", label: "Edit" },
];

export interface ThreadCardProps {
  thread: ThreadView;
  startLine: number;
  endLine: number;
  movedFrom: string | null;
  editBlocked: string | null;
  mainAgentId: string | null;
  workspaceId: string;
  scopeKind: DiffScope["kind"];
  isCollapsed: boolean;
  isNarrow?: boolean;
  draft: string;
  theme: PluginTheme;
  onToggleCollapse(threadId: string): void;
  onChangeDraft(threadId: string, text: string): void;
  onOpenFullChat(thread: ThreadView): void;
  onSendToMainChat(thread: ThreadView, messages: ChatMessage[]): void;
  onNoteEditToMainChat(thread: ThreadView, filesLabel: string): void;
  onViewInUncommitted(path: string): void;
  onMutated(refreshDiff?: boolean): void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function statusMeta(thread: ThreadView, isRunning: boolean): { label: string; tone: BadgeTone } {
  if (thread.agentStatus === "needs_approval") return { label: "Approval", tone: "warning" };
  if (isRunning || thread.agentStatus === "running") return { label: "Running", tone: "info" };
  if (thread.status === "resolved") return { label: "Resolved", tone: "success" };
  return { label: "Open", tone: "neutral" };
}

function permissionSummary(permission: AgentPermissionRequest): string {
  const parts: string[] = [];
  if (permission.title) parts.push(permission.title);
  else parts.push(permission.name);
  if (permission.description) parts.push(permission.description);
  const detail = permission.detail;
  if (detail !== undefined) {
    if (detail.type === "shell") parts.push(detail.command);
    else if (detail.type === "read" || detail.type === "edit" || detail.type === "write") {
      parts.push(detail.filePath);
    }
  }
  return parts.join(" — ");
}

function formatEditFiles(edit: EditSummary): string {
  return edit.files.map((file) => {
    const base = file.path.split("/").pop() ?? file.path;
    return `${base} +${file.additions} -${file.deletions}`;
  }).join(", ");
}

function toolStatusIcon(status: Extract<ChatMessage, { kind: "tool" }>["status"]): string {
  switch (status) {
    case "running":
      return "Loader";
    case "completed":
      return "Check";
    case "failed":
      return "X";
    case "canceled":
      return "Slash";
  }
}

export function ThreadCard(props: ThreadCardProps) {
  const {
    thread,
    startLine,
    endLine,
    movedFrom,
    isCollapsed,
    isNarrow = false,
    theme,
    onToggleCollapse,
  } = props;
  const p = palette(theme);
  const linesLabel = formatLines(startLine, endLine);

  if (isCollapsed) {
    const status = statusMeta(thread, false);
    const expand = () => onToggleCollapse(thread.id);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Expand thread ${thread.title}`}
        onPress={expand}
        style={({ pressed }) => ({
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 6,
          minWidth: 0,
          marginVertical: 4,
          marginHorizontal: isNarrow ? 4 : 8,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: p.border,
          backgroundColor: p.surface1,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <StatusBadge tone="neutral" mono label={linesLabel} theme={theme} />
        {movedFrom === null ? null : (
          <StatusBadge
            tone="warning"
            label={`Moved from ${movedFrom}`}
            maxWidth={isNarrow ? 160 : undefined}
            theme={theme}
          />
        )}
        <StatusBadge
          tone={thread.mode === "edit" ? "info" : "neutral"}
          label={thread.mode === "edit" ? "Edit" : "Ask"}
          theme={theme}
        />
        <StatusBadge tone={status.tone} label={status.label} theme={theme} />
        <Text
          numberOfLines={1}
          style={{ flex: 1, minWidth: 80, color: p.foreground, fontSize: p.fontSize.xs }}
        >
          {thread.title}
        </Text>
        <Icon name="ChevronDown" size={14} color={p.foregroundMuted} />
      </Pressable>
    );
  }

  return <ExpandedThreadCard {...props} linesLabel={linesLabel} p={p} />;
}

function ExpandedThreadCard({
  thread,
  linesLabel,
  movedFrom,
  editBlocked,
  mainAgentId,
  workspaceId,
  scopeKind,
  isNarrow = false,
  draft,
  theme,
  p,
  onToggleCollapse,
  onChangeDraft,
  onOpenFullChat,
  onSendToMainChat,
  onNoteEditToMainChat,
  onViewInUncommitted,
  onMutated,
}: ThreadCardProps & { linesLabel: string; p: Palette }) {
  const paseo = usePaseo();
  const replyThread = useRpc(replyThreadRpc);
  const updateThread = useRpc(updateThreadRpc);
  const deleteThread = useRpc(deleteThreadRpc);
  const undoEdit = useRpc(undoEditRpc);
  const { messages, pendingPermissions, loading, error, isRunning, refetch } = useThreadMessages(
    thread.agentId,
    true,
  );

  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmUndo, setConfirmUndo] = useState(false);

  const running = isRunning || thread.agentStatus === "running";
  const lastAssistantKey = findLastAssistantKey(messages);

  const runAction = async (task: () => Promise<void>) => {
    setBusy(true);
    setActionError(null);
    try {
      await task();
    } catch (err) {
      setActionError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const changeMode = (value: string) => {
    const mode: ThreadMode = value === "edit" ? "edit" : "ask";
    if (mode === thread.mode) return;
    void runAction(async () => {
      await updateThread({ threadId: thread.id, mode });
      onMutated(false);
    });
  };

  const queueRefresh = () => {
    void runAction(async () => {
      await updateThread({ threadId: thread.id, refreshQueued: true });
      onMutated(false);
    });
  };

  const toggleStatus = () => {
    const next = thread.status === "open" ? "resolved" : "open";
    void runAction(async () => {
      await updateThread({ threadId: thread.id, status: next });
      onMutated(false);
    });
  };

  const confirmDeleteThread = () => {
    void runAction(async () => {
      await deleteThread({ threadId: thread.id });
      onMutated(false);
    });
  };

  const sendReply = () => {
    const text = draft.trim();
    if (!text || busy) return;
    void runAction(async () => {
      await replyThread({ threadId: thread.id, text });
      onChangeDraft(thread.id, "");
      await refetch();
      onMutated(false);
    });
  };

  const stopAgent = () => {
    void runAction(async () => {
      await paseo.agents.ref(thread.agentId).cancel();
      await refetch();
      onMutated(false);
    });
  };

  const respondPermission = (requestId: string, behavior: "allow" | "deny") => {
    void runAction(async () => {
      await paseo.agents.ref(thread.agentId).respondToPermission({
        requestId,
        response: { behavior },
      });
      await refetch();
      onMutated(false);
    });
  };

  const executeUndo = () => {
    void runAction(async () => {
      await undoEdit({ threadId: thread.id });
      setConfirmUndo(false);
      onMutated(true);
    });
  };

  const collapse = () => onToggleCollapse(thread.id);
  const handleDraft = (text: string) => onChangeDraft(thread.id, text);
  const openFull = () => onOpenFullChat(thread);
  const sendToMain = () => onSendToMainChat(thread, messages);
  const toggleConfirmDelete = () => setConfirmDelete((current) => !current);
  const cancelDelete = () => setConfirmDelete(false);
  const openUndoConfirm = () => setConfirmUndo(true);
  const cancelUndoConfirm = () => setConfirmUndo(false);
  const viewUncommitted = () => onViewInUncommitted(thread.anchor.path);

  const editSummary = thread.lastEdit;
  const noteEdit = () => {
    if (editSummary === null) return;
    const filesLabel = editSummary.files.map((file) => file.path.split("/").pop() ?? file.path).join(", ");
    onNoteEditToMainChat(thread, filesLabel);
  };

  return (
    <View
      style={{
        marginVertical: 6,
        marginHorizontal: isNarrow ? 4 : 8,
        minWidth: 0,
        padding: 10,
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface1,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6, minWidth: 0 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Collapse thread"
          onPress={collapse}
          style={{ padding: 2 }}
        >
          <Icon name="ChevronUp" size={14} color={p.foregroundMuted} />
        </Pressable>
        <StatusBadge tone="neutral" mono label={linesLabel} theme={theme} />
        {movedFrom === null ? null : (
          <StatusBadge
            tone="warning"
            label={`Moved from ${movedFrom}`}
            maxWidth={isNarrow ? 160 : undefined}
            theme={theme}
          />
        )}
        <SegmentedPill options={MODE_OPTIONS} value={thread.mode} onChange={changeMode} theme={theme} />
        {thread.mainAgentId === null ? (
          <StatusBadge tone="neutral" label="Diff only" theme={theme} />
        ) : (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4, minWidth: 0 }}>
            <StatusBadge
              tone={thread.turnsBehind > 0 ? "warning" : "neutral"}
              label={
                thread.turnsBehind > 0
                  ? `${thread.turnsBehind} behind`
                  : `Synced · turn ${thread.syncedTurns}`
              }
              theme={theme}
            />
            {thread.refreshQueued ? (
              <StatusBadge tone="info" label="Refresh queued" theme={theme} />
            ) : (
              <PillButton
                tone="ghost"
                size="sm"
                icon="RefreshCw"
                label="Refresh"
                disabled={busy}
                onPress={queueRefresh}
                theme={theme}
              />
            )}
          </View>
        )}
        <View style={{ flex: 1, minWidth: 8 }} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Expand full chat"
          onPress={openFull}
          style={{ padding: 4 }}
        >
          <Icon name="Maximize2" size={14} color={p.foregroundMuted} />
        </Pressable>
        <PillButton
          tone="secondary"
          size="sm"
          icon="ArrowUpRight"
          label="Send to main chat"
          onPress={sendToMain}
          theme={theme}
        />
        <PillButton
          tone="ghost"
          size="sm"
          label={thread.status === "open" ? "Resolve" : "Reopen"}
          disabled={busy}
          onPress={toggleStatus}
          theme={theme}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Delete thread"
          onPress={toggleConfirmDelete}
          style={{ padding: 4 }}
        >
          <Icon name="Trash2" size={14} color={p.foregroundMuted} />
        </Pressable>
      </View>

      {confirmDelete ? (
        <InlineNotice
          tone="danger"
          text="Delete this thread and its agent session?"
          action={
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <PillButton tone="danger" size="sm" label="Delete" disabled={busy} onPress={confirmDeleteThread} theme={theme} />
              <PillButton tone="ghost" size="sm" label="Cancel" onPress={cancelDelete} theme={theme} />
            </View>
          }
          theme={theme}
        />
      ) : null}

      {thread.mode === "edit" && editBlocked !== null ? (
        <InlineNotice tone="warning" text={editBlocked} theme={theme} />
      ) : null}

      {!thread.askEnforced && thread.mode === "ask" ? (
        <InlineNotice
          tone="info"
          text="Read-only is requested but not enforced for this provider."
          theme={theme}
        />
      ) : null}

      {actionError !== null ? <InlineNotice tone="danger" text={actionError} theme={theme} /> : null}
      {error !== null ? <InlineNotice tone="danger" text={error} theme={theme} /> : null}

      <View style={{ gap: 6 }}>
        {loading && messages.length === 0 ? (
          <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.xs }}>Loading messages…</Text>
        ) : messages.length === 0 && !loading ? (
          <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.xs }}>No messages yet.</Text>
        ) : (
          messages.map((message) => (
            <MessageRow
              key={message.key}
              message={message}
              streaming={running && message.key === lastAssistantKey}
              workspaceId={workspaceId}
              p={p}
            />
          ))
        )}
      </View>

      {pendingPermissions.map((permission) => (
        <PermissionBox
          key={permission.id}
          permission={permission}
          busy={busy}
          theme={theme}
          p={p}
          onRespond={respondPermission}
        />
      ))}

      {editSummary === null ? null : (
        <View
          style={{
            gap: 6,
            padding: 8,
            borderRadius: 8,
            backgroundColor: p.surface2,
          }}
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
            <Icon name="FileDiff" size={13} color={p.foregroundMuted} />
            <Text style={{ flexShrink: 1, fontFamily: p.mono, fontSize: p.fontSize.xs, color: p.foreground }}>
              {editSummary.undone ? "Edit undone" : formatEditFiles(editSummary)}
            </Text>
            {scopeKind === "commit" ? (
              <PillButton
                tone="ghost"
                size="sm"
                label="View in Uncommitted"
                onPress={viewUncommitted}
                theme={theme}
              />
            ) : null}
          </View>
          {editSummary.undone ? null : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
              {editSummary.undoBlocked !== null ? (
                <>
                  <PillButton
                    tone="secondary"
                    size="sm"
                    icon="Undo2"
                    label="Undo edit"
                    disabled
                    onPress={openUndoConfirm}
                    theme={theme}
                  />
                  <Text style={{ flexShrink: 1, color: p.foregroundMuted, fontSize: p.fontSize.xs }}>
                    {editSummary.undoBlocked}
                  </Text>
                </>
              ) : confirmUndo ? (
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={{ color: p.foreground, fontSize: p.fontSize.xs }}>
                    {`Restore ${editSummary.files.length} ${editSummary.files.length === 1 ? "file" : "files"}? (${editSummary.files.map((file) => file.path).join(", ")})`}
                  </Text>
                  <View style={{ flexDirection: "row", gap: 6 }}>
                    <PillButton
                      tone="danger"
                      size="sm"
                      label="Confirm"
                      disabled={busy}
                      onPress={executeUndo}
                      theme={theme}
                    />
                    <PillButton
                      tone="ghost"
                      size="sm"
                      label="Cancel"
                      onPress={cancelUndoConfirm}
                      theme={theme}
                    />
                  </View>
                </View>
              ) : (
                <PillButton
                  tone="secondary"
                  size="sm"
                  icon="Undo2"
                  label="Undo edit"
                  disabled={busy}
                  onPress={openUndoConfirm}
                  theme={theme}
                />
              )}
              {mainAgentId !== null && !confirmUndo ? (
                <PillButton
                  tone="secondary"
                  size="sm"
                  icon="MessageSquarePlus"
                  label="Note edit to main chat"
                  onPress={noteEdit}
                  theme={theme}
                />
              ) : null}
            </View>
          )}
        </View>
      )}

      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8, minWidth: 0 }}>
        <TextInput
          multiline
          value={draft}
          onChangeText={handleDraft}
          onKeyPress={(event) => {
            if (!running && isSubmitKey(event)) {
              event.preventDefault?.();
              sendReply();
            }
          }}
          placeholder="Reply in this thread…"
          placeholderTextColor={p.foregroundMuted}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: 36,
            maxHeight: 120,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: p.border,
            backgroundColor: p.surface2,
            color: p.foreground,
            fontSize: p.fontSize.sm,
            paddingHorizontal: 10,
            paddingVertical: 7,
          }}
        />
        {running ? (
          <PillButton
            tone="danger"
            size="sm"
            icon="Square"
            label="Stop"
            disabled={busy}
            onPress={stopAgent}
            theme={theme}
          />
        ) : (
          <PillButton
            tone="primary"
            size="sm"
            icon="Send"
            label="Send"
            disabled={busy || draft.trim().length === 0}
            onPress={sendReply}
            theme={theme}
          />
        )}
      </View>
    </View>
  );
}

function findLastAssistantKey(messages: ChatMessage[]): string | null {
  let key: string | null = null;
  for (const message of messages) {
    if (message.kind === "assistant") key = message.key;
  }
  return key;
}

function MessageRow({
  message,
  streaming,
  workspaceId,
  p,
}: {
  message: ChatMessage;
  streaming: boolean;
  workspaceId: string;
  p: Palette;
}) {
  if (message.kind === "user") {
    return (
      <View
        style={{
          alignSelf: "flex-end",
          maxWidth: "92%",
          borderRadius: 8,
          backgroundColor: p.surface2,
          paddingHorizontal: 10,
          paddingVertical: 7,
        }}
      >
        <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, lineHeight: 19 }}>{message.text}</Text>
      </View>
    );
  }
  if (message.kind === "assistant") {
    if (streaming && typeof StreamedText === "function") {
      return (
        <View style={{ paddingHorizontal: 2 }}>
          <StreamedText
            text={message.text}
            phase="streaming"
            style={{ color: p.foreground, fontSize: p.fontSize.sm, lineHeight: 19 }}
          />
        </View>
      );
    }
    return (
      <View style={{ paddingHorizontal: 2 }}>
        <Markdown workspace={workspaceId}>{message.text}</Markdown>
      </View>
    );
  }
  if (message.kind !== "tool") return null;
  const color = message.status === "failed" ? p.statusDanger : p.foregroundMuted;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 4, paddingVertical: 1 }}>
      <Icon name={toolStatusIcon(message.status)} size={12} color={color} />
      <Text numberOfLines={1} style={{ flex: 1, fontFamily: p.mono, fontSize: p.fontSize.xs, color }}>
        {message.label}
      </Text>
    </View>
  );
}

function PermissionBox({
  permission,
  busy,
  theme,
  p,
  onRespond,
}: {
  permission: AgentPermissionRequest;
  busy: boolean;
  theme: PluginTheme;
  p: Palette;
  onRespond(requestId: string, behavior: "allow" | "deny"): void;
}) {
  const allow = () => onRespond(permission.id, "allow");
  const deny = () => onRespond(permission.id, "deny");
  return (
    <View
      accessibilityRole="alert"
      style={{
        gap: 6,
        padding: 10,
        borderRadius: 8,
        backgroundColor: p.warnTint,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="ShieldAlert" size={14} color={p.statusWarning} />
        <Text style={{ color: p.statusWarning, fontSize: p.fontSize.xs, fontWeight: "600" }}>
          Permission required
        </Text>
      </View>
      <Text style={{ fontFamily: p.mono, fontSize: p.fontSize.xs, color: p.foreground }}>
        {permissionSummary(permission)}
      </Text>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <PillButton tone="primary" size="sm" label="Allow" disabled={busy} onPress={allow} theme={theme} />
        <PillButton tone="ghost" size="sm" label="Deny" disabled={busy} onPress={deny} theme={theme} />
      </View>
    </View>
  );
}
