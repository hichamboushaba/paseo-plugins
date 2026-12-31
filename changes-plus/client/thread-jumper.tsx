import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLines, scopeLabel } from "../shared/anchor.js";
import type { ThreadView } from "../shared/contracts.js";
import { threadStatus } from "./models/thread-status.js";
import { IconButton, SegmentedPill, StatusDot, useTouchTargets } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";

export interface JumperThread {
  thread: ThreadView;
  group: "here" | "other" | "outdated";
  startLine: number;
  endLine: number;
}

export interface ThreadJumperProps {
  open: boolean;
  /** Docked next to the code when there is room, floating over it when there is not. */
  placement: "docked" | "overlay" | "modal";
  threads: JumperThread[];
  theme: PluginTheme;
  onClose(): void;
  onSelect(threadId: string): void;
}

export const JUMPER_WIDTH = 340;
const FILTER_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
] as const;
const GROUPS = [
  { id: "here", title: "In this diff" },
  { id: "outdated", title: "Outdated: the lines changed" },
  { id: "other", title: "In other changes" },
] as const;

export function ThreadJumper(props: ThreadJumperProps) {
  const p = palette(props.theme);
  if (props.placement === "modal") {
    return (
      <Modal title="Threads" open={props.open} onOpenChange={(next) => (next ? undefined : props.onClose())}>
        <Modal.Content scrollable={false} style={{ flex: 1 }} contentContainerStyle={{ flex: 1, padding: 12, gap: 8 }}>
          <JumperBody {...props} />
        </Modal.Content>
      </Modal>
    );
  }
  if (!props.open) return null;
  return (
    <View
      style={{
        ...(props.placement === "overlay"
          ? { position: "absolute", top: 0, right: 0, bottom: 0, zIndex: 30, maxWidth: "100%" }
          : { minHeight: 0 }),
        width: JUMPER_WIDTH,
        gap: 8,
        padding: 8,
        borderLeftWidth: 1,
        borderLeftColor: p.border,
        backgroundColor: p.surface1,
      }}
    >
      <JumperBody {...props} />
    </View>
  );
}

function JumperBody({ placement, threads, theme, onClose, onSelect }: ThreadJumperProps) {
  const p = palette(theme);
  const [filter, setFilter] = useState<"open" | "resolved">("open");
  const shown = threads.filter((entry) => entry.thread.status === filter);
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <SegmentedPill options={FILTER_OPTIONS} value={filter} onChange={(value) => setFilter(value)} theme={theme} />
        {placement === "modal" ? null : <IconButton icon="X" label="Close threads" onPress={onClose} theme={theme} />}
      </View>
      <ScrollView style={{ flex: 1, minHeight: 0 }}>
        {shown.length === 0 ? (
          <Text style={{ padding: 10, color: p.foregroundMuted, fontSize: p.fontSize.sm, lineHeight: 18 }}>
            {filter === "open"
              ? "No open threads. Select line numbers in the diff to start one."
              : "No resolved threads."}
          </Text>
        ) : null}
        {GROUPS.map((group) => {
          const entries = shown.filter((entry) => entry.group === group.id);
          if (entries.length === 0) return null;
          return (
            <View key={group.id}>
              <Text
                style={{
                  color: p.foregroundMuted,
                  fontSize: p.fontSize.sm,
                  fontWeight: "600",
                  paddingHorizontal: 8,
                  paddingTop: 10,
                  paddingBottom: 4,
                }}
              >
                {group.title}
              </Text>
              {entries.map((entry) => (
                <JumperRow key={entry.thread.id} entry={entry} theme={theme} onSelect={onSelect} />
              ))}
            </View>
          );
        })}
      </ScrollView>
    </>
  );
}

function JumperRow({
  entry,
  theme,
  onSelect,
}: {
  entry: JumperThread;
  theme: PluginTheme;
  onSelect(threadId: string): void;
}) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const { thread } = entry;
  const status = threadStatus(thread);
  const details = [
    status.label === "Open" ? null : status.label,
    thread.mode === "edit" ? "Edit" : null,
    entry.group === "other" ? scopeLabel(thread.anchor.scope) : null,
  ].filter(Boolean);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => onSelect(thread.id)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: touch ? 56 : 44,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: pressed ? p.surface2 : "transparent",
      })}
    >
      <StatusDot tone={status.tone} theme={theme} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text numberOfLines={2} style={{ color: p.foreground, fontSize: p.fontSize.base }}>
          {thread.title}
        </Text>
        <Text numberOfLines={1} ellipsizeMode="head" style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
          {`${thread.anchor.path}:${formatLines(entry.startLine, entry.endLine)}`}
        </Text>
        {details.length === 0 ? null : (
          <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>{details.join(" · ")}</Text>
        )}
      </View>
      <Icon name="ChevronRight" size={14} color={p.foregroundMuted} />
    </Pressable>
  );
}
