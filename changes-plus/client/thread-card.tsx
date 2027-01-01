import { AgentChat, Icon, Modal } from "@getpaseo/plugin/client/ui";
import { useCallback, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLines } from "../shared/anchor.js";
import type { ThreadView } from "../shared/contracts.js";
import { CodeQuote } from "./code-quote.js";
import { MODE_OPTIONS } from "./composer.js";
import { resolveModelDisplay } from "./models/model-label.js";
import { threadStatus } from "./models/thread-status.js";
import { IconButton, InlineNotice, ModelChip, PillButton, SegmentedPill, StatusBadge, useTouchTargets } from "./parts.js";
import { MenuItem, Popover } from "./popover.js";
import { palette } from "./theme.js";
import {
  EditSummaryBox,
  ReplyBox,
  type ThreadActions,
  ThreadConversation,
  type ThreadHost,
  type ThreadMessages,
  useThreadActions,
} from "./thread-conversation.js";
import { useProviders } from "./use-providers.js";
import { useThreadMessages } from "./use-thread-messages.js";

/** Where a thread sits in the shown diff. Null when its lines are gone. */
export type ThreadLines = { startLine: number; endLine: number; movedFrom: string | null } | null;

const INLINE_MESSAGES_HEIGHT = 320;

function anchorLabel(thread: ThreadView, lines: ThreadLines): string {
  return lines === null
    ? formatLines(thread.anchor.startLine, thread.anchor.endLine)
    : formatLines(lines.startLine, lines.endLine);
}

export function ThreadPill({
  thread,
  lines,
  host,
  onOpen,
}: {
  thread: ThreadView;
  lines: ThreadLines;
  host: ThreadHost;
  onOpen(): void;
}) {
  const { theme } = host;
  const p = palette(theme);
  const touch = useTouchTargets();
  const status = threadStatus(thread);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open thread: ${thread.title}. ${lines === null ? "Outdated. " : ""}${status.label}`}
      onPress={onOpen}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: touch ? 44 : 34,
        maxWidth: 760,
        marginHorizontal: 8,
        marginVertical: 4,
        paddingHorizontal: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface1,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Icon name="MessageSquare" size={14} color={p.infoText} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.sm }}>
        <Text style={{ fontFamily: p.mono, color: p.foregroundMuted }}>{`${anchorLabel(thread, lines)}  `}</Text>
        {thread.title}
      </Text>
      {lines === null ? <StatusBadge tone="warning" label="Outdated" theme={theme} /> : null}
      {thread.mode === "edit" ? <StatusBadge tone="info" label="Edit" theme={theme} /> : null}
      {status.label === "Open" ? null : <StatusBadge tone={status.tone} label={status.label} theme={theme} />}
      <Icon name="ChevronDown" size={14} color={p.foregroundMuted} />
    </Pressable>
  );
}

export function InlineThread({
  thread,
  lines,
  host,
  onCollapse,
}: {
  thread: ThreadView;
  lines: ThreadLines;
  host: ThreadHost;
  onCollapse(): void;
}) {
  const { theme } = host;
  const p = palette(theme);
  const actions = useThreadActions(thread, host);
  const chat = useThreadMessages(thread.agentId, true);
  const providers = useProviders();
  const model = resolveModelDisplay(providers, {
    provider: thread.provider,
    model: chat.agentModel ?? thread.model,
    thinking: chat.agentThinking ?? thread.thinking,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const menuRef = useRef<View | null>(null);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const status = threadStatus(thread);
  return (
    <View
      style={{
        margin: 8,
        maxWidth: 760,
        padding: 10,
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface1,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Collapse thread"
          onPress={onCollapse}
          style={{ flex: 1, minWidth: 0, minHeight: 28, flexDirection: "row", alignItems: "center", gap: 8 }}
        >
          <Icon name="ChevronUp" size={14} color={p.foregroundMuted} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500" }}>
            <Text style={{ fontFamily: p.mono, fontWeight: "400", color: p.foregroundMuted }}>
              {`${anchorLabel(thread, lines)}  `}
            </Text>
            {thread.title}
          </Text>
          {status.label === "Open" ? null : <StatusBadge tone={status.tone} label={status.label} theme={theme} />}
        </Pressable>
        <SegmentedPill
          options={MODE_OPTIONS}
          value={thread.mode}
          disabled={actions.busy}
          onChange={actions.setMode}
          theme={theme}
        />
        <PillButton
          tone="secondary"
          label={thread.status === "open" ? "Resolve" : "Reopen"}
          disabled={actions.busy}
          onPress={actions.toggleResolved}
          theme={theme}
        />
        <IconButton
          icon="Maximize2"
          label="Open full chat"
          onPress={() => host.onOpenFullChat(thread.id)}
          theme={theme}
        />
        <IconButton
          icon="Ellipsis"
          label="Thread options"
          active={menuOpen}
          buttonRef={menuRef}
          onPress={() => setMenuOpen(true)}
          theme={theme}
        />
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <ModelChip model={model} theme={theme} />
        {lines !== null && lines.movedFrom !== null ? (
          <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>{`Moved from ${lines.movedFrom}`}</Text>
        ) : null}
      </View>
      <Popover
        title="Thread options"
        open={menuOpen}
        triggerRef={menuRef}
        align="right"
        width={260}
        compact={false}
        theme={theme}
        onClose={closeMenu}
      >
        <ThreadMenuItems
          thread={thread}
          host={host}
          actions={actions}
          chat={chat}
          onPicked={closeMenu}
          onDelete={() => setConfirmDelete(true)}
        />
      </Popover>
      {confirmDelete ? (
        <DeleteConfirmation host={host} actions={actions} onCancel={() => setConfirmDelete(false)} />
      ) : null}
      <ThreadConversation
        thread={thread}
        host={host}
        actions={actions}
        chat={chat}
        quote={lines === null ? <OriginalLines thread={thread} host={host} /> : null}
        maxHeight={INLINE_MESSAGES_HEIGHT}
      />
    </View>
  );
}

/** A thread on its own: always on phones, and anywhere for a thread whose file left the diff. */
export function ThreadSheet({
  thread,
  lines,
  host,
  onClose,
}: {
  thread: ThreadView | null;
  lines: ThreadLines;
  host: ThreadHost;
  onClose(): void;
}) {
  return (
    <Modal title={thread?.title ?? "Thread"} open={thread !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <Modal.Content scrollable={false} style={{ flex: 1 }} contentContainerStyle={{ flex: 1, padding: 12, gap: 10 }}>
        {thread === null ? null : <ThreadSheetBody key={thread.id} thread={thread} lines={lines} host={host} />}
      </Modal.Content>
    </Modal>
  );
}

function ThreadSheetBody({ thread, lines, host }: { thread: ThreadView; lines: ThreadLines; host: ThreadHost }) {
  const { theme } = host;
  const p = palette(theme);
  const actions = useThreadActions(thread, host);
  const chat = useThreadMessages(thread.agentId, true);
  const providers = useProviders();
  const model = resolveModelDisplay(providers, {
    provider: thread.provider,
    model: chat.agentModel ?? thread.model,
    thinking: chat.agentThinking ?? thread.thinking,
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const status = threadStatus(thread);
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <SegmentedPill
          options={MODE_OPTIONS}
          value={thread.mode}
          disabled={actions.busy}
          onChange={actions.setMode}
          theme={theme}
        />
        <PillButton
          tone="secondary"
          label={thread.status === "open" ? "Resolve" : "Reopen"}
          disabled={actions.busy}
          onPress={actions.toggleResolved}
          theme={theme}
        />
        <View style={{ flex: 1 }} />
        {status.label === "Open" ? null : <StatusBadge tone={status.tone} label={status.label} theme={theme} />}
        <IconButton
          icon="Maximize2"
          label="Open full chat"
          onPress={() => host.onOpenFullChat(thread.id)}
          theme={theme}
        />
        <IconButton
          icon="Ellipsis"
          label="Thread options"
          active={menuOpen}
          onPress={() => setMenuOpen((open) => !open)}
          theme={theme}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ModelChip model={model} theme={theme} />
      </View>
      {menuOpen ? (
        <View style={{ borderRadius: 8, borderWidth: 1, borderColor: p.border, padding: 4 }}>
          <ThreadMenuItems
            thread={thread}
            host={host}
            actions={actions}
            chat={chat}
            onPicked={() => setMenuOpen(false)}
            onDelete={() => setConfirmDelete(true)}
          />
        </View>
      ) : null}
      {confirmDelete ? (
        <DeleteConfirmation host={host} actions={actions} onCancel={() => setConfirmDelete(false)} />
      ) : null}
      <ThreadConversation
        thread={thread}
        host={host}
        actions={actions}
        chat={chat}
        quote={
          lines === null ? (
            <OriginalLines thread={thread} host={host} />
          ) : (
            <CodeQuote
              title={`${thread.anchor.path} · ${anchorLabel(thread, lines)}`}
              lines={thread.anchor.lines.map((text) => ({ type: "context", text }))}
              theme={theme}
            />
          )
        }
      />
    </>
  );
}

function OriginalLines({ thread, host }: { thread: ThreadView; host: ThreadHost }) {
  const { path, startLine, endLine, originalHunk } = thread.anchor;
  return (
    <CodeQuote
      title={`Original lines, since changed · ${path} · ${formatLines(startLine, endLine)}`}
      lines={originalHunk.lines}
      maxLines={12}
      theme={host.theme}
    />
  );
}

function ThreadMenuItems({
  thread,
  host,
  actions,
  chat,
  onPicked,
  onDelete,
}: {
  thread: ThreadView;
  host: ThreadHost;
  actions: ThreadActions;
  chat: ThreadMessages;
  onPicked(): void;
  onDelete(): void;
}) {
  const { theme } = host;
  const pick = (action: () => void) => () => {
    onPicked();
    action();
  };
  const behind = thread.turnsBehind === 1 ? "1 turn behind" : `${thread.turnsBehind} turns behind`;
  return (
    <>
      {thread.mainAgentId === null ? null : (
        <MenuItem
          icon="RefreshCw"
          label="Refresh context"
          hint={
            thread.refreshQueued
              ? "Will refresh with your next reply"
              : thread.turnsBehind === 0
                ? "Up to date with the main chat"
                : behind
          }
          disabled={thread.refreshQueued || actions.busy}
          onPress={pick(actions.refreshContext)}
          theme={theme}
        />
      )}
      <MenuItem
        icon="ArrowUpRight"
        label="Send to main chat"
        onPress={pick(() => host.onSendToMainChat(thread, chat.messages))}
        theme={theme}
      />
      <MenuItem icon="Trash2" label="Delete thread" tone="danger" onPress={pick(onDelete)} theme={theme} />
    </>
  );
}

function DeleteConfirmation({
  host,
  actions,
  onCancel,
}: {
  host: ThreadHost;
  actions: ThreadActions;
  onCancel(): void;
}) {
  return (
    <InlineNotice
      tone="danger"
      text="Delete this thread and its chat?"
      action={
        <View style={{ flexDirection: "row", gap: 8 }}>
          <PillButton tone="danger" label="Delete" disabled={actions.busy} onPress={actions.remove} theme={host.theme} />
          <PillButton tone="ghost" label="Keep" onPress={onCancel} theme={host.theme} />
        </View>
      }
      theme={host.theme}
    />
  );
}

export function FullChatSheet({
  thread,
  host,
  onClose,
}: {
  thread: ThreadView | null;
  host: ThreadHost;
  onClose(): void;
}) {
  return (
    <Modal title={thread?.title ?? "Thread"} open={thread !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <Modal.Content scrollable={false} style={{ flex: 1 }} contentContainerStyle={{ flex: 1, padding: 12, gap: 10 }}>
        {thread === null ? null : <FullChatSheetBody key={thread.id} thread={thread} host={host} />}
      </Modal.Content>
    </Modal>
  );
}

function FullChatSheetBody({ thread, host }: { thread: ThreadView; host: ThreadHost }) {
  const actions = useThreadActions(thread, host);
  return (
    <>
      {actions.error === null ? null : <InlineNotice tone="danger" text={actions.error} theme={host.theme} />}
      <View style={{ flex: 1, minHeight: 0 }}>
        <AgentChat agentId={thread.agentId} composer={false} />
      </View>
      {thread.lastEdit === null ? null : (
        <EditSummaryBox thread={thread} edit={thread.lastEdit} host={host} actions={actions} />
      )}
      <ReplyBox thread={thread} host={host} running={thread.agentStatus === "running"} />
    </>
  );
}
