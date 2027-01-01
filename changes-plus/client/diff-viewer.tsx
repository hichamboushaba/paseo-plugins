import { FlatList, Icon } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type FlatList as NativeFlatList, PixelRatio, Pressable, Text, View } from "react-native";
import type { DiffFile, DiffLine, LineSide } from "../shared/contracts.js";
import { codeInset, DiffRow, type RowHandlers } from "./diff-row.js";
import { diffLineAddress, findLineKey, type FindLineLookup, type LineFindRange } from "./models/find.js";
import { createHeightIndex, type RowMetrics } from "./models/layout.js";
import { type DocumentRow, fileHeaderIndices } from "./models/rows.js";
import type { Selection } from "./models/selection.js";
import { FILE_STATUS, InlineNotice, LineStats, StatusBadge, useTouchTargets } from "./parts.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { contextMenuProps } from "./web.js";

export type JumpTarget = { path: string } | { threadId: string } | { path: string; side: LineSide; line: number };

export interface DiffViewerProps {
  rows: DocumentRow[];
  width: number;
  selection: Selection | null;
  findByLine?: FindLineLookup;
  /** A row to scroll to as soon as it exists. */
  jump: JumpTarget | null;
  handlers: RowHandlers;
  theme: PluginTheme;
  footer: ReactNode;
  bottomInset: number;
  contextMenuPath?: string | null;
  onJumped(): void;
  onToggleFile(path: string, collapsed: boolean): void;
  onFileContextMenu?(file: DiffFile, point: { x: number; y: number }): void;
  renderComposer(): ReactNode;
  renderThread(threadId: string): ReactNode;
}

const NARROW_WIDTH = 520;
const MONO_CHAR_RATIO = 0.602;
/** Rows above a jump target start with guessed heights; these re-aim once they have been measured. */
const SETTLE_DELAYS = [80, 250, 600];
const FLASH_MS = 1600;
const NOTICE_TEXT = {
  binary: "Binary file. There is no text diff to show.",
  too_large: "This file is too large to show here.",
  truncated: "Not shown because this diff is over the line limit. Pick a single commit to see it.",
};

function rowMatches(row: DocumentRow, target: JumpTarget): boolean {
  if ("threadId" in target) {
    return (row.kind === "thread" || row.kind === "outdated-thread") && row.threadId === target.threadId;
  }
  if ("line" in target) {
    if (row.path !== target.path) return false;
    if (row.kind === "line") {
      return target.side === "old"
        ? row.line.newLine === null && row.line.oldLine === target.line
        : row.line.newLine === target.line;
    }
    if (row.kind === "split") {
      return target.side === "old"
        ? row.left !== null && row.left.type === "remove" && row.left.oldLine === target.line
        : row.right !== null && row.right.newLine === target.line;
    }
    return false;
  }
  return row.kind === "file-header" && row.path === target.path;
}

function rangesForLine(
  findByLine: FindLineLookup | undefined,
  path: string,
  line: DiffLine | null,
): LineFindRange[] | undefined {
  if (findByLine === undefined || line === null) return undefined;
  const address = diffLineAddress(line);
  return address === null ? undefined : findByLine.get(findLineKey(path, address.side, address.line));
}

function inSelection(selection: Selection | null, path: string, side: LineSide, line: number | null | undefined) {
  return (
    selection !== null &&
    line != null &&
    selection.path === path &&
    selection.side === side &&
    line >= selection.from &&
    line <= selection.to
  );
}

export function DiffViewer({
  rows,
  width,
  selection,
  findByLine,
  jump,
  handlers,
  theme,
  footer,
  bottomInset,
  contextMenuPath,
  onJumped,
  onToggleFile,
  onFileContextMenu,
  renderComposer,
  renderThread,
}: DiffViewerProps) {
  const p = palette(theme);
  const touch = useTouchTargets();
  const narrow = width < NARROW_WIDTH;
  const listRef = useRef<NativeFlatList<DocumentRow>>(null);
  const [heights] = useState(createHeightIndex);
  const [flashId, setFlashId] = useState<string | null>(null);
  const scrollYRef = useRef(0);
  const settleTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  const headerHeight = touch ? 44 : 34;
  const metrics = useMemo<RowMetrics>(() => {
    const charWidth = p.fontSize.code * MONO_CHAR_RATIO * PixelRatio.getFontScale();
    return {
      unifiedColumns: Math.floor((width - codeInset(narrow ? 1 : 2)) / charWidth),
      splitColumns: Math.floor((width / 2 - codeInset(1)) / charWidth),
      codeLineHeight: p.codeLineHeight * PixelRatio.getFontScale(),
      codePadding: 2,
      headerHeight,
      barHeight: touch ? 44 : 28,
    };
  }, [p, width, narrow, touch, headerHeight]);
  heights.sync(rows, metrics);

  const headerIndices = useMemo(() => fileHeaderIndices(rows), [rows]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;

  const stopSettling = () => {
    settleTimersRef.current.forEach(clearTimeout);
    settleTimersRef.current = [];
  };
  useEffect(() => stopSettling, []);

  useEffect(() => {
    if (jump === null || !rows.some((row) => rowMatches(row, jump))) return;
    const aim = () => {
      const index = rowsRef.current.findIndex((row) => rowMatches(row, jump));
      if (index < 0) return;
      const viewOffset = rowsRef.current[index].kind === "file-header" ? 0 : headerHeight + p.codeLineHeight * 4;
      listRef.current?.scrollToIndex({ index, viewOffset, animated: false });
    };
    stopSettling();
    aim();
    settleTimersRef.current = SETTLE_DELAYS.map((delay) => setTimeout(aim, delay));
    if ("threadId" in jump) setFlashId(jump.threadId);
    onJumped();
  }, [jump, rows, headerHeight, p]);

  useEffect(() => {
    if (flashId === null) return;
    const timer = setTimeout(() => setFlashId(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flashId]);

  const toggleFile = (path: string, collapsed: boolean) => {
    if (collapsed) {
      const index = rows.findIndex((row) => row.kind === "file-header" && row.path === path);
      const { offset } = heights.layoutOf(index);
      // The header was stuck above a scrolled file; without this the view lands in a later file.
      if (offset < scrollYRef.current) listRef.current?.scrollToOffset({ offset, animated: false });
    }
    onToggleFile(path, collapsed);
  };

  const renderRow = (row: DocumentRow): ReactNode => {
    switch (row.kind) {
      case "file-header":
        return (
          <FileHeader
            row={row}
            height={headerHeight}
            narrow={narrow}
            touch={touch}
            menuActive={row.file.path === contextMenuPath}
            theme={theme}
            onToggle={toggleFile}
            onContextMenu={onFileContextMenu}
          />
        );
      case "file-notice":
        return (
          <View style={{ padding: 8 }}>
            <InlineNotice tone="info" text={NOTICE_TEXT[row.content]} theme={theme} />
          </View>
        );
      case "composer":
        return renderComposer();
      case "thread":
      case "outdated-thread":
        return (
          <View style={{ backgroundColor: flashId === row.threadId ? p.selectBg : undefined }}>
            {renderThread(row.threadId)}
          </View>
        );
      case "line": {
        const find = rangesForLine(findByLine, row.path, row.line);
        return (
          <DiffRow
            row={row}
            p={p}
            narrow={narrow}
            touch={touch}
            selectedLeft={inSelection(selection, row.path, "old", row.line.oldLine)}
            selectedRight={inSelection(selection, row.path, "new", row.line.newLine)}
            findLeft={row.line.newLine === null ? find : undefined}
            findRight={row.line.newLine !== null ? find : undefined}
            handlers={handlers}
          />
        );
      }
      case "split": {
        return (
          <DiffRow
            row={row}
            p={p}
            narrow={narrow}
            touch={touch}
            selectedLeft={inSelection(selection, row.path, "old", row.left?.oldLine)}
            selectedRight={inSelection(selection, row.path, "new", row.right?.newLine)}
            findLeft={rangesForLine(findByLine, row.path, row.left)}
            findRight={rangesForLine(findByLine, row.path, row.right)}
            handlers={handlers}
          />
        );
      }
      case "hunk":
      case "expand":
        return (
          <DiffRow
            row={row}
            p={p}
            narrow={narrow}
            touch={touch}
            selectedLeft={false}
            selectedRight={false}
            handlers={handlers}
          />
        );
    }
  };

  return (
    <View
      style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: p.codeBg }}
      {...{ onWheel: stopSettling }}
    >
      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingBottom: bottomInset }}
        data={rows}
        extraData={renderRow}
        keyExtractor={(row: DocumentRow) => row.key}
        renderItem={({ item }: { item: DocumentRow }) => (
          <View onLayout={(event) => heights.report(item.key, event.nativeEvent.layout.height)}>
            {renderRow(item)}
          </View>
        )}
        getItemLayout={(_, index) => heights.layoutOf(index)}
        stickyHeaderIndices={headerIndices}
        initialNumToRender={40}
        maxToRenderPerBatch={40}
        windowSize={9}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(event) => {
          scrollYRef.current = event.nativeEvent.contentOffset.y;
        }}
        onScrollBeginDrag={stopSettling}
        onScrollToIndexFailed={({ index }) =>
          listRef.current?.scrollToOffset({ offset: heights.layoutOf(index).offset, animated: false })
        }
        ListFooterComponent={<>{footer}</>}
      />
    </View>
  );
}

function FileHeader({
  row,
  height,
  narrow,
  touch,
  menuActive,
  theme,
  onToggle,
  onContextMenu,
}: {
  row: Extract<DocumentRow, { kind: "file-header" }>;
  height: number;
  narrow: boolean;
  touch: boolean;
  menuActive: boolean;
  theme: PluginTheme;
  onToggle(path: string, collapsed: boolean): void;
  onContextMenu?(file: DiffFile, point: { x: number; y: number }): void;
}) {
  const p = palette(theme);
  const { file, collapsed } = row;
  const status = FILE_STATUS[file.status];
  const slash = file.path.lastIndexOf("/");
  const from = file.oldPath === null ? "" : `  ← ${file.oldPath}`;
  const webMenuProps = useMemo(
    () => (onContextMenu ? contextMenuProps((point) => onContextMenu(file, point)) : {}),
    [file, onContextMenu],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${collapsed ? "Expand" : "Collapse"} ${file.path}`}
      accessibilityState={{ expanded: !collapsed }}
      onPress={() => onToggle(file.path, !collapsed)}
      onLongPress={touch && onContextMenu ? () => onContextMenu(file, { x: 0, y: 0 }) : undefined}
      {...webMenuProps}
      style={{
        minHeight: height,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 8,
        backgroundColor: menuActive ? p.surface2 : p.surface1,
        borderBottomWidth: 1,
        borderBottomColor: p.border,
      }}
    >
      <Icon name={collapsed ? "ChevronRight" : "ChevronDown"} size={14} color={p.foregroundMuted} />
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
        <Text style={{ color: p.foreground, fontWeight: "500" }}>{file.path.slice(slash + 1)}</Text>
        {`${slash < 0 ? "" : `  ${file.path.slice(0, slash)}`}${from}`}
      </Text>
      <HeaderThreads open={row.threadCount} outdated={row.outdatedCount} p={p} />
      <StatusBadge tone={status.tone} label={narrow ? status.letter : status.label} theme={theme} />
      <LineStats additions={file.additions} deletions={file.deletions} theme={theme} />
    </Pressable>
  );
}

function HeaderThreads({ open, outdated, p }: { open: number; outdated: number; p: Palette }) {
  if (open === 0) return null;
  const color = outdated > 0 ? p.statusWarning : p.infoText;
  return (
    <View
      accessibilityLabel={outdated > 0 ? `${open} open threads, ${outdated} outdated` : `${open} open threads`}
      style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}
    >
      <Icon name="MessageSquare" size={14} color={color} />
      <Text style={{ color, fontSize: p.fontSize.sm, fontWeight: "500" }}>{open}</Text>
    </View>
  );
}
