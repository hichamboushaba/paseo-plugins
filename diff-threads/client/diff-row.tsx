import { useRef } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { DiffLine, LineSide } from "../shared/contracts.js";
import { type Span, highlightLine } from "./models/highlight.js";
import type { ViewerRow } from "./models/rows.js";
import type { Selection } from "./models/selection.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { isShiftEvent, useWebGutterDrag, webNoSelectStyle } from "./web.js";

export type ExpandRow = Extract<ViewerRow, { kind: "expand" }>;
export type LineHow = "click" | "extend" | "tap";
export type LinePress = (side: LineSide, line: number, how: LineHow) => void;

type LineRow = Extract<ViewerRow, { kind: "line" }>;
type SplitRow = Extract<ViewerRow, { kind: "split" }>;

const IS_WEB = Platform.OS === "web";

const MARKER: Record<DiffLine["type"], string> = { add: "+", remove: "-", context: " " };

export function DiffRow({
  row,
  path,
  theme,
  selection,
  compactGutter = false,
  onSelectLine,
  onExpand,
  onDragStateChange,
}: {
  row: ViewerRow;
  path: string;
  theme: PluginTheme;
  selection: Selection | null;
  compactGutter?: boolean;
  onSelectLine: LinePress;
  onExpand(row: ExpandRow): void;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const p = palette(theme);
  switch (row.kind) {
    case "hunk":
      return (
        <View style={{ backgroundColor: p.hunkBg, paddingHorizontal: 12, paddingVertical: 4 }}>
          <Text style={{ fontFamily: p.mono, fontSize: p.fontSize.code, color: p.infoText }}>{row.label}</Text>
        </View>
      );
    case "expand":
      return <ExpandPill row={row} p={p} onExpand={onExpand} />;
    case "line":
      return (
        <UnifiedLine
          row={row}
          path={path}
          p={p}
          selection={selection}
          compactGutter={compactGutter}
          onSelectLine={onSelectLine}
          onDragStateChange={onDragStateChange}
        />
      );
    case "split":
      return (
        <SplitLine
          row={row}
          path={path}
          p={p}
          selection={selection}
          onSelectLine={onSelectLine}
          onDragStateChange={onDragStateChange}
        />
      );
    default:
      return null;
  }
}

function ExpandPill({ row, p, onExpand }: { row: ExpandRow; p: Palette; onExpand(row: ExpandRow): void }) {
  const count = row.endLine - row.startLine + 1;
  const arrow = row.direction === "up" ? "↑" : "↓";
  const press = () => onExpand(row);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={{ alignItems: "center", paddingVertical: 6, backgroundColor: p.surface1 }}
    >
      <Text style={{ color: p.accent, fontSize: p.fontSize.xs }}>{`${arrow} Show ${count} more lines`}</Text>
    </Pressable>
  );
}

function UnifiedLine({
  row,
  path,
  p,
  selection,
  compactGutter,
  onSelectLine,
  onDragStateChange,
}: {
  row: LineRow;
  path: string;
  p: Palette;
  selection: Selection | null;
  compactGutter: boolean;
  onSelectLine: LinePress;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const defaultSide: LineSide = row.line.newLine === null ? "old" : "new";
  const hasBoth = row.line.oldLine !== null && row.line.newLine !== null;
  const preferOld =
    selection !== null && selection.path === path && selection.side === "old" && row.line.oldLine !== null;
  const activeSide: LineSide = preferOld ? "old" : defaultSide;
  const altSide: LineSide | undefined = hasBoth ? (defaultSide === "old" ? "new" : "old") : undefined;
  return (
    <View style={{ flexDirection: "row", minWidth: 0 }}>
      <CodeCell
        line={row.line}
        side={defaultSide}
        extendSide={activeSide}
        altSide={altSide}
        numbers={compactGutter ? "compact" : "both"}
        changed={row.changed}
        path={path}
        p={p}
        selected={isSelected(selection, path, activeSide, numberOf(row.line, activeSide))}
        onSelectLine={onSelectLine}
        onDragStateChange={onDragStateChange}
      />
    </View>
  );
}

function SplitLine({
  row,
  path,
  p,
  selection,
  onSelectLine,
  onDragStateChange,
}: {
  row: SplitRow;
  path: string;
  p: Palette;
  selection: Selection | null;
  onSelectLine: LinePress;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  return (
    <View style={{ flexDirection: "row", minWidth: 0 }}>
      <SplitHalf
        line={row.left}
        side="old"
        changed={row.leftChanged}
        path={path}
        p={p}
        selection={selection}
        onSelectLine={onSelectLine}
        onDragStateChange={onDragStateChange}
      />
      <View style={{ width: 1, backgroundColor: p.border }} />
      <SplitHalf
        line={row.right}
        side="new"
        changed={row.rightChanged}
        path={path}
        p={p}
        selection={selection}
        onSelectLine={onSelectLine}
        onDragStateChange={onDragStateChange}
      />
    </View>
  );
}

function SplitHalf({
  line,
  side,
  changed,
  path,
  p,
  selection,
  onSelectLine,
  onDragStateChange,
}: {
  line: DiffLine | null;
  side: LineSide;
  changed: [number, number][];
  path: string;
  p: Palette;
  selection: Selection | null;
  onSelectLine: LinePress;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  if (line === null) return <View style={{ flex: 1, minWidth: 0, backgroundColor: p.codeBg }} />;
  return (
    <CodeCell
      line={line}
      side={side}
      extendSide={side}
      numbers="single"
      changed={changed}
      path={path}
      p={p}
      selected={isSelected(selection, path, side, numberOf(line, side))}
      onSelectLine={onSelectLine}
      onDragStateChange={onDragStateChange}
    />
  );
}

function CodeCell({
  line,
  side,
  extendSide,
  altSide,
  numbers,
  changed,
  path,
  p,
  selected,
  onSelectLine,
  onDragStateChange,
}: {
  line: DiffLine;
  side: LineSide;
  extendSide: LineSide;
  altSide?: LineSide;
  numbers: "both" | "compact" | "single";
  changed: [number, number][];
  path: string;
  p: Palette;
  selected: boolean;
  onSelectLine: LinePress;
  onDragStateChange?: (dragging: boolean) => void;
}) {
  const gutterRef = useRef<View | null>(null);
  const rowRef = useRef<View | null>(null);
  const press = (how: LineHow, overrideSide?: LineSide) => {
    const targetSide = overrideSide ?? (how === "extend" ? extendSide : side);
    const targetLine = numberOf(line, targetSide);
    if (targetLine !== null) onSelectLine(targetSide, targetLine, how);
  };

  useWebGutterDrag(gutterRef, {
    path,
    side,
    altSide,
    rowRef,
    onDragStart: (event) => {
      onDragStateChange?.(true);
      press(isShiftEvent(event) ? "extend" : "click");
    },
    onDragMove: (dragSide) => press("extend", dragSide),
    onDragEnd: () => onDragStateChange?.(false),
  });

  const shown =
    numbers === "both"
      ? [line.oldLine, line.newLine]
      : numbers === "compact"
        ? [line.newLine ?? line.oldLine]
        : [numberOf(line, side)];
  const colMinWidth = numbers === "compact" ? 28 : numbers === "single" ? 30 : 34;
  const spans = highlightLine(line.text, path, changed);
  const gutterStyle = {
    flexDirection: "row" as const,
    flexShrink: 0,
    gap: numbers === "both" ? 6 : 0,
    paddingHorizontal: numbers === "compact" ? 4 : 6,
    paddingVertical: 2,
    backgroundColor: "transparent",
    ...webNoSelectStyle(),
  };
  const gutterNumbers = shown.map((value, index) => (
    <Text
      key={index}
      style={{
        minWidth: colMinWidth,
        textAlign: "right",
        color: selected ? p.foreground : p.foregroundMuted,
        fontFamily: p.mono,
        fontSize: p.fontSize.code,
        lineHeight: 18,
        fontVariant: ["tabular-nums"],
      }}
    >
      {value === null ? "" : String(value)}
    </Text>
  ));

  return (
    <View
      ref={rowRef}
      style={{
        flex: 1,
        minWidth: 0,
        flexDirection: "row",
        backgroundColor: selected ? p.selectBg : rowBackground(line.type, p),
        borderLeftWidth: 2,
        borderLeftColor: selected ? p.selectBorder : "transparent",
      }}
    >
      {IS_WEB ? (
        <View ref={gutterRef} style={gutterStyle}>
          {gutterNumbers}
        </View>
      ) : (
        <Pressable onPress={() => press("tap")} style={gutterStyle}>
          {gutterNumbers}
        </Pressable>
      )}
      <Pressable
        onPress={(event) => press(IS_WEB ? (isShiftEvent(event) ? "extend" : "click") : "tap")}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          paddingRight: numbers === "compact" ? 6 : 12,
          paddingVertical: 2,
        }}
      >
        <Text
          style={{
            width: 14,
            flexShrink: 0,
            color: markerColor(line.type, p),
            fontFamily: p.mono,
            fontSize: p.fontSize.code,
            lineHeight: 18,
          }}
        >
          {MARKER[line.type]}
        </Text>
        <Text
          style={{
            flex: 1,
            flexShrink: 1,
            minWidth: 0,
            fontFamily: p.mono,
            fontSize: p.fontSize.code,
            lineHeight: 18,
            color: p.foreground,
          }}
        >
          {spans.map((span, index) => (
            <SpanText key={index} span={span} type={line.type} p={p} />
          ))}
        </Text>
      </Pressable>
    </View>
  );
}

function SpanText({ span, type, p }: { span: Span; type: DiffLine["type"]; p: Palette }) {
  return (
    <Text
      style={{
        color: p.syn[span.kind],
        backgroundColor: span.changed ? wordBackground(type, p) : undefined,
      }}
    >
      {span.text}
    </Text>
  );
}

function numberOf(line: DiffLine, side: LineSide): number | null {
  return side === "old" ? line.oldLine : line.newLine;
}

function isSelected(selection: Selection | null, path: string, side: LineSide, lineNo: number | null): boolean {
  return (
    selection !== null &&
    lineNo !== null &&
    selection.path === path &&
    selection.side === side &&
    lineNo >= selection.from &&
    lineNo <= selection.to
  );
}

function rowBackground(type: DiffLine["type"], p: Palette): string {
  switch (type) {
    case "add":
      return p.addBg;
    case "remove":
      return p.delBg;
    case "context":
      return "transparent";
  }
}

function wordBackground(type: DiffLine["type"], p: Palette): string | undefined {
  switch (type) {
    case "add":
      return p.addWord;
    case "remove":
      return p.delWord;
    case "context":
      return undefined;
  }
}

function markerColor(type: DiffLine["type"], p: Palette): string {
  switch (type) {
    case "add":
      return p.statusSuccess;
    case "remove":
      return p.statusDanger;
    case "context":
      return p.foregroundMuted;
  }
}
