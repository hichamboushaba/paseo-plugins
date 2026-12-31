import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { CommitSummary } from "../shared/contracts.js";
import { formatRelativeDate, unwrapCommitBody } from "./models/format.js";
import { useTruncated } from "./parts.js";
import { palette, type PluginTheme } from "./theme.js";
import { containScrollStyle } from "./web.js";

export function commitMeta(commit: CommitSummary): string {
  return `${commit.sha.slice(0, 7)} · ${commit.author} · ${formatRelativeDate(commit.date)}`;
}

/** The full message under the commit list. The hovered row already shows the sha, author and date. */
export function CommitPreview({ commit, theme }: { commit: CommitSummary; theme: PluginTheme }) {
  return (
    <ScrollView style={containScrollStyle()} contentContainerStyle={{ paddingHorizontal: 14, paddingVertical: 10 }}>
      <CommitText subject={commit.subject} body={unwrapCommitBody(commit.body)} theme={theme} />
    </ScrollView>
  );
}

/** The parts of a commit message the scope button cannot show. Render it only when there are some. */
export function CommitBanner({
  commit,
  subjectCut,
  compact,
  theme,
}: {
  commit: CommitSummary;
  /** Whether the scope button cuts the subject. When it does not, repeating it here would be noise. */
  subjectCut: boolean;
  compact: boolean;
  theme: PluginTheme;
}) {
  const p = palette(theme);
  const [expanded, setExpanded] = useState(false);
  const body = unwrapCommitBody(commit.body);
  const line = subjectCut ? commit.subject : body.replace(/\s+/g, " ");
  const lineText = useTruncated(`${expanded}:${line}`);
  const hasMore = subjectCut ? body !== "" : body.includes("\n");
  const expandable = expanded || hasMore || lineText.truncated;
  const meta = commitMeta(commit);
  const metaStyle = { color: p.foregroundMuted, fontSize: p.fontSize.sm, lineHeight: 18 };
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: p.border, backgroundColor: p.surface1 }}>
      <Pressable
        accessibilityRole={expandable ? "button" : undefined}
        accessibilityLabel={expandable ? `${expanded ? "Collapse" : "Expand"} commit message` : undefined}
        accessibilityState={expandable ? { expanded } : undefined}
        disabled={!expandable}
        onPress={() => setExpanded((now) => !now)}
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: compact ? 44 : 34,
          paddingHorizontal: 8,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <View style={{ flexShrink: 0 }}>
          <Icon name="GitCommitHorizontal" size={14} color={p.foregroundMuted} />
        </View>
        {expanded ? (
          <Text numberOfLines={1} style={{ ...metaStyle, flex: 1, minWidth: 0 }}>
            {meta}
          </Text>
        ) : (
          <Text
            ref={lineText.ref}
            onLayout={lineText.onLayout}
            selectable={!expandable}
            numberOfLines={1}
            style={{
              flex: 1,
              minWidth: 0,
              color: subjectCut ? p.foreground : p.foregroundMuted,
              fontSize: p.fontSize.sm,
              fontWeight: subjectCut ? "500" : "400",
              lineHeight: 18,
            }}
          >
            {line}
          </Text>
        )}
        {expanded || compact ? null : (
          <Text numberOfLines={1} style={{ ...metaStyle, flexShrink: 0, maxWidth: "50%" }}>
            {meta}
          </Text>
        )}
        {expandable ? (
          <View style={{ flexShrink: 0 }}>
            <Icon name={expanded ? "ChevronUp" : "ChevronDown"} size={14} color={p.foregroundMuted} />
          </View>
        ) : null}
      </Pressable>
      {expanded ? (
        <ScrollView
          style={{ flexGrow: 0, maxHeight: 200, ...containScrollStyle() }}
          contentContainerStyle={{ paddingLeft: 30, paddingRight: 30, paddingBottom: 10 }}
        >
          <CommitText subject={subjectCut ? commit.subject : null} body={body} theme={theme} />
        </ScrollView>
      ) : null}
    </View>
  );
}

function CommitText({ subject, body, theme }: { subject: string | null; body: string; theme: PluginTheme }) {
  const p = palette(theme);
  return (
    <View style={{ gap: 6 }}>
      {subject === null ? null : (
        <Text selectable style={{ color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500", lineHeight: 18 }}>
          {subject}
        </Text>
      )}
      {body === "" ? null : (
        <Text selectable style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm, lineHeight: 18 }}>
          {body}
        </Text>
      )}
    </View>
  );
}
