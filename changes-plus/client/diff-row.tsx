import { Icon } from "@getpaseo/plugin/client/ui";
import { memo, useMemo, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import type { DiffLine, LineSide } from "../shared/contracts.js";
import { applyFindHighlights, type LineFindRange, sameFindRanges } from "./models/find.js";
import { highlightLine, type Span } from "./models/highlight.js";
import { type DocumentRow, sameCodeRow } from "./models/rows.js";
import type { Palette } from "./theme.js";
import { codeTextStyle, gutterProps, hoverProps, noSelectStyle } from "./web.js";

export type CodeRow = Extract<DocumentRow, { kind: "hunk" | "expand" | "line" | "split" }>;

export interface LineTarget {
  path: string;
  line: DiffLine;
  side: LineSide;
}

/** Must keep the same functions between renders, or every visible row renders again. */
export interface RowHandlers {
  onMousePress(target: LineTarget, shift: boolean): void;
  onMouseEnter(target: LineTarget): void;
  onTap(target: LineTarget): void;
  onExpand(path: string, startLine: number, endLine: number): void;
}

export interface DiffRowProps {
  row: CodeRow;
  p: Palette;
  narrow: boolean;
  touch: boolean;
  selectedLeft: boolean;
  selectedRight: boolean;
  findLeft?: LineFindRange[];
  findRight?: LineFindRange[];
  handlers: RowHandlers;
}

const IS_WEB = Platform.OS === "web";
const MARKER: Record<DiffLine["type"], string> = { add: "+", remove: "−", context: " " };
const MARKER_WIDTH = 14;
const CODE_PADDING_RIGHT = 8;
const NUMBER_WIDTH = 36;

/** Width taken by everything except code, so row heights can be estimated before rendering. */
export function codeInset(numbers: 1 | 2): number {
  return numbers * NUMBER_WIDTH + 8 + MARKER_WIDTH + CODE_PADDING_RIGHT + 2;
}

export const DiffRow = memo(DiffRowView, (previous, next) => {
  return (
    previous.p === next.p &&
    previous.narrow === next.narrow &&
    previous.touch === next.touch &&
    previous.selectedLeft === next.selectedLeft &&
    previous.selectedRight === next.selectedRight &&
    sameFindRanges(previous.findLeft, next.findLeft) &&
    sameFindRanges(previous.findRight, next.findRight) &&
    previous.handlers === next.handlers &&
    sameCodeRow(previous.row, next.row)
  );
});

function DiffRowView({ row, p, narrow, touch, selectedLeft, selectedRight, findLeft, findRight, handlers }: DiffRowProps) {
  switch (row.kind) {
    case "hunk":
      return <HunkBar row={row} p={p} touch={touch} handlers={handlers} />;
    case "expand":
      return (
        <ExpandButton
          direction={row.direction}
          startLine={row.startLine}
          endLine={row.endLine}
          path={row.path}
          p={p}
          touch={touch}
          handlers={handlers}
        />
      );
    case "line":
      return (
        <CodeCell
          path={row.path}
          line={row.line}
          side={row.line.newLine === null ? "old" : "new"}
          numbers={narrow ? [row.line.newLine ?? row.line.oldLine] : [row.line.oldLine, row.line.newLine]}
          changed={row.changed}
          selected={selectedLeft || selectedRight}
          findRanges={row.line.newLine === null ? findLeft : findRight}
          p={p}
          handlers={handlers}
        />
      );
    case "split":
      return (
        <View style={{ flexDirection: "row", minWidth: 0 }}>
          <SplitHalf row={row} side="old" selected={selectedLeft} findRanges={findLeft} p={p} handlers={handlers} />
          <View style={{ width: 1, backgroundColor: p.border }} />
          <SplitHalf row={row} side="new" selected={selectedRight} findRanges={findRight} p={p} handlers={handlers} />
        </View>
      );
  }
}

function HunkBar({
  row,
  p,
  touch,
  handlers,
}: {
  row: Extract<CodeRow, { kind: "hunk" }>;
  p: Palette;
  touch: boolean;
  handlers: RowHandlers;
}) {
  const { expandUp } = row;
  const label = (
    <Text
      numberOfLines={1}
      style={{ flex: 1, minWidth: 0, fontFamily: p.mono, fontSize: p.fontSize.code, color: p.foregroundMuted }}
    >
      {row.label}
    </Text>
  );
  const style = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 8,
    minHeight: touch ? 44 : 28,
    paddingHorizontal: 12,
    backgroundColor: p.hunkBg,
  };
  if (expandUp === undefined) return <View style={style}>{label}</View>;
  const count = expandUp.endLine - expandUp.startLine + 1;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Show ${count} more lines above`}
      onPress={() => handlers.onExpand(row.path, expandUp.startLine, expandUp.endLine)}
      style={({ pressed }) => [style, { opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name="ArrowUp" size={14} color={p.infoText} />
      <Text style={{ color: p.infoText, fontSize: p.fontSize.sm }}>{`Show ${count} lines`}</Text>
      {label}
    </Pressable>
  );
}

function ExpandButton({
  direction,
  startLine,
  endLine,
  path,
  p,
  touch,
  handlers,
}: {
  direction: "up" | "down";
  startLine: number;
  endLine: number;
  path: string;
  p: Palette;
  touch: boolean;
  handlers: RowHandlers;
}) {
  // Below the last hunk the file may end before the range does, so no count there.
  const label = direction === "up" ? `Show ${endLine - startLine + 1} lines` : "Show more lines";
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => handlers.onExpand(path, startLine, endLine)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: touch ? 44 : 28,
        paddingHorizontal: 12,
        backgroundColor: p.hunkBg,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={direction === "up" ? "ArrowUp" : "ArrowDown"} size={14} color={p.infoText} />
      <Text style={{ color: p.infoText, fontSize: p.fontSize.sm }}>{label}</Text>
    </Pressable>
  );
}

function SplitHalf({
  row,
  side,
  selected,
  findRanges,
  p,
  handlers,
}: {
  row: Extract<CodeRow, { kind: "split" }>;
  side: LineSide;
  selected: boolean;
  findRanges?: LineFindRange[];
  p: Palette;
  handlers: RowHandlers;
}) {
  const line = side === "old" ? row.left : row.right;
  if (line === null) return <View style={{ flex: 1, minWidth: 0, backgroundColor: p.surface1 }} />;
  return (
    <CodeCell
      path={row.path}
      line={line}
      side={side}
      numbers={[side === "old" ? line.oldLine : line.newLine]}
      changed={side === "old" ? row.leftChanged : row.rightChanged}
      selected={selected}
      findRanges={findRanges}
      p={p}
      handlers={handlers}
    />
  );
}

function CodeCell({
  path,
  line,
  side,
  numbers,
  changed,
  selected,
  findRanges,
  p,
  handlers,
}: {
  path: string;
  line: DiffLine;
  side: LineSide;
  numbers: (number | null)[];
  changed: [number, number][];
  selected: boolean;
  findRanges?: LineFindRange[];
  p: Palette;
  handlers: RowHandlers;
}) {
  const [hovered, setHovered] = useState(false);
  const syntaxSpans = useMemo(() => highlightLine(line.text, path, changed), [line.text, path, changed]);
  const spans: readonly (Span & { find?: "none" | "match" | "active" })[] = useMemo(
    () => (findRanges === undefined || findRanges.length === 0 ? syntaxSpans : applyFindHighlights(syntaxSpans, findRanges)),
    [syntaxSpans, findRanges],
  );
  const target: LineTarget = { path, line, side };
  const codeFont = { fontFamily: p.mono, fontSize: p.fontSize.code, lineHeight: p.codeLineHeight };

  const gutter = (
    <>
      {numbers.map((value, index) => (
        <Text
          key={index}
          style={{
            ...codeFont,
            width: NUMBER_WIDTH,
            textAlign: "right",
            color: selected ? p.foreground : p.foregroundMuted,
            fontVariant: ["tabular-nums"],
          }}
        >
          {value ?? ""}
        </Text>
      ))}
      <Text style={{ ...codeFont, width: MARKER_WIDTH, marginLeft: 8, color: markerColor(line.type, p) }}>
        {MARKER[line.type]}
      </Text>
      {hovered ? (
        <View
          style={{
            position: "absolute",
            top: 1,
            left: 2,
            width: 18,
            height: 18,
            borderRadius: 4,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: p.accent,
          }}
        >
          <Icon name="Plus" size={14} color={p.accentForeground} />
        </View>
      ) : null}
    </>
  );
  const gutterStyle = { flexDirection: "row" as const, flexShrink: 0, paddingVertical: 1, ...noSelectStyle() };

  return (
    <View
      {...hoverProps(
        () => {
          setHovered(true);
          handlers.onMouseEnter(target);
        },
        () => setHovered(false),
      )}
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
        <View
          {...gutterProps(
            (shift) => handlers.onMousePress(target, shift),
            () => handlers.onTap(target),
          )}
          style={gutterStyle}
        >
          {gutter}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Select line ${side === "old" ? line.oldLine : line.newLine}`}
          onPress={() => handlers.onTap(target)}
          style={gutterStyle}
        >
          {gutter}
        </Pressable>
      )}
      <Text
        style={{
          ...codeFont,
          flex: 1,
          minWidth: 0,
          paddingRight: CODE_PADDING_RIGHT,
          paddingVertical: 1,
          color: p.foreground,
          ...codeTextStyle(),
        }}
      >
        {spans.map((span, index) => (
          <Text
            key={index}
            style={{
              color: span.find === "active" ? p.findActiveText : p.syn[span.kind],
              backgroundColor:
                span.find === "active"
                  ? p.findActiveBg
                  : span.find === "match"
                    ? p.findBg
                    : span.changed
                      ? wordBackground(line.type, p)
                      : undefined,
            }}
          >
            {span.text}
          </Text>
        ))}
      </Text>
    </View>
  );
}

export function rowBackground(type: DiffLine["type"], p: Palette): string {
  if (type === "add") return p.addBg;
  return type === "remove" ? p.delBg : "transparent";
}

function wordBackground(type: DiffLine["type"], p: Palette): string | undefined {
  if (type === "add") return p.addWord;
  return type === "remove" ? p.delWord : undefined;
}

export function markerColor(type: DiffLine["type"], p: Palette): string {
  if (type === "add") return p.statusSuccess;
  return type === "remove" ? p.statusDanger : p.foregroundMuted;
}
