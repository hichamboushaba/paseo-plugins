import { useRpc } from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { type RefObject, useEffect, useRef, useState } from "react";
import { Pressable, Text, type TextInput as NativeTextInput, View } from "react-native";
import { buildAnchor, formatLines } from "../shared/anchor.js";
import { createThreadRpc, type DiffFile, type DiffLine, type DiffScope, type ThreadMode } from "../shared/contracts.js";
import { CodeQuote } from "./code-quote.js";
import { ContextOptions } from "./context-options.js";
import type { ResolvedModelDisplay } from "./models/model-label.js";
import { adjustSelection, type Selection } from "./models/selection.js";
import { IconButton, InlineNotice, ModelChip, PillButton, SegmentedPill } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";
import { errorText } from "./use-diff.js";
import { growingInputProps, growingInputStyle, isEscapeKey, isSubmitKey } from "./web.js";

export const MODE_OPTIONS = [
  { value: "ask", label: "Ask" },
  { value: "edit", label: "Edit" },
] as const;

export interface ComposerProps {
  /** Sheets hide the diff, so they quote the lines and offer buttons to change the range. */
  inSheet: boolean;
  workspaceId: string;
  file: DiffFile;
  scope: DiffScope;
  selection: Selection;
  availableLines: number[];
  expanded: Record<number, string> | undefined;
  agentIds: string[];
  mainAgentId: string | null;
  contextLabel: string;
  model: ResolvedModelDisplay | null;
  editBlocked: string | null;
  draft: string;
  mode: ThreadMode;
  /** Set to true to focus the input once. Scrolling the row back into view must not steal focus. */
  focusRequest: RefObject<boolean>;
  theme: PluginTheme;
  onChangeSelection(selection: Selection): void;
  onChangeContext(agentId: string | null): void;
  onChangeDraft(text: string): void;
  onChangeMode(mode: ThreadMode): void;
  onCancel(): void;
  onSendToMainChat(lineRange: string, prefillText: string): void;
  onCreated(threadId: string): void;
}

function quotedLines(file: DiffFile, selection: Selection, lines: string[]): Pick<DiffLine, "type" | "text">[] {
  const changed = file.hunks
    .flatMap((hunk) => hunk.lines)
    .filter((line) => {
      const number = selection.side === "old" ? line.oldLine : line.newLine;
      return number !== null && number >= selection.from && number <= selection.to;
    });
  return changed.length === lines.length ? changed : lines.map((text) => ({ type: "context", text }));
}

export function Composer({
  inSheet,
  workspaceId,
  file,
  scope,
  selection,
  availableLines,
  expanded,
  agentIds,
  mainAgentId,
  contextLabel,
  model,
  editBlocked,
  draft,
  mode,
  focusRequest,
  theme,
  onChangeSelection,
  onChangeContext,
  onChangeDraft,
  onChangeMode,
  onCancel,
  onSendToMainChat,
  onCreated,
}: ComposerProps) {
  const p = palette(theme);
  const createThread = useRpc(createThreadRpc);
  const inputRef = useRef<NativeTextInput>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [choosingContext, setChoosingContext] = useState(false);

  useEffect(() => {
    if (!focusRequest.current) return;
    focusRequest.current = false;
    inputRef.current?.focus();
  });

  const lineRange = formatLines(selection.from, selection.to);
  const anchor = buildAnchor(file, scope, selection.side, selection.from, selection.to, expanded);

  const startThread = () => {
    const prompt = draft.trim();
    if (!prompt || submitting || (mode === "edit" && editBlocked !== null)) return;
    if (anchor === null) {
      setError("These lines are no longer in the diff. Select them again.");
      return;
    }
    setSubmitting(true);
    setError(null);
    createThread({ workspaceId, anchor, prompt, mainAgentId, mode })
      .then((result) => onCreated(result.threadId))
      .catch((err) => setError(errorText(err)))
      .finally(() => setSubmitting(false));
  };

  const sendToMainChat = () => {
    const quote = (anchor?.lines ?? []).slice(0, 6).map((line) => `> ${line}`);
    const body = draft.trim();
    const parts = [`From an inline diff review comment on ${selection.path} (${lineRange}):`, ...quote];
    if (body !== "") {
      if (quote.length > 0) parts.push("");
      parts.push(body);
    }
    onSendToMainChat(lineRange, parts.join("\n"));
  };

  const step = (edge: "start" | "end", delta: -1 | 1) => {
    const next = adjustSelection(selection, availableLines, edge, delta);
    return {
      disabled: next === selection || submitting,
      onPress: () => onChangeSelection(next),
    };
  };

  return (
    <View
      style={
        inSheet
          ? { gap: 12 }
          : {
              margin: 8,
              padding: 10,
              gap: 8,
              maxWidth: 760,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: p.border,
              backgroundColor: p.surface1,
            }
      }
    >
      {inSheet ? (
        <>
          <CodeQuote
            title={`${selection.path} · ${lineRange}`}
            lines={quotedLines(file, selection, anchor?.lines ?? [])}
            maxLines={6}
            theme={theme}
          />
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <RangeStepper label="First line" previous={step("start", -1)} next={step("start", 1)} theme={theme} />
            <RangeStepper label="Last line" previous={step("end", -1)} next={step("end", 1)} theme={theme} />
          </View>
        </>
      ) : null}

      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {inSheet ? null : (
          <Text style={{ flexShrink: 0, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500" }}>
            {`Comment on ${lineRange}`}
          </Text>
        )}
        {model === null ? null : <ModelChip model={model} theme={theme} />}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Context: ${contextLabel}. Change`}
          accessibilityState={{ expanded: choosingContext }}
          onPress={() => setChoosingContext((open) => !open)}
          style={{
            flexShrink: 1,
            minWidth: 0,
            minHeight: inSheet ? 44 : 24,
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            marginLeft: inSheet ? 0 : "auto",
          }}
        >
          <Icon name="Bot" size={14} color={p.foregroundMuted} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
            {`Context: ${contextLabel}`}
          </Text>
          <Icon name={choosingContext ? "ChevronUp" : "ChevronDown"} size={14} color={p.foregroundMuted} />
        </Pressable>
      </View>
      {choosingContext ? (
        <View style={{ borderRadius: 8, borderWidth: 1, borderColor: p.border, padding: 4 }}>
          <ContextOptions
            agentIds={agentIds}
            mainAgentId={mainAgentId}
            theme={theme}
            onSelect={(agentId) => {
              setChoosingContext(false);
              onChangeContext(agentId);
            }}
          />
        </View>
      ) : null}

      <TextInput
        ref={inputRef}
        {...growingInputProps()}
        multiline
        value={draft}
        onChangeText={onChangeDraft}
        onKeyPress={(event) => {
          if (isSubmitKey(event)) {
            event.preventDefault();
            startThread();
          } else if (isEscapeKey(event)) {
            onCancel();
          }
        }}
        placeholder={mode === "edit" ? "Describe a small change…" : "Ask about these lines…"}
        placeholderTextColor={p.foregroundMuted}
        accessibilityLabel="Comment"
        style={{
          minHeight: 72,
          maxHeight: 180,
          textAlignVertical: "top",
          borderRadius: 8,
          borderWidth: 1,
          borderColor: p.borderStrong,
          backgroundColor: p.surface2,
          color: p.foreground,
          fontSize: inSheet ? 16 : p.fontSize.base,
          paddingHorizontal: 10,
          paddingVertical: 8,
          ...growingInputStyle(),
        }}
      />

      {mode === "edit" && editBlocked !== null ? <InlineNotice tone="warning" text={editBlocked} theme={theme} /> : null}
      {error === null ? null : <InlineNotice tone="danger" text={error} theme={theme} />}

      <View
        style={
          inSheet
            ? { gap: 8 }
            : { flexDirection: "row-reverse", flexWrap: "wrap", alignItems: "center", gap: 8 }
        }
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
          {inSheet ? null : (
            <PillButton tone="ghost" label="Cancel" disabled={submitting} onPress={onCancel} theme={theme} />
          )}
          <SegmentedPill
            options={MODE_OPTIONS}
            value={mode}
            disabled={submitting}
            onChange={onChangeMode}
            theme={theme}
          />
          <PillButton
            tone="primary"
            size={inSheet ? "md" : "sm"}
            label={submitting ? "Starting…" : "Start thread"}
            disabled={submitting || draft.trim() === "" || (mode === "edit" && editBlocked !== null)}
            onPress={startThread}
            theme={theme}
          />
        </View>
        {inSheet ? null : <View style={{ flex: 1 }} />}
        {mainAgentId === null ? null : (
          <PillButton
            tone="ghost"
            icon="ArrowUpRight"
            label="Send to main chat"
            disabled={submitting}
            onPress={sendToMainChat}
            theme={theme}
          />
        )}
      </View>
    </View>
  );
}

interface Step {
  disabled: boolean;
  onPress(): void;
}

function RangeStepper({
  label,
  previous,
  next,
  theme,
}: {
  label: string;
  previous: Step;
  next: Step;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm, marginRight: 4 }}>{label}</Text>
      <IconButton icon="ArrowUp" label={`Move ${label.toLowerCase()} up`} {...previous} theme={theme} />
      <IconButton icon="ArrowDown" label={`Move ${label.toLowerCase()} down`} {...next} theme={theme} />
    </View>
  );
}
