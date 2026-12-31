import { type PluginComposer, useComposers, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLines } from "../shared/anchor.js";
import { type ThreadView, updateThreadRpc } from "../shared/contracts.js";
import { buildHandoff, type ChatMessage } from "./models/chat.js";
import { InlineNotice, PillButton, SegmentedPill, StatusBadge } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";

export type SendTarget =
  | { kind: "thread"; thread: ThreadView; messages: ChatMessage[] }
  | { kind: "direct"; path: string; lineRange: string; prefillText: string };

export interface SendModalProps {
  open: boolean;
  target: SendTarget | null;
  mainAgentId: string | null;
  mainAgentTitle: string;
  mainAgentRunning: boolean;
  theme: PluginTheme;
  onClose(): void;
  onResolved(): void;
}

const KIND_OPTIONS = [
  { value: "summary", label: "Distilled takeaway" },
  { value: "note", label: "My final note only" },
];

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function SendModal(props: SendModalProps) {
  const { open, target, onClose } = props;
  const bodyKey =
    target === null
      ? "closed"
      : target.kind === "thread"
        ? `thread:${target.thread.id}`
        : `direct:${target.path}:${target.lineRange}`;
  return (
    <Modal title="Send to main chat" open={open && target !== null} onOpenChange={(next) => { if (!next) onClose(); }}>
      <Modal.Content>
        {open && target !== null ? (
          <SendModalBody key={bodyKey} {...props} target={target} />
        ) : null}
      </Modal.Content>
    </Modal>
  );
}

function SendModalBody({
  target,
  mainAgentId,
  mainAgentTitle,
  mainAgentRunning,
  theme,
  onClose,
  onResolved,
}: SendModalProps & { target: SendTarget }) {
  const p = palette(theme);
  const paseo = usePaseo();
  const updateThread = useRpc(updateThreadRpc);
  const [handoffKind, setHandoffKind] = useState<"summary" | "note">("summary");
  const [text, setText] = useState(() =>
    target.kind === "thread" ? buildHandoff(target.thread, target.messages, "summary") : target.prefillText,
  );
  const [resolveAfter, setResolveAfter] = useState(target.kind === "thread");
  const [busy, setBusy] = useState(false);
  const [composerMissing, setComposerMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const anchorLabel =
    target.kind === "thread"
      ? `${target.thread.anchor.path} · ${formatLines(target.thread.anchor.startLine, target.thread.anchor.endLine)}`
      : `${target.path} · ${target.lineRange}`;

  const canSend = mainAgentId !== null && text.trim().length > 0 && !busy;

  const changeKind = (value: string) => {
    if (target.kind !== "thread") return;
    const next: "summary" | "note" = value === "note" ? "note" : "summary";
    setHandoffKind(next);
    setText(buildHandoff(target.thread, target.messages, next));
  };

  const maybeResolve = async () => {
    if (target.kind === "thread" && resolveAfter && target.thread.status !== "resolved") {
      await updateThread({ threadId: target.thread.id, status: "resolved" });
      onResolved();
    }
  };

  const sendQueued = () => {
    if (mainAgentId === null || !canSend) return;
    const payload = text.trim();
    setBusy(true);
    setError(null);
    setComposerMissing(false);
    void (async () => {
      await paseo.agents.ref(mainAgentId).send(payload, { activeTurnBehavior: "queue" });
      await maybeResolve();
      onClose();
    })()
      .catch((err) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const insertIntoDraft = (composer: PluginComposer | undefined) => {
    if (!canSend) return;
    if (composer === undefined) {
      setComposerMissing(true);
      return;
    }
    const payload = text.trim();
    setBusy(true);
    setError(null);
    setComposerMissing(false);
    void (async () => {
      composer.insertText(payload);
      await composer.focus();
      await maybeResolve();
      onClose();
    })()
      .catch((err) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const toggleResolve = () => setResolveAfter((current) => !current);

  return (
    <View style={{ gap: 12 }}>
      {mainAgentId === null ? (
        <InlineNotice
          tone="warning"
          text="No main agent selected. Choose a main agent from Context in the top bar first."
          theme={theme}
        />
      ) : (
        <StatusBadge
          tone={mainAgentRunning ? "warning" : "success"}
          icon="Bot"
          label={`Main agent: ${mainAgentTitle} · ${mainAgentRunning ? "Running — will queue" : "Idle"}`}
          theme={theme}
        />
      )}

      <StatusBadge tone="neutral" mono label={anchorLabel} theme={theme} />

      {target.kind === "thread" ? (
        <SegmentedPill options={KIND_OPTIONS} value={handoffKind} onChange={changeKind} theme={theme} />
      ) : null}

      <TextInput
        multiline
        value={text}
        onChangeText={setText}
        placeholder="Message to send to the main agent…"
        placeholderTextColor={p.foregroundMuted}
        style={{
          minHeight: 120,
          maxHeight: 280,
          textAlignVertical: "top",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: p.border,
          backgroundColor: p.surface2,
          color: p.foreground,
          fontSize: p.fontSize.sm,
          paddingHorizontal: 10,
          paddingVertical: 8,
        }}
      />

      {target.kind === "thread" ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: resolveAfter }}
          onPress={toggleResolve}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start" }}
        >
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: 4,
              borderWidth: 1,
              borderColor: resolveAfter ? p.accent : p.border,
              backgroundColor: resolveAfter ? p.accent : p.surface2,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {resolveAfter ? <Icon name="Check" size={12} color={p.accentForeground} /> : null}
          </View>
          <Text style={{ color: p.foreground, fontSize: p.fontSize.sm }}>
            Mark thread resolved after sending
          </Text>
        </Pressable>
      ) : null}

      {composerMissing ? (
        <InlineNotice
          tone="info"
          text="Main chat composer isn't open. Use Send now (queued) instead."
          theme={theme}
        />
      ) : null}

      {error === null ? null : <InlineNotice tone="danger" text={error} theme={theme} />}

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
        <PillButton tone="ghost" size="md" label="Cancel" disabled={busy} onPress={onClose} theme={theme} />
        {mainAgentId === null ? (
          <PillButton
            tone="secondary"
            size="md"
            label="Add to main chat draft"
            disabled
            onPress={() => undefined}
            theme={theme}
          />
        ) : (
          <DraftInsertButton
            agentId={mainAgentId}
            disabled={!canSend}
            theme={theme}
            onPress={insertIntoDraft}
          />
        )}
        <PillButton
          tone="primary"
          size="md"
          icon="Send"
          label={busy ? "Sending…" : "Send now (queued)"}
          disabled={!canSend}
          onPress={sendQueued}
          theme={theme}
        />
      </View>
    </View>
  );
}

function DraftInsertButton({
  agentId,
  disabled,
  theme,
  onPress,
}: {
  agentId: string;
  disabled: boolean;
  theme: PluginTheme;
  onPress(composer: PluginComposer | undefined): void;
}) {
  const composers = useComposers({ agentId });
  return (
    <PillButton
      tone="secondary"
      size="md"
      label="Add to main chat draft"
      disabled={disabled}
      onPress={() => onPress(composers[0])}
      theme={theme}
    />
  );
}
