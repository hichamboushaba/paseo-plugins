import type { AgentPermissionRequest } from "@getpaseo/plugin";
import { usePaseo, useRpc } from "@getpaseo/plugin/client";
import { copyText, Icon, Markdown, ScrollView, StreamedText, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ScrollView as NativeScrollView, Pressable, Text, View } from "react-native";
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
import {
  type ChatMessage,
  groupTimeline,
  reasoningPreview,
  type TimelineBlock,
  toolGroupBreakdown,
  type ToolKind,
  type ToolMessage,
  type ToolStatus,
} from "./models/chat.js";
import { InlineNotice, PillButton, PulsingView, SpinningIcon, useTouchTargets } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { errorText } from "./use-diff.js";
import { useThreadMessages } from "./use-thread-messages.js";
import { codeTextStyle, containScrollStyle, growingInputProps, growingInputStyle, isSubmitKey, setElementTitle } from "./web.js";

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
  const blocks = useMemo(() => groupTimeline(chat.messages), [chat.messages]);
  const lastBlock = blocks[blocks.length - 1];
  const lastKey = lastBlock?.key;

  const hasLiveTailIndicator =
    lastBlock !== undefined &&
    (lastBlock.kind === "assistant" ||
      lastBlock.kind === "reasoning" ||
      (lastBlock.kind === "tool-group" && lastBlock.tools.some((tool) => tool.status === "running")));
  const showWorkingRow = running && !hasLiveTailIndicator && chat.pendingPermissions.length === 0;

  const respond = (requestId: string, behavior: "allow" | "deny") =>
    actions.run(async () => {
      await paseo.agents.ref(thread.agentId).respondToPermission({ requestId, response: { behavior } });
      await chat.refetch();
    });

  return (
    <View style={maxHeight === undefined ? { flex: 1, minHeight: 0, gap: 10 } : { gap: 8 }}>
      {thread.mode === "edit" && !running && host.editBlocked !== null ? (
        <InlineNotice tone="warning" text={host.editBlocked} theme={theme} />
      ) : null}
      {thread.mode === "ask" && !thread.askEnforced ? (
        <InlineNotice tone="info" text="Ask mode is requested, but this provider can still edit files." theme={theme} />
      ) : null}
      {actions.error === null ? null : <InlineNotice tone="danger" text={actions.error} theme={theme} />}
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
        {blocks.length === 0 ? (
          showWorkingRow ? null : (
            <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
              {chat.loading ? "Loading messages…" : "No messages yet."}
            </Text>
          )
        ) : (
          blocks.map((block) => (
            <TimelineBlockRow
              key={block.key}
              block={block}
              active={running && block.key === lastKey}
              workspaceId={host.workspaceId}
              theme={theme}
            />
          ))
        )}
        {showWorkingRow ? <WorkingRow p={p} /> : null}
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
    <View style={{ gap: 6, paddingTop: 8 }}>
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
            borderColor: p.borderStrong,
            backgroundColor: p.surface2,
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

const TOOL_STATUS_ICON: Record<ToolStatus, string> = {
  running: "Loader",
  completed: "Check",
  failed: "X",
  canceled: "Slash",
};

const TOOL_KIND_ICON: Record<ToolKind, string> = {
  shell: "Terminal",
  read: "FileText",
  edit: "Pencil",
  write: "FilePlus",
  search: "Search",
  fetch: "Globe",
  sub_agent: "Bot",
  plan: "ListTodo",
  other: "Wrench",
};

function TimelineBlockRow({
  block,
  active,
  workspaceId,
  theme,
}: {
  block: TimelineBlock;
  active: boolean;
  workspaceId: string;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  switch (block.kind) {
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
          <Text style={{ color: p.foreground, fontSize: p.fontSize.base, lineHeight: 20 }}>{block.text}</Text>
        </View>
      );
    case "assistant":
      return <AssistantRow text={block.text} streaming={active} workspaceId={workspaceId} p={p} />;
    case "reasoning":
      return <ReasoningRow text={block.text} active={active} p={p} />;
    case "tool-group":
      return <ToolGroupCard tools={block.tools} p={p} />;
    case "error":
      return <InlineNotice tone="danger" text={block.text} theme={theme} />;
    case "notice":
      return (
        <InlineNotice
          tone={block.level === "error" ? "danger" : block.level}
          text={block.text}
          theme={theme}
        />
      );
  }
}

function AssistantRow({
  text,
  streaming,
  workspaceId,
  p,
}: {
  text: string;
  streaming: boolean;
  workspaceId: string;
  p: Palette;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );

  const handleCopy = () => {
    void copyText(text)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setCopied(false), 1600);
      })
      .catch((err) => toast.error(`Could not copy: ${errorText(err)}`));
  };

  if (streaming) {
    return (
      <StreamedText
        text={text}
        phase="streaming"
        style={{ color: p.foreground, fontSize: p.fontSize.base, lineHeight: 20 }}
      />
    );
  }

  return (
    <View style={{ gap: 4 }}>
      <Markdown workspace={workspaceId}>{text}</Markdown>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={copied ? "Copied reply" : "Copy reply"}
          onPress={handleCopy}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            paddingHorizontal: 6,
            paddingVertical: 3,
            borderRadius: 6,
            backgroundColor: pressed ? p.surface2 : "transparent",
          })}
        >
          <Icon name={copied ? "Check" : "Copy"} size={12} color={copied ? p.statusSuccess : p.foregroundMuted} />
          <Text style={{ color: copied ? p.statusSuccess : p.foregroundMuted, fontSize: p.fontSize.sm }}>
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

function ReasoningRow({ text, active, p }: { text: string; active: boolean; p: Palette }) {
  const [expanded, setExpanded] = useState(false);
  const preview = useMemo(() => reasoningPreview(text), [text]);
  const touch = useTouchTargets();

  return (
    <View style={{ gap: 4 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={expanded ? "Collapse thinking" : "Expand thinking"}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: touch ? 36 : 24,
          paddingHorizontal: 6,
          paddingVertical: 3,
          borderRadius: 6,
          backgroundColor: pressed ? p.surface2 : "transparent",
        })}
      >
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={12} color={p.foregroundMuted} />
        {active ? (
          <SpinningIcon size={13} color={p.infoText} />
        ) : (
          <Icon name="Brain" size={13} color={p.foregroundMuted} />
        )}
        {active ? (
          <PulsingView>
            <Text style={{ color: p.infoText, fontSize: p.fontSize.sm, fontWeight: "500" }}>Thinking…</Text>
          </PulsingView>
        ) : (
          <Text style={{ flexShrink: 0, color: p.foregroundMuted, fontSize: p.fontSize.sm, fontWeight: "500" }}>
            Thought
          </Text>
        )}
        {!expanded && preview !== "" ? (
          <Text
            numberOfLines={1}
            style={{ flex: 1, minWidth: 0, color: p.foregroundMuted, fontSize: p.fontSize.sm, opacity: 0.8 }}
          >
            {preview}
          </Text>
        ) : null}
      </Pressable>
      {expanded ? (
        <View
          style={{
            marginLeft: 12,
            paddingLeft: 10,
            paddingVertical: 4,
            borderLeftWidth: 2,
            borderLeftColor: active ? p.infoText : p.borderStrong,
          }}
        >
          <Text
            style={{
              color: p.foregroundMuted,
              fontSize: p.fontSize.sm,
              lineHeight: 18,
              ...codeTextStyle(),
            }}
          >
            {text.trim()}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function WorkingRow({ p }: { p: Palette }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6, paddingVertical: 4 }}>
      <SpinningIcon size={13} color={p.infoText} />
      <PulsingView>
        <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>Thinking…</Text>
      </PulsingView>
    </View>
  );
}

function toolStatusColor(status: ToolStatus, p: Palette): string {
  switch (status) {
    case "running":
      return p.infoText;
    case "failed":
      return p.statusDanger;
    case "completed":
    case "canceled":
      return p.foregroundMuted;
  }
}

function ToolGroupCard({ tools, p }: { tools: ToolMessage[]; p: Palette }) {
  const [expanded, setExpanded] = useState(false);
  const touch = useTouchTargets();

  if (tools.length === 1) {
    return (
      <View
        style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: tools[0].status === "failed" ? `${p.statusDanger}66` : p.border,
          backgroundColor: p.surface0,
          overflow: "hidden",
        }}
      >
        <ToolItemRow tool={tools[0]} p={p} />
      </View>
    );
  }

  const runningTool = tools.find((tool) => tool.status === "running");
  const failedCount = tools.filter((tool) => tool.status === "failed").length;
  const completedCount = tools.filter((tool) => tool.status === "completed").length;
  const breakdown = toolGroupBreakdown(tools);
  const headerIcon = runningTool !== undefined ? "Loader" : failedCount > 0 ? "TriangleAlert" : "Wrench";
  const headerIconColor =
    runningTool !== undefined ? p.infoText : failedCount > 0 ? p.statusDanger : p.foregroundMuted;

  return (
    <View
      style={{
        borderRadius: 8,
        borderWidth: 1,
        borderColor: failedCount > 0 ? `${p.statusDanger}66` : p.border,
        backgroundColor: p.surface0,
        overflow: "hidden",
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${expanded ? "Collapse" : "Expand"} ${tools.length} tool calls`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: touch ? 38 : 28,
          paddingHorizontal: 8,
          paddingVertical: 4,
          backgroundColor: pressed ? p.surface2 : "transparent",
        })}
      >
        <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={13} color={p.foregroundMuted} />
        {runningTool !== undefined ? (
          <SpinningIcon size={13} color={headerIconColor} />
        ) : (
          <Icon name={headerIcon} size={13} color={headerIconColor} />
        )}
        {runningTool !== undefined ? (
          <>
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: p.fontSize.sm, color: p.foreground }}>
              <Text style={{ fontWeight: "500" }}>{`${runningTool.verb} `}</Text>
              <Text style={{ fontFamily: p.mono, color: p.foregroundMuted }}>{runningTool.target}</Text>
            </Text>
            <Text style={{ flexShrink: 0, fontSize: p.fontSize.sm, color: p.foregroundMuted }}>
              {`${completedCount}/${tools.length}`}
            </Text>
          </>
        ) : (
          <>
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: p.fontSize.sm, color: p.foregroundMuted }}>
              <Text style={{ color: p.foreground, fontWeight: "500" }}>{`${tools.length} tool calls`}</Text>
              {breakdown === "" ? "" : ` · ${breakdown}`}
            </Text>
            {failedCount > 0 ? (
              <Text style={{ flexShrink: 0, fontSize: p.fontSize.sm, fontWeight: "500", color: p.statusDanger }}>
                {`${failedCount} failed`}
              </Text>
            ) : null}
          </>
        )}
      </Pressable>
      {expanded ? (
        <View style={{ borderTopWidth: 1, borderTopColor: p.border }}>
          {tools.map((tool, index) => (
            <View
              key={tool.key}
              style={index > 0 ? { borderTopWidth: 1, borderTopColor: p.border } : undefined}
            >
              <ToolItemRow tool={tool} p={p} indented />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function ToolItemRow({ tool, p, indented = false }: { tool: ToolMessage; p: Palette; indented?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const touch = useTouchTargets();
  const hasDetails = tool.sections.length > 0 || tool.errorText !== null;
  const statusColor = toolStatusColor(tool.status, p);
  const tooltip = tool.target === "" ? tool.verb : `${tool.verb}: ${tool.target}`;
  const attachTitle = useCallback((node: View | null) => setElementTitle(node, tooltip), [tooltip]);

  return (
    <View>
      <Pressable
        ref={attachTitle}
        disabled={!hasDetails}
        accessibilityRole="button"
        accessibilityLabel={`${tool.verb} ${tool.target}, ${tool.status}`}
        accessibilityState={hasDetails ? { expanded } : undefined}
        onPress={() => setExpanded((open) => !open)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          minHeight: touch ? 38 : 28,
          paddingLeft: indented ? 14 : 8,
          paddingRight: 8,
          paddingVertical: 4,
          backgroundColor: pressed && hasDetails ? p.surface2 : "transparent",
        })}
      >
        {hasDetails ? (
          <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={12} color={p.foregroundMuted} />
        ) : (
          <View style={{ width: 12 }} />
        )}
        <Icon
          name={TOOL_KIND_ICON[tool.toolKind]}
          size={13}
          color={tool.status === "failed" ? p.statusDanger : p.foregroundMuted}
        />
        <Text
          style={{
            flexShrink: 0,
            fontSize: p.fontSize.sm,
            fontWeight: "500",
            color: tool.status === "failed" ? p.statusDanger : p.foreground,
          }}
        >
          {tool.verb}
        </Text>
        {tool.target === "" ? null : (
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{
              flex: 1,
              minWidth: 0,
              fontFamily: p.mono,
              fontSize: p.fontSize.sm,
              color: p.foregroundMuted,
            }}
          >
            {tool.target}
          </Text>
        )}
        {tool.target === "" ? <View style={{ flex: 1 }} /> : null}
        {tool.meta === null ? null : (
          <Text
            numberOfLines={1}
            style={{
              flexShrink: 0,
              fontFamily: p.mono,
              fontSize: p.fontSize.sm,
              color: tool.status === "failed" ? p.statusDanger : p.foregroundMuted,
            }}
          >
            {tool.meta}
          </Text>
        )}
        {tool.status === "running" ? (
          <SpinningIcon size={13} color={statusColor} />
        ) : (
          <Icon name={TOOL_STATUS_ICON[tool.status]} size={13} color={statusColor} />
        )}
      </Pressable>
      {expanded && hasDetails ? (
        <View style={{ gap: 6, paddingHorizontal: indented ? 16 : 10, paddingBottom: 8, paddingTop: 2 }}>
          {tool.errorText === null ? null : (
            <View
              style={{
                borderRadius: 6,
                borderWidth: 1,
                borderColor: `${p.statusDanger}66`,
                backgroundColor: p.dangerTint,
                padding: 8,
              }}
            >
              <Text
                style={{
                  fontFamily: p.mono,
                  fontSize: p.fontSize.code,
                  lineHeight: p.codeLineHeight,
                  color: p.statusDanger,
                  ...codeTextStyle(),
                }}
              >
                {tool.errorText}
              </Text>
            </View>
          )}
          {tool.sections.map((section, index) => (
            <View key={`${section.label}:${index}`} style={{ gap: 3 }}>
              <Text style={{ fontSize: p.fontSize.sm, fontWeight: "500", color: p.foregroundMuted }}>
                {section.label}
              </Text>
              <ScrollView
                nestedScrollEnabled
                style={{
                  maxHeight: 180,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: p.border,
                  backgroundColor: p.codeBg,
                  ...containScrollStyle(),
                }}
                contentContainerStyle={{ padding: 8 }}
              >
                <Text
                  style={{
                    fontFamily: section.mono ? p.mono : undefined,
                    fontSize: section.mono ? p.fontSize.code : p.fontSize.sm,
                    lineHeight: section.mono ? p.codeLineHeight : 18,
                    color: p.foreground,
                    ...codeTextStyle(),
                  }}
                >
                  {section.text}
                </Text>
              </ScrollView>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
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
    <View
      accessibilityRole="alert"
      style={{
        gap: 6,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: `${p.statusWarning}80`,
        backgroundColor: "transparent",
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="ShieldAlert" size={14} color={p.statusWarning} />
        <Text style={{ flex: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500" }}>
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
      <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500" }}>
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
