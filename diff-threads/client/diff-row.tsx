import { Platform, Pressable, Text, View } from "react-native";
import type { DiffLine, LineSide } from "../shared/contracts.js";
import { type Span, highlightLine } from "./models/highlight.js";
import type { ViewerRow } from "./models/rows.js";
import type { Selection } from "./models/selection.js";
import { type Palette, palette, type PluginTheme } from "./theme.js";
import { isShiftEvent, webNoSelectStyle, webPointerProps } from "./web.js";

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
  onSelectLine,
  onExpand,
}: {
  row: ViewerRow;
  path: string;
  theme: PluginTheme;
  selection: Selection | null;
  onSelectLine: LinePress;
  onExpand(row: ExpandRow): void;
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
      return <UnifiedLine row={row} path={path} p={p} selection={selection} onSelectLine={onSelectLine} />;
    case "split":
      return <SplitLine row={row} path={path} p={p} selection={selection} onSelectLine={onSelectLine} />;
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
  onSelectLine,
}: {
  row: LineRow;
  path: string;
  p: Palette;
  selection: Selection | null;
  onSelectLine: LinePress;
}) {
  const side: LineSide = row.line.newLine === null ? "old" : "new";
  const lineNo = numberOf(row.line, side);
  return (
    <View style={{ flexDirection: "row" }}>
      <CodeCell
        line={row.line}
        side={side}
        numbers="both"
        changed={row.changed}
        path={path}
        p={p}
        selected={isSelected(selection, path, side, lineNo)}
        onSelectLine={onSelectLine}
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
}: {
  row: SplitRow;
  path: string;
  p: Palette;
  selection: Selection | null;
  onSelectLine: LinePress;
}) {
  return (
    <View style={{ flexDirection: "row" }}>
      <SplitHalf
        line={row.left}
        side="old"
        changed={row.leftChanged}
        path={path}
        p={p}
        selection={selection}
        onSelectLine={onSelectLine}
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
}: {
  line: DiffLine | null;
  side: LineSide;
  changed: [number, number][];
  path: string;
  p: Palette;
  selection: Selection | null;
  onSelectLine: LinePress;
}) {
  if (line === null) return <View style={{ flex: 1, backgroundColor: p.codeBg }} />;
  return (
    <CodeCell
      line={line}
      side={side}
      numbers="single"
      changed={changed}
      path={path}
      p={p}
      selected={isSelected(selection, path, side, numberOf(line, side))}
      onSelectLine={onSelectLine}
    />
  );
}

function CodeCell({
  line,
  side,
  numbers,
  changed,
  path,
  p,
  selected,
  onSelectLine,
}: {
  line: DiffLine;
  side: LineSide;
  numbers: "both" | "single";
  changed: [number, number][];
  path: string;
  p: Palette;
  selected: boolean;
  onSelectLine: LinePress;
}) {
  const lineNo = numberOf(line, side);
  const press = (how: LineHow) => {
    if (lineNo !== null) onSelectLine(side, lineNo, how);
  };
  const shown = numbers === "both" ? [line.oldLine, line.newLine] : [lineNo];
  const spans = highlightLine(line.text, path, changed);
  return (
    <View
      style={{
        flex: 1,
        flexDirection: "row",
        backgroundColor: selected ? p.selectBg : rowBackground(line.type, p),
        borderLeftWidth: selected ? 2 : 0,
        borderLeftColor: p.selectBorder,
      }}
    >
      <Pressable
        {...webPointerProps(
          (event) => press(isShiftEvent(event) ? "extend" : "click"),
          () => press("extend"),
        )}
        onPress={IS_WEB ? undefined : () => press("tap")}
        style={{
          flexDirection: "row",
          gap: 6,
          paddingHorizontal: 6,
          paddingVertical: 1,
          backgroundColor: "transparent",
          ...webNoSelectStyle(),
        }}
      >
        {shown.map((value, index) => (
          <Text
            key={index}
            style={{
              minWidth: 34,
              textAlign: "right",
              color: p.foregroundMuted,
              fontFamily: p.mono,
              fontSize: p.fontSize.code,
              fontVariant: ["tabular-nums"],
            }}
          >
            {value === null ? "" : String(value)}
          </Text>
        ))}
      </Pressable>
      <Pressable
        onPress={(event) => press(IS_WEB ? (isShiftEvent(event) ? "extend" : "click") : "tap")}
        style={{ flex: 1, flexDirection: "row", paddingRight: 12, paddingVertical: 1, minWidth: 0 }}
      >
        <Text
          style={{
            width: 14,
            color: markerColor(line.type, p),
            fontFamily: p.mono,
            fontSize: p.fontSize.code,
          }}
        >
          {MARKER[line.type]}
        </Text>
        <Text style={{ flex: 1, flexShrink: 1, fontFamily: p.mono, fontSize: p.fontSize.code, color: p.foreground }}>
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
