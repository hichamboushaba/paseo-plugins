import { FlatList } from "@getpaseo/plugin/client/ui";
import { forwardRef, type ReactNode, useImperativeHandle, useMemo, useRef } from "react";
import type { FlatList as NativeFlatList } from "react-native";
import { Text, View } from "react-native";
import type { DiffFile, LineSide } from "../shared/contracts.js";
import { buildRows, type ViewerRow } from "./models/rows.js";
import type { Selection } from "./models/selection.js";
import { InlineNotice, StatusBadge } from "./parts.js";
import { type ExpandRow, DiffRow, type LinePress } from "./diff-row.js";
import { palette, type PluginTheme } from "./theme.js";

export const SPLIT_MIN_WIDTH = 580;

export interface DiffViewerHandle {
  scrollToThread(threadId: string): void;
}

export interface DiffViewerProps {
  file: DiffFile;
  view: "unified" | "split";
  viewerWidth?: number;
  expanded: Record<number, string>;
  threads: { id: string; side: LineSide; endLine: number }[];
  selection: Selection | null;
  showComposer?: boolean;
  theme: PluginTheme;
  onSelectLine: LinePress;
  onExpand(row: ExpandRow): void;
  onDragStateChange?: (dragging: boolean) => void;
  renderThread?(threadId: string): ReactNode;
  renderComposer?(selection: Selection): ReactNode;
}

const STATUS_LABEL: Record<DiffFile["status"], string> = {
  added: "Added",
  modified: "Modified",
  deleted: "Deleted",
  renamed: "Renamed",
  untracked: "Untracked",
};

const STATUS_TONE: Record<DiffFile["status"], "success" | "accent" | "danger" | "info" | "neutral"> = {
  added: "success",
  modified: "accent",
  deleted: "danger",
  renamed: "info",
  untracked: "neutral",
};

export const DiffViewer = forwardRef<DiffViewerHandle, DiffViewerProps>(function DiffViewer(props, ref) {
  const {
    file,
    view,
    viewerWidth = 0,
    expanded,
    threads,
    selection,
    showComposer = true,
    theme,
    onSelectLine,
    onExpand,
    onDragStateChange,
    renderThread,
    renderComposer,
  } = props;
  const p = palette(theme);
  const compactGutter = viewerWidth > 0 && viewerWidth < 520;
  const listRef = useRef<NativeFlatList<ViewerRow>>(null);

  const rows = useMemo(
    () => buildRows({ file, view, expanded, threads, selection, showComposer }),
    [file, view, expanded, threads, selection, showComposer],
  );
  const extraData = useMemo(() => ({ selection, compactGutter, view }), [selection, compactGutter, view]);

  useImperativeHandle(
    ref,
    () => ({
      scrollToThread(threadId: string) {
        const index = rows.findIndex((row) => row.kind === "thread" && row.threadId === threadId);
        if (index >= 0) listRef.current?.scrollToIndex({ index, animated: true });
      },
    }),
    [rows],
  );

  const renderItem = (info: { item: ViewerRow }) => {
    const row = info.item;
    if (row.kind === "composer") {
      return selection === null ? null : <>{renderComposer?.(selection) ?? null}</>;
    }
    if (row.kind === "thread") return <>{renderThread?.(row.threadId) ?? null}</>;
    return (
      <DiffRow
        row={row}
        path={file.path}
        theme={theme}
        selection={selection}
        compactGutter={compactGutter}
        onSelectLine={onSelectLine}
        onExpand={onExpand}
        onDragStateChange={onDragStateChange}
      />
    );
  };

  return (
    <View style={{ flex: 1, minHeight: 0, minWidth: 0, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          ellipsizeMode="middle"
          style={{ flex: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}
        >
          {file.path}
        </Text>
        <StatusBadge tone={STATUS_TONE[file.status]} label={STATUS_LABEL[file.status]} theme={theme} />
        <Text style={{ color: p.statusSuccess, fontSize: p.fontSize.xs, fontVariant: ["tabular-nums"], flexShrink: 0 }}>
          {`+${file.additions}`}
        </Text>
        <Text style={{ color: p.statusDanger, fontSize: p.fontSize.xs, fontVariant: ["tabular-nums"], flexShrink: 0 }}>
          {`-${file.deletions}`}
        </Text>
      </View>
      {file.content === "text" ? null : (
        <InlineNotice
          tone="info"
          text={file.content === "binary" ? "Binary file. No text diff to show." : "File is too large to show a diff."}
          theme={theme}
        />
      )}
      <View
        style={{
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          backgroundColor: p.codeBg,
          borderWidth: 1,
          borderColor: p.border,
          borderRadius: 8,
          overflow: "hidden",
        }}
      >
        <FlatList
          ref={listRef}
          data={rows}
          extraData={extraData}
          keyExtractor={(row: ViewerRow) => row.key}
          renderItem={renderItem}
        />
      </View>
    </View>
  );
});
