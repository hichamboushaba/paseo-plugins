import { FlatList } from "@getpaseo/plugin/client/ui";
import { forwardRef, type ReactNode, useImperativeHandle, useMemo, useRef, useState } from "react";
import type { FlatList as NativeFlatList } from "react-native";
import { Text, View } from "react-native";
import type { DiffFile, LineSide } from "../shared/contracts.js";
import { buildRows, type ViewerRow } from "./models/rows.js";
import type { Selection } from "./models/selection.js";
import { InlineNotice, StatusBadge } from "./parts.js";
import { type ExpandRow, DiffRow, type LinePress } from "./diff-row.js";
import { palette, type PluginTheme } from "./theme.js";

export const SPLIT_MIN_WIDTH = 820;

export interface DiffViewerHandle {
  scrollToThread(threadId: string): void;
}

export interface DiffViewerProps {
  file: DiffFile;
  view: "unified" | "split";
  expanded: Record<number, string>;
  threads: { id: string; side: LineSide; endLine: number }[];
  selection: Selection | null;
  theme: PluginTheme;
  onSelectLine: LinePress;
  onExpand(row: ExpandRow): void;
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
  const { file, view, expanded, threads, selection, theme, onSelectLine, onExpand, renderThread, renderComposer } = props;
  const p = palette(theme);
  const [width, setWidth] = useState(0);
  const effectiveView = view === "split" && width >= SPLIT_MIN_WIDTH ? "split" : "unified";
  const listRef = useRef<NativeFlatList<ViewerRow>>(null);

  const rows = useMemo(
    () => buildRows({ file, view: effectiveView, expanded, threads, selection }),
    [file, effectiveView, expanded, threads, selection],
  );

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
        onSelectLine={onSelectLine}
        onExpand={onExpand}
      />
    );
  };

  return (
    <View style={{ flex: 1, gap: 8 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text style={{ flexShrink: 1, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "600" }}>
          {file.path}
        </Text>
        <StatusBadge tone={STATUS_TONE[file.status]} label={STATUS_LABEL[file.status]} theme={theme} />
        <Text style={{ color: p.statusSuccess, fontSize: p.fontSize.xs, fontVariant: ["tabular-nums"] }}>
          {`+${file.additions}`}
        </Text>
        <Text style={{ color: p.statusDanger, fontSize: p.fontSize.xs, fontVariant: ["tabular-nums"] }}>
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
      <FlatList
        ref={listRef}
        data={rows}
        extraData={selection}
        keyExtractor={(row: ViewerRow) => row.key}
        renderItem={renderItem}
      />
    </View>
  );
});
