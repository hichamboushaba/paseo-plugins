// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import type { PluginTheme } from "@getpaseo/plugin";
import { FlatList, Icon, Modal as PaseoModal, useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ArchiveWorkspaceResult } from "./actions.js";
import { ROW_BORDER_RADIUS, type FontSizes } from "./metrics.js";
import {
  pickBulkArchiveKeys,
  type BulkArchiveChip,
  type BulkArchiveItem,
  type BulkHoldReason,
} from "./model/bulk-archive.js";
import type { Workspace } from "./model/types.js";

const CONCURRENCY = 3;

const CHIPS: readonly { id: BulkArchiveChip; label: string }[] = [
  { id: "done", label: "Done" },
  { id: "merged", label: "PR merged" },
  { id: "idle", label: "Idle > 7d" },
  { id: "all", label: "All" },
  { id: "none", label: "None" },
];

const HOLD_REASON_LABELS: Record<BulkHoldReason, string> = {
  running: "running",
  needs_input: "needs input",
  waiting: "waiting",
  pinned: "pinned",
  open: "open",
  open_pr: "open PR",
  dirty: "uncommitted",
  unpushed: "unpushed",
};

interface RunFailure {
  title: string;
  error: string;
  /** Set when Paseo blocked the archive with warnings, so it can still be forced. */
  blockedItem?: BulkArchiveItem;
}

interface RunSkipped {
  title: string;
  reasons: readonly BulkHoldReason[];
}

interface RunToken {
  cancelled: boolean;
}

type ArchiveRunState =
  | { phase: "running"; done: number; total: number; cancelling: boolean }
  | {
      phase: "summary";
      archived: number;
      cancelled: number;
      total: number;
      skipped: readonly RunSkipped[];
      failed: readonly RunFailure[];
    };

export interface BulkArchiveModalProps {
  open: boolean;
  title: string;
  items: readonly BulkArchiveItem[];
  theme: PluginTheme;
  fontSizes: FontSizes;
  compact: boolean;
  onArchiveWorkspace: (workspace: Workspace, force: boolean) => Promise<ArchiveWorkspaceResult>;
  onClose: () => void;
}

function formatSubtitle(item: BulkArchiveItem): string {
  const parts: string[] = [];
  if (item.projectName.length > 0) {
    parts.push(item.projectName);
  }
  parts.push(item.threadCount === 1 ? "1 thread" : `${item.threadCount} threads`);
  if (item.pullRequest) {
    if (item.pullRequest.state === "merged") {
      parts.push(`#${item.pullRequest.number} merged`);
    } else if (item.pullRequest.state === "open" || item.pullRequest.state === "draft") {
      parts.push(`#${item.pullRequest.number} open`);
    } else {
      parts.push(`#${item.pullRequest.number} closed`);
    }
  }
  return parts.join(" · ");
}

export function BulkArchiveModal({
  open,
  title,
  items,
  theme,
  fontSizes,
  compact,
  onArchiveWorkspace,
  onClose,
}: BulkArchiveModalProps) {
  const toast = useToast();
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [run, setRun] = useState<ArchiveRunState | null>(null);
  const activeRunRef = useRef<RunToken | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const acceptedHoldsRef = useRef<Map<string, Set<BulkHoldReason>>>(new Map());

  const snapshotAcceptedHolds = useCallback(
    (keys: ReadonlySet<string>, sourceItems: readonly BulkArchiveItem[]) => {
      const next = new Map<string, Set<BulkHoldReason>>();
      for (const item of sourceItems) {
        if (keys.has(item.workspace.key)) {
          next.set(item.workspace.key, new Set(item.heldReasons));
        }
      }
      acceptedHoldsRef.current = next;
    },
    [],
  );

  useEffect(() => {
    if (!open) {
      if (activeRunRef.current) {
        activeRunRef.current.cancelled = true;
        activeRunRef.current = null;
      }
      return;
    }
    if (activeRunRef.current) {
      activeRunRef.current.cancelled = true;
      activeRunRef.current = null;
    }
    setRun(null);
    const initial = pickBulkArchiveKeys(itemsRef.current, "done");
    snapshotAcceptedHolds(initial, itemsRef.current);
    setSelected(initial);
  }, [open, snapshotAcceptedHolds]);

  useEffect(() => {
    return () => {
      if (activeRunRef.current) {
        activeRunRef.current.cancelled = true;
        activeRunRef.current = null;
      }
    };
  }, []);

  const validSelected = useMemo(() => {
    const validKeys = new Set(items.map((item) => item.workspace.key));
    const next = new Set<string>();
    for (const key of selected) {
      if (validKeys.has(key)) next.add(key);
    }
    return next;
  }, [items, selected]);

  const toggleItem = useCallback((workspaceKey: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(workspaceKey)) {
        next.delete(workspaceKey);
        acceptedHoldsRef.current.delete(workspaceKey);
      } else {
        next.add(workspaceKey);
        const entry = itemsRef.current.find((item) => item.workspace.key === workspaceKey);
        acceptedHoldsRef.current.set(workspaceKey, new Set(entry?.heldReasons ?? []));
      }
      return next;
    });
  }, []);

  const applyChip = useCallback(
    (chip: BulkArchiveChip) => {
      const next = pickBulkArchiveKeys(items, chip);
      snapshotAcceptedHolds(next, items);
      setSelected(next);
    },
    [items, snapshotAcceptedHolds],
  );

  const startArchive = async (targets: readonly BulkArchiveItem[], force: boolean) => {
    if (targets.length === 0) return;

    if (activeRunRef.current) {
      activeRunRef.current.cancelled = true;
    }
    const token: RunToken = { cancelled: false };
    activeRunRef.current = token;

    const initialReasonsByKey = new Map<string, Set<BulkHoldReason>>();
    for (const target of targets) {
      const accepted = acceptedHoldsRef.current.get(target.workspace.key);
      initialReasonsByKey.set(
        target.workspace.key,
        new Set(accepted ?? target.heldReasons),
      );
    }

    const total = targets.length;
    let nextIndex = 0;
    let done = 0;
    let archived = 0;
    const failed: RunFailure[] = [];
    const skipped: RunSkipped[] = [];

    setRun({ phase: "running", done: 0, total, cancelling: false });

    const worker = async () => {
      while (!token.cancelled && nextIndex < targets.length) {
        const target = targets[nextIndex];
        nextIndex += 1;

        const currentEntry = itemsRef.current.find(
          (item) => item.workspace.key === target.workspace.key,
        );
        const initialReasons = initialReasonsByKey.get(target.workspace.key) ?? new Set();
        const newReasons = currentEntry && !force
          ? currentEntry.heldReasons.filter((reason) => !initialReasons.has(reason))
          : [];
        if (!currentEntry || newReasons.length > 0) {
          skipped.push({ title: target.title, reasons: newReasons });
        } else {
          try {
            const result = await onArchiveWorkspace(target.workspace, force);
            if (result.ok) {
              archived += 1;
            } else if ("warnings" in result) {
              failed.push({
                title: target.title,
                error: result.warnings.join(" "),
                blockedItem: target,
              });
            } else {
              failed.push({ title: target.title, error: result.error });
            }
          } catch (error) {
            failed.push({
              title: target.title,
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        done += 1;
        if (activeRunRef.current === token) {
          setRun((current) =>
            current?.phase === "running" ? { ...current, done } : current,
          );
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, total) }, () => worker()),
    );

    if (activeRunRef.current !== token) {
      if (failed.length > 0) {
        const summary =
          failed.length === 1
            ? `Failed to archive ${failed[0].title}: ${failed[0].error}`
            : `Failed to archive ${failed.length} workspaces`;
        toast.error(summary);
      }
      return;
    }

    activeRunRef.current = null;
    const cancelled = total - done;
    if (failed.length === 0 && cancelled === 0 && skipped.length === 0) {
      toast.show(
        archived === 1 ? "Archived 1 workspace" : `Archived ${archived} workspaces`,
        { variant: "success" },
      );
      onClose();
      return;
    }

    setRun({ phase: "summary", archived, cancelled, total, skipped, failed });
  };

  const blockedItems =
    run?.phase === "summary" ? run.failed.flatMap((failure) => failure.blockedItem ?? []) : [];

  const renderItem = useCallback(
    ({ item }: { item: BulkArchiveItem }) => {
      const checked = validSelected.has(item.workspace.key);
      const subtitle = formatSubtitle(item);
      return (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={item.title}
          accessibilityState={{ checked }}
          onPress={() => toggleItem(item.workspace.key)}
          style={({ pressed }) => [
            styles.row,
            compact ? styles.rowCompact : undefined,
            pressed ? { backgroundColor: theme.colors.surface2 } : undefined,
          ]}
        >
          <View style={styles.checkboxSlot}>
            <Icon
              name={checked ? "SquareCheck" : "Square"}
              size={compact ? 17 : 15}
              color={checked ? theme.colors.foreground : theme.colors.foregroundMuted}
            />
          </View>
          <View style={styles.rowText}>
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foreground,
                fontSize: fontSizes.md,
              }}
            >
              {item.title}
            </Text>
            <Text
              numberOfLines={1}
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: fontSizes.xs,
              }}
            >
              {subtitle}
            </Text>
            {item.heldReasons.length > 0 ? (
              <View style={styles.badgeRow}>
                {item.heldReasons.map((reason) => (
                  <View
                    key={reason}
                    style={[
                      styles.badge,
                      {
                        borderColor: theme.colors.border,
                        backgroundColor: theme.colors.surface1,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        color: theme.colors.foregroundMuted,
                        fontSize: fontSizes.xs,
                      }}
                    >
                      {reason === "unpushed" && item.aheadOfOrigin > 1
                        ? `${item.aheadOfOrigin} unpushed`
                        : HOLD_REASON_LABELS[reason]}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        </Pressable>
      );
    },
    [validSelected, toggleItem, compact, theme, fontSizes],
  );

  const selectedCount = validSelected.size;

  return (
    <PaseoModal
      title={title}
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <PaseoModal.Content scrollable={false} contentContainerStyle={styles.modalContent}>
        {run?.phase === "running" ? (
          <View style={styles.statusBody}>
            <Text style={{ color: theme.colors.foreground, fontSize: fontSizes.md }}>
              {run.cancelling
                ? "Cancelling…"
                : `Archiving ${Math.min(run.done + 1, run.total)} of ${run.total}…`}
            </Text>
            <View
              style={[
                styles.progressTrack,
                { backgroundColor: theme.colors.surface2 },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${run.total > 0 ? (run.done / run.total) * 100 : 0}%`,
                    backgroundColor: theme.colors.statusDanger,
                  },
                ]}
              />
            </View>
            <View style={styles.footerActions}>
              <Pressable
                accessibilityRole="button"
                disabled={run.cancelling}
                onPress={() => {
                  if (activeRunRef.current) {
                    activeRunRef.current.cancelled = true;
                  }
                  setRun((current) =>
                    current?.phase === "running"
                      ? { ...current, cancelling: true }
                      : current,
                  );
                }}
                style={[
                  styles.button,
                  {
                    borderColor: theme.colors.border,
                    opacity: run.cancelling ? 0.5 : 1,
                  },
                ]}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: fontSizes.sm }}>
                  Cancel
                </Text>
              </Pressable>
            </View>
          </View>
        ) : run?.phase === "summary" ? (
          <View style={styles.statusBody}>
            <Text style={{ color: theme.colors.foreground, fontSize: fontSizes.md }}>
              Archived {run.archived} of {run.total} workspaces.
            </Text>
            {run.cancelled > 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }}>
                {run.cancelled} cancelled.
              </Text>
            ) : null}
            {run.skipped.length > 0 ? (
              <View style={styles.failureList}>
                <Text
                  style={{
                    color: theme.colors.statusWarning,
                    fontSize: fontSizes.sm,
                    fontWeight: "600",
                  }}
                >
                  Skipped ({run.skipped.length})
                </Text>
                {run.skipped.map((entry, index) => (
                  <Text
                    key={`${entry.title}:${index}`}
                    style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes.xs }}
                  >
                    {entry.title}
                    {entry.reasons.length > 0
                      ? `: now ${entry.reasons.map((r) => HOLD_REASON_LABELS[r]).join(", ")}`
                      : ": no longer available"}
                  </Text>
                ))}
              </View>
            ) : null}
            {run.failed.length > 0 ? (
              <View style={styles.failureList}>
                <Text
                  style={{
                    color: theme.colors.statusDanger,
                    fontSize: fontSizes.sm,
                    fontWeight: "600",
                  }}
                >
                  Not archived ({run.failed.length})
                </Text>
                {run.failed.map((failure, index) => (
                  <Text
                    key={`${failure.title}:${index}`}
                    style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes.xs }}
                  >
                    {failure.title}: {failure.error}
                  </Text>
                ))}
              </View>
            ) : null}
            <View style={styles.footerActions}>
              <Pressable
                accessibilityRole="button"
                onPress={onClose}
                style={[styles.button, { borderColor: theme.colors.border }]}
              >
                <Text style={{ color: theme.colors.foreground, fontSize: fontSizes.sm }}>
                  Close
                </Text>
              </Pressable>
              {blockedItems.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void startArchive(blockedItems, true)}
                  style={[styles.button, { borderColor: theme.colors.statusDanger }]}
                >
                  <Text
                    style={{
                      color: theme.colors.statusDanger,
                      fontSize: fontSizes.sm,
                      fontWeight: "600",
                    }}
                  >
                    Archive {blockedItems.length} anyway
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={styles.flexBody}>
            <View
              style={[
                styles.chipBar,
                { borderBottomColor: theme.colors.border },
              ]}
            >
              {CHIPS.map((chip) => (
                <Pressable
                  key={chip.id}
                  accessibilityRole="button"
                  accessibilityLabel={chip.label}
                  onPress={() => applyChip(chip.id)}
                  style={({ pressed }) => [
                    styles.chip,
                    {
                      borderColor: theme.colors.border,
                      backgroundColor: pressed
                        ? theme.colors.surface2
                        : theme.colors.surface1,
                    },
                  ]}
                >
                  <Text style={{ color: theme.colors.foreground, fontSize: fontSizes.xs }}>
                    {chip.label}
                  </Text>
                </Pressable>
              ))}
            </View>

            <FlatList
              data={items}
              keyExtractor={(item) => item.workspace.key}
              renderItem={renderItem}
              extraData={validSelected}
              style={styles.list}
              contentContainerStyle={styles.listContent}
              ListEmptyComponent={
                <Text
                  style={[
                    styles.emptyText,
                    { color: theme.colors.foregroundMuted, fontSize: fontSizes.sm },
                  ]}
                >
                  No workspaces to archive.
                </Text>
              }
            />

            <View
              style={[
                styles.footer,
                { borderTopColor: theme.colors.border },
              ]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.selectedLabel,
                  { color: theme.colors.foregroundMuted, fontSize: fontSizes.xs },
                ]}
              >
                {selectedCount} selected
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={onClose}
                style={[styles.button, { borderColor: theme.colors.border }]}
              >
                <Text
                  style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes.sm }}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={selectedCount === 0}
                onPress={() =>
                  void startArchive(
                    items.filter((item) => validSelected.has(item.workspace.key)),
                    false,
                  )
                }
                style={[
                  styles.button,
                  {
                    borderColor: theme.colors.statusDanger,
                    backgroundColor: theme.colors.surface0,
                    opacity: selectedCount === 0 ? 0.45 : 1,
                  },
                ]}
              >
                <Text
                  style={{
                    color: theme.colors.statusDanger,
                    fontSize: fontSizes.sm,
                    fontWeight: "600",
                  }}
                >
                  Archive {selectedCount}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </PaseoModal.Content>
    </PaseoModal>
  );
}

const styles = StyleSheet.create({
  modalContent: {
    padding: 0,
    gap: 0,
  },
  flexBody: {
    flex: 1,
    minHeight: 0,
  },
  chipBar: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  chip: {
    height: 26,
    paddingHorizontal: 10,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  list: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: ROW_BORDER_RADIUS,
  },
  rowCompact: {
    paddingVertical: 8,
  },
  checkboxSlot: {
    paddingTop: 2,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 2,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    borderWidth: 1,
  },
  emptyText: {
    padding: 16,
    textAlign: "center",
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
  },
  footerActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  selectedLabel: {
    flex: 1,
    minWidth: 0,
  },
  button: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: ROW_BORDER_RADIUS,
    borderWidth: 1,
  },
  statusBody: {
    gap: 12,
    padding: 16,
  },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  progressFill: {
    height: 4,
  },
  failureList: {
    gap: 4,
  },
});
