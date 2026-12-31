import { useComposers, usePaseo, useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLines } from "../shared/anchor.js";
import { type ThreadView, updateThreadRpc } from "../shared/contracts.js";
import { buildHandoff, type ChatMessage } from "./models/chat.js";
import { InlineNotice, PillButton, SegmentedPill, useTouchTargets } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";
import { errorText } from "./use-diff.js";

export type SendTarget =
  | { kind: "thread"; thread: ThreadView; messages: ChatMessage[] }
  | { kind: "direct"; path: string; lineRange: string; prefillText: string };

export interface SendModalProps {
  target: SendTarget | null;
  mainAgentId: string | null;
  mainAgentTitle: string;
  mainAgentRunning: boolean;
  theme: PluginTheme;
  onClose(): void;
  onSent(target: SendTarget): void;
}

const KIND_OPTIONS = [
  { value: "summary", label: "Summary" },
  { value: "note", label: "Last message only" },
] as const;

export function SendModal(props: SendModalProps) {
  const { target, onClose } = props;
  return (
    <Modal title="Send to main chat" open={target !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
        {target === null ? null : <SendModalBody {...props} target={target} />}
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
  onSent,
}: SendModalProps & { target: SendTarget }) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const paseo = usePaseo();
  const toast = useToast();
  const updateThread = useRpc(updateThreadRpc);
  const mainComposer = useComposers({ agentId: mainAgentId ?? "" })[0];
  const [kind, setKind] = useState<"summary" | "note">("summary");
  const [text, setText] = useState(() =>
    target.kind === "thread" ? buildHandoff(target.thread, target.messages, "summary") : target.prefillText,
  );
  const [resolveAfter, setResolveAfter] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const anchorLabel =
    target.kind === "thread"
      ? `${target.thread.anchor.path} · ${formatLines(target.thread.anchor.startLine, target.thread.anchor.endLine)}`
      : `${target.path} · ${target.lineRange}`;
  const canSend = mainAgentId !== null && text.trim() !== "" && !busy;

  const deliver = (task: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    task()
      .then(() => {
        toast.show(done, { variant: "success" });
        onSent(target);
        onClose();
        // The message is already out, so a failure here must not look like a failed send.
        if (target.kind === "thread" && resolveAfter && target.thread.status === "open") {
          return updateThread({ threadId: target.thread.id, status: "resolved" }).then(
            () => onSent(target),
            (err) => toast.error(`Sent, but could not resolve the thread: ${errorText(err)}`),
          );
        }
      })
      .catch((err) => setError(errorText(err)))
      .finally(() => setBusy(false));
  };

  const send = () => {
    if (mainAgentId === null) return;
    deliver(
      () => paseo.agents.ref(mainAgentId).send(text.trim(), { activeTurnBehavior: "queue" }),
      mainAgentRunning ? `Queued for ${mainAgentTitle}` : `Sent to ${mainAgentTitle}`,
    );
  };
  const addToDraft = () => {
    if (mainComposer === undefined) return;
    deliver(async () => mainComposer.insertText(text.trim()), `Added to the draft in ${mainAgentTitle}`);
  };

  return (
    <>
      {mainAgentId === null ? (
        <InlineNotice
          tone="warning"
          text="No chat is selected. Pick one under Context in the ⋯ menu above the diff."
          theme={theme}
        />
      ) : (
        <Text style={{ color: p.foreground, fontSize: p.fontSize.base }}>
          {`To ${mainAgentTitle}`}
          <Text style={{ color: p.foregroundMuted }}>
            {mainAgentRunning ? " · Running, so the message waits for its turn" : " · Idle"}
          </Text>
        </Text>
      )}
      <Text
        numberOfLines={1}
        ellipsizeMode="head"
        style={{ color: p.foregroundMuted, fontFamily: p.mono, fontSize: p.fontSize.sm }}
      >
        {anchorLabel}
      </Text>
      {target.kind === "thread" ? (
        <View style={{ flexDirection: "row" }}>
          <SegmentedPill
            options={KIND_OPTIONS}
            value={kind}
            onChange={(next) => {
              setKind(next);
              setText(buildHandoff(target.thread, target.messages, next));
            }}
            theme={theme}
          />
        </View>
      ) : null}
      <TextInput
        multiline
        value={text}
        onChangeText={setText}
        placeholder="Message to the main chat…"
        placeholderTextColor={p.foregroundMuted}
        accessibilityLabel="Message"
        style={{
          minHeight: 120,
          maxHeight: 280,
          textAlignVertical: "top",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: p.borderStrong,
          backgroundColor: p.surface2,
          color: p.foreground,
          fontSize: touch ? 16 : p.fontSize.base,
          paddingHorizontal: 10,
          paddingVertical: 8,
        }}
      />
      {target.kind === "thread" && target.thread.status === "open" ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: resolveAfter }}
          onPress={() => setResolveAfter((current) => !current)}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: touch ? 44 : 24 }}
        >
          <Icon
            name={resolveAfter ? "SquareCheck" : "Square"}
            size={14}
            color={resolveAfter ? p.foreground : p.foregroundMuted}
          />
          <Text style={{ color: p.foreground, fontSize: p.fontSize.base }}>Resolve the thread after sending</Text>
        </Pressable>
      ) : null}
      {error === null ? null : <InlineNotice tone="danger" text={error} theme={theme} />}
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
        {mainComposer === undefined ? null : (
          <PillButton
            tone="secondary"
            size="md"
            label="Add to draft"
            disabled={!canSend}
            onPress={addToDraft}
            theme={theme}
          />
        )}
        <PillButton
          tone="primary"
          size="md"
          icon="Send"
          label={busy ? "Sending…" : mainAgentRunning ? "Queue message" : "Send now"}
          disabled={!canSend}
          onPress={send}
          theme={theme}
        />
      </View>
    </>
  );
}
