import { Text, View } from "react-native";
import type { DiffLine } from "../shared/contracts.js";
import { markerColor, rowBackground } from "./diff-row.js";
import { palette, type PluginTheme } from "./theme.js";

const MARKER: Record<DiffLine["type"], string> = { add: "+", remove: "−", context: " " };

/** The commented lines, for places where the diff itself is out of sight. */
export function CodeQuote({
  title,
  lines,
  maxLines = 8,
  theme,
}: {
  title: string;
  lines: Pick<DiffLine, "type" | "text">[];
  maxLines?: number;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const font = { fontFamily: p.mono, fontSize: p.fontSize.code, lineHeight: p.codeLineHeight };
  const hidden = lines.length - maxLines;
  return (
    <View
      style={{ borderRadius: 8, borderWidth: 1, borderColor: p.border, backgroundColor: p.codeBg, overflow: "hidden" }}
    >
      <Text
        numberOfLines={1}
        ellipsizeMode="head"
        style={{ paddingHorizontal: 8, paddingVertical: 4, color: p.foregroundMuted, fontSize: p.fontSize.sm }}
      >
        {title}
      </Text>
      {lines.slice(0, maxLines).map((line, index) => (
        <View key={index} style={{ flexDirection: "row", paddingHorizontal: 8, backgroundColor: rowBackground(line.type, p) }}>
          <Text style={{ ...font, width: 14, color: markerColor(line.type, p) }}>{MARKER[line.type]}</Text>
          <Text numberOfLines={2} style={{ ...font, flex: 1, minWidth: 0, color: p.foreground }}>
            {line.text}
          </Text>
        </View>
      ))}
      {hidden > 0 ? (
        <Text style={{ paddingHorizontal: 8, paddingVertical: 4, color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
          {`${hidden} more ${hidden === 1 ? "line" : "lines"}`}
        </Text>
      ) : null}
    </View>
  );
}
