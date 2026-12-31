import type { AgentPermissionRequest } from "@getpaseo/plugin";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { AgentChat, Icon, Markdown, ScrollView, StreamedText, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useRef, useState } from "react";
import { type ScrollView as NativeScrollView, Text, View } from "react-native";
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
import { InlineNotice, PillButton, useTouchTargets } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { errorText } from "./use-diff.js";
import { useThreadMessages } from "./use-thread-messages.js";
import { containScrollStyle, growingInputProps, growingInputStyle, isSubmitKey } from "./web.js";

/** What every view of a thread needs from the panel around it. */
export interface ThreadHost {
  workspaceId: string;
  mainAgentId: string | null;
  editBlocked: string | null;
  scopeKind: DiffScope["kind"];
  theme: PluginTheme;
  drafts: Record<string, string>;
  onChangeDraft(threadId: string, text: string): void;
  onOpenFullChat(threadId: string): void;
  onSendToMainChat(thread: ThreadView, messages: ChatMessage[]): void;
  onNoteEdit(thread: ThreadView, edit: EditSummary): void;
  onViewUncommitted(path: string): void;
  onDeleted(threadId: string): void;
  onThreadsChanged(): void;
  onFilesChanged(): void;
}

export function useThreadActions(thread: ThreadView, host: ThreadHost) {
  const updateThread = useRpc(updateThreadRpc);
  const deleteThread = useRpc(deleteThreadRpc);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    task()
      .then(host.onThreadsChanged)
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };

  return {
    busy,
    error,
    run,
    setMode: (mode: ThreadMode) => run(() => updateThread({ threadId: thread.id, mode })),
    toggleResolved: () =>
      run(() => updateThread({ threadId: thread.id, status: thread.status === "open" ? "resolved" : "open" })),
    refreshContext: () => run(() => updateThread({ threadId: thread.id, refreshQueued: true })),
    remove: () =>
      run(async () => {
        await deleteThread({ threadId: thread.id });
        host.onDeleted(thread.id);
      }),
  };
}

export type ThreadActions = ReturnType<typeof useThreadActions>;
export type ThreadMessages = ReturnType<typeof useThreadMessages>;

const STICK_TO_END_DISTANCE = 40;

export function ThreadConversation({
  thread,
  host,
  actions,
  chat,
  quote,
  maxHeight,
}: {
  thread: ThreadView;
  host: ThreadHost;
  actions: ThreadActions;
  chat: ThreadMessages;
  quote: ReactNode;
  /** Caps the messages when the thread sits in the diff. Without it they fill the sheet. */
  maxHeight?: number;
}) {
  const { theme } = host;
  const p = palette(theme);
  const paseo = usePaseo();
  const scrollRef = useRef<NativeScrollView>(null);
  const atEndRef = useRef(true);
  const running = chat.isRunning || thread.agentStatus === "running";
  const lastKey = chat.messages[chat.messages.length - 1]?.key;
  const useNativeChat = typeof AgentChat === "function";

  const respond = (requestId: string, behavior: "allow" | "deny") =>
    actions.run(async () => {
      await paseo.agents.ref(thread.agentId).respondToPermission({ requestId, response: { behavior } });
      await chat.refetch();
    });

  return (
    <View
      style={
        maxHeight === undefined
          ? { flex: 1, minHeight: 0, gap: useNativeChat ? 4 : 10 }
          : { gap: useNativeChat ? 4 : 8 }
      }
    >
      {thread.mode === "edit" && !running && host.editBlocked !== null ? (
        <InlineNotice tone="warning" text={host.editBlocked} theme={theme} />
      ) : null}
      {thread.mode === "ask" && !thread.askEnforced ? (
        <InlineNotice tone="info" text="Ask mode is requested, but this provider can still edit files." theme={theme} />
      ) : null}
      {actions.error === null ? null : <InlineNotice tone="danger" text={actions.error} theme={theme} />}

      {useNativeChat ? (
        <>
          {quote === null || quote === undefined ? null : (
            <ScrollView
              nestedScrollEnabled
              style={{
                flexGrow: 0,
                flexShrink: 0,
                maxHeight: maxHeight === undefined ? 180 : 140,
                ...containScrollStyle(),
              }}
            >
              {quote}
            </ScrollView>
          )}
          <View
            style={
              maxHeight === undefined
                ? { flex: 1, minHeight: 0 }
                : { height: maxHeight, minHeight: 220, overflow: "hidden", ...containScrollStyle() }
            }
          >
            <AgentChat agentId={thread.agentId} composer={false} />
          </View>
          {thread.lastEdit === null ? null : (
            <EditSummaryBox thread={thread} edit={thread.lastEdit} host={host} actions={actions} />
          )}
        </>
      ) : (
        <>
          {chat.error === null ? null : (
            <InlineNotice tone="danger" text={`Could not load messages: ${chat.error}`} theme={theme} />
          )}

          <ScrollView
            ref={scrollRef}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            style={maxHeight === undefined ? { flex: 1, minHeight: 0 } : { maxHeight, ...containScrollStyle() }}
            contentContainerStyle={{ gap: 8, paddingBottom: 6 }}
            scrollEventThrottle={64}
            onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
              atEndRef.current = contentSize.height - contentOffset.y - layoutMeasurement.height < STICK_TO_END_DISTANCE;
            }}
            onContentSizeChange={() => {
              if (atEndRef.current) scrollRef.current?.scrollToEnd({ animated: false });
            }}
          >
            {quote}
            {chat.messages.length === 0 ? (
              <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
                {chat.loading ? "Loading messages…" : "No messages yet."}
              </Text>
            ) : (
              chat.messages.map((message) => (
                <MessageRow
                  key={message.key}
                  message={message}
                  streaming={running && message.key === lastKey}
                  workspaceId={host.workspaceId}
                  p={p}
                />
              ))
            )}
            {thread.lastEdit === null ? null : (
              <EditSummaryBox thread={thread} edit={thread.lastEdit} host={host} actions={actions} />
            )}
          </ScrollView>

          {chat.pendingPermissions.map((permission) => (
            <PermissionBox
              key={permission.id}
              permission={permission}
              busy={actions.busy}
              theme={theme}
              onRespond={(behavior) => respond(permission.id, behavior)}
            />
          ))}
        </>
      )}

      <ReplyBox thread={thread} host={host} running={running} onSent={chat.refetch} />
    </View>
  );
}

export function ReplyBox({
  thread,
  host,
  running,
  onSent,
}: {
  thread: ThreadView;
  host: ThreadHost;
  running: boolean;
  onSent?(): Promise<void>;
}) {
  const { theme } = host;
  const p = palette(theme);
  const touch = useTouchTargets();
  const paseo = usePaseo();
  const replyThread = useRpc(replyThreadRpc);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const draft = host.drafts[thread.id] ?? "";
  const canSend = !busy && !running && draft.trim() !== "";

  const run = (task: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    task()
      .then(async () => {
        await onSent?.();
        host.onThreadsChanged();
      })
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };
  const send = () => {
    if (!canSend) return;
    run(async () => {
      await replyThread({ threadId: thread.id, text: draft.trim() });
      host.onChangeDraft(thread.id, "");
    });
  };

  return (
    <View style={{ gap: 6 }}>
      {error === null ? null : <InlineNotice tone="danger" text={error} theme={theme} />}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <TextInput
          {...growingInputProps()}
          multiline
          value={draft}
          onChangeText={(text) => host.onChangeDraft(thread.id, text)}
          onKeyPress={(event) => {
            if (!isSubmitKey(event)) return;
            event.preventDefault();
            send();
          }}
          placeholder={thread.mode === "edit" ? "Ask for a change…" : "Reply…"}
          placeholderTextColor={p.foregroundMuted}
          accessibilityLabel="Reply"
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: touch ? 44 : 32,
            maxHeight: 120,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: p.border,
            backgroundColor: p.surface0,
            color: p.foreground,
            fontSize: touch ? 16 : p.fontSize.base,
            paddingHorizontal: 10,
            paddingVertical: touch ? 10 : 6,
            ...growingInputStyle(),
          }}
        />
        {running ? (
          <PillButton
            tone="danger"
            icon="Square"
            label="Stop"
            disabled={busy}
            onPress={() => run(() => paseo.agents.ref(thread.agentId).cancel())}
            theme={theme}
          />
        ) : (
          <PillButton tone="primary" icon="Send" label="Send" disabled={!canSend} onPress={send} theme={theme} />
        )}
      </View>
    </View>
  );
}

const TOOL_ICON: Record<Extract<ChatMessage, { kind: "tool" }>["status"], string> = {
  running: "Loader",
  completed: "Check",
  failed: "X",
  canceled: "Slash",
};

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
  switch (message.kind) {
    case "user":
      return (
        <View
          style={{
            alignSelf: "flex-end",
            maxWidth: "92%",
            borderRadius: 8,
            backgroundColor: p.surface2,
            paddingHorizontal: 10,
            paddingVertical: 6,
          }}
        >
          <Text style={{ color: p.foreground, fontSize: p.fontSize.base, lineHeight: 20 }}>{message.text}</Text>
        </View>
      );
    case "assistant":
      return streaming ? (
        <StreamedText
          text={message.text}
          phase="streaming"
          style={{ color: p.foreground, fontSize: p.fontSize.base, lineHeight: 20 }}
        />
      ) : (
        <Markdown workspace={workspaceId}>{message.text}</Markdown>
      );
    case "tool": {
      const color = message.status === "failed" ? p.statusDanger : p.foregroundMuted;
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Icon name={TOOL_ICON[message.status]} size={12} color={color} />
          <Text
            numberOfLines={1}
            style={{ flex: 1, minWidth: 0, fontFamily: p.mono, fontSize: p.fontSize.sm, color }}
          >
            {message.label}
          </Text>
        </View>
      );
    }
  }
}

function permissionDetail(permission: AgentPermissionRequest): string | null {
  const { detail } = permission;
  if (detail === undefined) return null;
  if (detail.type === "shell") return detail.command;
  if (detail.type === "read" || detail.type === "edit" || detail.type === "write") return detail.filePath;
  return null;
}

function PermissionBox({
  permission,
  busy,
  theme,
  onRespond,
}: {
  permission: AgentPermissionRequest;
  busy: boolean;
  theme: PluginTheme;
  onRespond(behavior: "allow" | "deny"): void;
}) {
  const p = palette(theme);
  const detail = permissionDetail(permission);
  return (
    <View accessibilityRole="alert" style={{ gap: 6, padding: 10, borderRadius: 8, backgroundColor: p.warnTint }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="ShieldAlert" size={14} color={p.statusWarning} />
        <Text style={{ flex: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}>
          {permission.title ?? permission.name}
        </Text>
      </View>
      {permission.description ? (
        <Text style={{ color: p.foreground, fontSize: p.fontSize.sm }}>{permission.description}</Text>
      ) : null}
      {detail === null ? null : (
        <Text style={{ fontFamily: p.mono, fontSize: p.fontSize.sm, color: p.foreground }}>{detail}</Text>
      )}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <PillButton tone="primary" label="Allow" disabled={busy} onPress={() => onRespond("allow")} theme={theme} />
        <PillButton tone="secondary" label="Deny" disabled={busy} onPress={() => onRespond("deny")} theme={theme} />
      </View>
    </View>
  );
}

export function EditSummaryBox({
  thread,
  edit,
  host,
  actions,
}: {
  thread: ThreadView;
  edit: EditSummary;
  host: ThreadHost;
  actions: ThreadActions;
}) {
  const { theme } = host;
  const p = palette(theme);
  const undoEdit = useRpc(undoEditRpc);
  const [confirming, setConfirming] = useState(false);
  const undo = () =>
    actions.run(async () => {
      await undoEdit({ threadId: thread.id });
      setConfirming(false);
      host.onFilesChanged();
    });
  const fileCount = edit.files.length === 1 ? "1 file" : `${edit.files.length} files`;

  return (
    <View style={{ gap: 6, padding: 8, borderRadius: 8, borderWidth: 1, borderColor: p.border }}>
      <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}>
        {edit.undone ? `Edit undone in ${fileCount}` : `Edited ${fileCount}`}
      </Text>
      {edit.files.map((file) => (
        <Text
          key={file.path}
          numberOfLines={1}
          ellipsizeMode="head"
          style={{ fontFamily: p.mono, fontSize: p.fontSize.sm, color: p.foregroundMuted }}
        >
          {`${file.path} +${file.additions} −${file.deletions}`}
        </Text>
      ))}
      {edit.undoBlocked !== null && !edit.undone ? (
        <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>{`Can't undo: ${edit.undoBlocked}`}</Text>
      ) : null}
      {edit.undone ? null : confirming ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
          <Text style={{ color: p.foreground, fontSize: p.fontSize.sm }}>{`Put ${fileCount} back as before?`}</Text>
          <PillButton tone="danger" label="Undo edit" disabled={actions.busy} onPress={undo} theme={theme} />
          <PillButton tone="ghost" label="Keep edit" onPress={() => setConfirming(false)} theme={theme} />
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {edit.undoBlocked === null ? (
            <PillButton
              tone="secondary"
              icon="Undo2"
              label="Undo"
              disabled={actions.busy}
              onPress={() => setConfirming(true)}
              theme={theme}
            />
          ) : null}
          {host.scopeKind === "commit" ? (
            <PillButton
              tone="secondary"
              label="View in Uncommitted"
              onPress={() => host.onViewUncommitted(thread.anchor.path)}
              theme={theme}
            />
          ) : null}
          {host.mainAgentId === null ? null : (
            <PillButton
              tone="ghost"
              icon="ArrowUpRight"
              label="Tell main chat"
              onPress={() => host.onNoteEdit(thread, edit)}
              theme={theme}
            />
          )}
        </View>
      )}
    </View>
  );
}
