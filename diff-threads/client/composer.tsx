import { useRpc } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Text, TextInput, View } from "react-native";
import { buildAnchor, formatLines } from "../shared/anchor.js";
import { createThreadRpc, type DiffFile, type DiffScope } from "../shared/contracts.js";
import type { Selection } from "./models/selection.js";
import { InlineNotice, PillButton, StatusBadge } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";

export interface ComposerProps {
  workspaceId: string;
  file: DiffFile;
  scope: DiffScope;
  selection: Selection;
  mainAgentId: string | null;
  contextLabel: string;
  draft: string;
  theme: PluginTheme;
  onChangeDraft(text: string): void;
  onCancel(): void;
  onSendToMainChat(prefillText: string): void;
  onCreated(threadId: string): void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function Composer({
  workspaceId,
  file,
  scope,
  selection,
  mainAgentId,
  contextLabel,
  draft,
  theme,
  onChangeDraft,
  onCancel,
  onSendToMainChat,
  onCreated,
}: ComposerProps) {
  const p = palette(theme);
  const createThread = useRpc(createThreadRpc);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lineRange = formatLines(selection.from, selection.to);
  const count = selection.to - selection.from + 1;
  const countLabel = count === 1 ? "1 line" : `${count} lines`;

  const startThread = () => {
    const prompt = draft.trim();
    if (!prompt || submitting) return;
    const anchor = buildAnchor(file, scope, selection.side, selection.from, selection.to);
    if (anchor === null) {
      setError("Could not anchor the selected lines in this diff.");
      return;
    }
    setSubmitting(true);
    setError(null);
    void createThread({ workspaceId, anchor, prompt, mainAgentId })
      .then((result) => {
        onChangeDraft("");
        onCreated(result.threadId);
      })
      .catch((err) => {
        setError(errorText(err));
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  const sendDirectToMain = () => {
    const anchor = buildAnchor(file, scope, selection.side, selection.from, selection.to);
    const lines: string[] = [`${selection.path} ${lineRange}`];
    if (anchor !== null) {
      for (const line of anchor.lines.slice(0, 6)) {
        lines.push(`> ${line}`);
      }
    }
    const trimmed = draft.trim();
    if (trimmed.length > 0) lines.push(trimmed);
    onSendToMainChat(lines.join("\n"));
  };

  return (
    <View
      style={{
        marginVertical: 6,
        marginHorizontal: 8,
        padding: 10,
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface1,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}>
          {`New thread · ${lineRange}`}
        </Text>
        <StatusBadge tone="neutral" label={countLabel} theme={theme} />
        <View style={{ flex: 1, minWidth: 8 }} />
        <StatusBadge
          tone={mainAgentId === null ? "neutral" : "accent"}
          icon="Bot"
          label={mainAgentId === null ? "Diff only" : `Context: ${contextLabel}`}
          theme={theme}
        />
      </View>

      {error === null ? null : <InlineNotice tone="danger" text={error} theme={theme} />}

      <TextInput
        multiline
        value={draft}
        onChangeText={onChangeDraft}
        placeholder="Ask a question or request a small change…"
        placeholderTextColor={p.foregroundMuted}
        style={{
          minHeight: 72,
          maxHeight: 180,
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

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
        <PillButton tone="ghost" size="sm" label="Cancel" disabled={submitting} onPress={onCancel} theme={theme} />
        <PillButton
          tone="secondary"
          size="sm"
          icon="ArrowUpRight"
          label="Send to main chat"
          disabled={mainAgentId === null || submitting}
          onPress={sendDirectToMain}
          theme={theme}
        />
        <PillButton
          tone="primary"
          size="sm"
          icon="MessageSquarePlus"
          label={submitting ? "Starting…" : "Start thread"}
          disabled={submitting || draft.trim().length === 0}
          onPress={startThread}
          theme={theme}
        />
      </View>
    </View>
  );
}
