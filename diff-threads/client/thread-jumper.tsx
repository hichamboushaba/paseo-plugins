import { useRpc } from "@getpaseo/plugin/client";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { formatLines, placeThread, scopeLabel } from "../shared/anchor.js";
import {
  type DiffFile,
  type DiffHunk,
  type DiffLine,
  type DiffScope,
  type ThreadView,
  updateThreadRpc,
} from "../shared/contracts.js";
import { InlineNotice, PillButton, SegmentedPill, StatusBadge } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";

export const JUMPER_WIDTH = 340;

const FILTER_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "resolved", label: "Resolved" },
];

const LINE_MARKER: Record<DiffLine["type"], string> = { add: "+", remove: "-", context: " " };

export interface ThreadJumperProps {
  open: boolean;
  asModal: boolean;
  threads: ThreadView[];
  scope: DiffScope;
  files: DiffFile[];
  theme: PluginTheme;
  onClose(): void;
  onJumpHere(thread: ThreadView): void;
  onJumpOther(thread: ThreadView): void;
  onMutated(): void;
}

interface PlacedEntry {
  thread: ThreadView;
  startLine: number;
  endLine: number;
  movedFrom: string | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lineBg(type: DiffLine["type"], p: Palette): string {
  switch (type) {
    case "add":
      return p.addBg;
    case "remove":
      return p.delBg;
    case "context":
      return "transparent";
  }
}

export function ThreadJumper(props: ThreadJumperProps) {
  if (!props.open) return null;
  if (props.asModal) {
    return (
      <Modal title="Threads" open={props.open} onOpenChange={(next) => { if (!next) props.onClose(); }}>
        <Modal.Content scrollable={false} style={{ flex: 1 }}>
          <JumperBody {...props} showHeader={false} />
        </Modal.Content>
      </Modal>
    );
  }
  const p = palette(props.theme);
  return (
    <View
      style={{
        width: JUMPER_WIDTH,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface1,
        padding: 10,
      }}
    >
      <JumperBody {...props} showHeader />
    </View>
  );
}

function JumperBody({
  threads,
  scope,
  files,
  theme,
  showHeader,
  onClose,
  onJumpHere,
  onJumpOther,
  onMutated,
}: ThreadJumperProps & { showHeader: boolean }) {
  const p = palette(theme);
  const updateThread = useRpc(updateThreadRpc);
  const [statusFilter, setStatusFilter] = useState<"open" | "resolved">("open");
  const [expandedHunks, setExpandedHunks] = useState<Record<string, boolean>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const here: PlacedEntry[] = [];
    const other: ThreadView[] = [];
    const outdated: ThreadView[] = [];

    for (const thread of threads) {
      if (thread.status !== statusFilter) continue;
      const placement = placeThread(thread.anchor, scope, files);
      if (placement.kind === "here") {
        here.push({
          thread,
          startLine: placement.startLine,
          endLine: placement.endLine,
          movedFrom: placement.movedFrom,
        });
      } else if (placement.kind === "other") {
        other.push(thread);
      } else {
        outdated.push(thread);
      }
    }
    return { here, other, outdated };
  }, [threads, statusFilter, scope, files]);

  const changeFilter = (value: string) => setStatusFilter(value === "resolved" ? "resolved" : "open");

  const toggleHunk = (threadId: string) => {
    setExpandedHunks((current) => ({ ...current, [threadId]: !current[threadId] }));
  };

  const toggleResolve = (thread: ThreadView) => {
    const next = thread.status === "open" ? "resolved" : "open";
    setBusyId(thread.id);
    setError(null);
    void updateThread({ threadId: thread.id, status: next })
      .then(() => {
        onMutated();
      })
      .catch((err) => {
        setError(errorText(err));
      })
      .finally(() => {
        setBusyId(null);
      });
  };

  const isEmpty =
    grouped.here.length === 0 && grouped.other.length === 0 && grouped.outdated.length === 0;

  return (
    <View style={{ flex: 1, gap: 10 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        {showHeader ? (
          <Text style={{ color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}>Threads</Text>
        ) : null}
        <SegmentedPill options={FILTER_OPTIONS} value={statusFilter} onChange={changeFilter} theme={theme} />
        {showHeader ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close threads drawer"
            onPress={onClose}
            style={{ padding: 4 }}
          >
            <Icon name="X" size={14} color={p.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>

      {error === null ? null : <InlineNotice tone="danger" text={error} theme={theme} />}

      {isEmpty ? (
        <InlineNotice
          tone="info"
          text={statusFilter === "open" ? "No open threads." : "No resolved threads."}
          theme={theme}
        />
      ) : (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 12 }}>
          {grouped.here.length === 0 ? null : (
            <Section title={`Here (${grouped.here.length})`} p={p}>
              {grouped.here.map((entry) => (
                <HereRow
                  key={entry.thread.id}
                  entry={entry}
                  theme={theme}
                  p={p}
                  onSelect={onJumpHere}
                />
              ))}
            </Section>
          )}

          {grouped.other.length === 0 ? null : (
            <Section title={`Other scopes (${grouped.other.length})`} p={p}>
              {grouped.other.map((thread) => (
                <OtherScopeRow
                  key={thread.id}
                  thread={thread}
                  theme={theme}
                  p={p}
                  onSelect={onJumpOther}
                />
              ))}
            </Section>
          )}

          {grouped.outdated.length === 0 ? null : (
            <Section title={`Outdated (${grouped.outdated.length})`} p={p}>
              {grouped.outdated.map((thread) => (
                <OutdatedRow
                  key={thread.id}
                  thread={thread}
                  hunkOpen={Boolean(expandedHunks[thread.id])}
                  busy={busyId === thread.id}
                  theme={theme}
                  p={p}
                  onToggleHunk={toggleHunk}
                  onToggleResolve={toggleResolve}
                />
              ))}
            </Section>
          )}
        </ScrollView>
      )}
    </View>
  );
}

function Section({ title, p, children }: { title: string; p: Palette; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.xs, fontWeight: "600" }}>{title}</Text>
      {children}
    </View>
  );
}

function HereRow({
  entry,
  theme,
  p,
  onSelect,
}: {
  entry: PlacedEntry;
  theme: PluginTheme;
  p: Palette;
  onSelect(thread: ThreadView): void;
}) {
  const { thread } = entry;
  const press = () => onSelect(thread);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={({ pressed }) => ({
        gap: 4,
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface2,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <StatusBadge tone="neutral" mono label={formatLines(entry.startLine, entry.endLine)} theme={theme} />
        {entry.movedFrom === null ? null : (
          <StatusBadge tone="warning" label={`Moved from ${entry.movedFrom}`} theme={theme} />
        )}
        <StatusBadge
          tone={thread.mode === "edit" ? "info" : "neutral"}
          label={thread.mode === "edit" ? "Edit" : "Ask"}
          theme={theme}
        />
      </View>
      <Text numberOfLines={1} style={{ fontFamily: p.mono, fontSize: p.fontSize.xs, color: p.foregroundMuted }}>
        {thread.anchor.path}
      </Text>
      <Text numberOfLines={2} style={{ color: p.foreground, fontSize: p.fontSize.xs }}>
        {thread.title}
      </Text>
    </Pressable>
  );
}

function OtherScopeRow({
  thread,
  theme,
  p,
  onSelect,
}: {
  thread: ThreadView;
  theme: PluginTheme;
  p: Palette;
  onSelect(thread: ThreadView): void;
}) {
  const press = () => onSelect(thread);
  const location = `${thread.anchor.path}:${formatLines(thread.anchor.startLine, thread.anchor.endLine)}`;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={({ pressed }) => ({
        gap: 4,
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface2,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <StatusBadge tone="accent" label={scopeLabel(thread.anchor.scope)} theme={theme} />
        <StatusBadge
          tone={thread.mode === "edit" ? "info" : "neutral"}
          label={thread.mode === "edit" ? "Edit" : "Ask"}
          theme={theme}
        />
      </View>
      <Text numberOfLines={1} style={{ fontFamily: p.mono, fontSize: p.fontSize.xs, color: p.foregroundMuted }}>
        {location}
      </Text>
      <Text numberOfLines={2} style={{ color: p.foreground, fontSize: p.fontSize.xs }}>
        {thread.title}
      </Text>
    </Pressable>
  );
}

function OutdatedRow({
  thread,
  hunkOpen,
  busy,
  theme,
  p,
  onToggleHunk,
  onToggleResolve,
}: {
  thread: ThreadView;
  hunkOpen: boolean;
  busy: boolean;
  theme: PluginTheme;
  p: Palette;
  onToggleHunk(threadId: string): void;
  onToggleResolve(thread: ThreadView): void;
}) {
  const toggleHunk = () => onToggleHunk(thread.id);
  const toggleResolve = () => onToggleResolve(thread);
  return (
    <View
      style={{
        gap: 6,
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface2,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
        <StatusBadge tone="warning" label="Anchored lines changed" theme={theme} />
        <StatusBadge
          tone="neutral"
          mono
          label={formatLines(thread.anchor.startLine, thread.anchor.endLine)}
          theme={theme}
        />
      </View>
      <Text numberOfLines={1} style={{ fontFamily: p.mono, fontSize: p.fontSize.xs, color: p.foregroundMuted }}>
        {thread.anchor.path}
      </Text>
      <Text numberOfLines={2} style={{ color: p.foreground, fontSize: p.fontSize.xs }}>
        {thread.title}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <PillButton
          tone="ghost"
          size="sm"
          icon={hunkOpen ? "ChevronUp" : "ChevronDown"}
          label={hunkOpen ? "Hide original hunk" : "View original hunk"}
          onPress={toggleHunk}
          theme={theme}
        />
        <PillButton
          tone="secondary"
          size="sm"
          label={thread.status === "open" ? "Resolve" : "Reopen"}
          disabled={busy}
          onPress={toggleResolve}
          theme={theme}
        />
      </View>
      {hunkOpen ? <HunkPreview hunk={thread.anchor.originalHunk} p={p} /> : null}
    </View>
  );
}

function HunkPreview({ hunk, p }: { hunk: DiffHunk; p: Palette }) {
  const header = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@`;
  return (
    <View
      style={{
        borderRadius: 6,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.codeBg,
        overflow: "hidden",
      }}
    >
      <View style={{ backgroundColor: p.hunkBg, paddingHorizontal: 8, paddingVertical: 3 }}>
        <Text style={{ fontFamily: p.mono, fontSize: p.fontSize.code, color: p.infoText }}>{header}</Text>
      </View>
      {hunk.lines.map((line, index) => (
        <View
          key={`${line.oldLine ?? "x"}-${line.newLine ?? "x"}-${index}`}
          style={{
            flexDirection: "row",
            paddingHorizontal: 8,
            paddingVertical: 1,
            backgroundColor: lineBg(line.type, p),
          }}
        >
          <Text
            style={{
              width: 12,
              fontFamily: p.mono,
              fontSize: p.fontSize.code,
              color:
                line.type === "add"
                  ? p.statusSuccess
                  : line.type === "remove"
                    ? p.statusDanger
                    : p.foregroundMuted,
            }}
          >
            {LINE_MARKER[line.type]}
          </Text>
          <Text
            style={{
              flex: 1,
              fontFamily: p.mono,
              fontSize: p.fontSize.code,
              color: p.foreground,
            }}
          >
            {line.text}
          </Text>
        </View>
      ))}
    </View>
  );
}
