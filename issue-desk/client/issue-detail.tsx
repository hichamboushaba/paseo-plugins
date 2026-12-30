import { useRpc } from "@getpaseo/plugin/client";
import { ExternalLink, Icon, Loading, Markdown, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { addCommentRpc } from "../shared/rpc.js";
import type { IssueDetail, IssueRef, LaunchAction, LinkedPr } from "../shared/types.js";
import { issueDetailKey, useIssueDetail } from "./data.js";
import { cycleLabel, errorMessage, formatRelativeTime, relationLabel, type Tone } from "./helpers.js";
import {
  Badge,
  Button,
  Card,
  DueDate,
  ErrorBanner,
  fieldStyle,
  LabelPills,
  Muted,
  type PluginTheme,
  PriorityBadge,
  sizes,
  StateDot,
  StatePill,
} from "./ui.js";

function MetaItem({ theme, label, children }: { theme: PluginTheme; label: string; children: ReactNode }) {
  return (
    <View style={{ minWidth: 130, flexGrow: 1, flexBasis: 130, gap: 4 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes(theme).xs }}>{label}</Text>
      {typeof children === "string" ? (
        <Text style={{ color: theme.colors.foreground, fontSize: sizes(theme).sm }}>{children}</Text>
      ) : (
        children
      )}
    </View>
  );
}

function MetadataCard({ theme, issue }: { theme: PluginTheme; issue: IssueDetail }) {
  return (
    <Card theme={theme}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: 16, rowGap: 14 }}>
        <MetaItem theme={theme} label="Team">
          {issue.team.name}
        </MetaItem>
        <MetaItem theme={theme} label="Assignee">
          {issue.assignee?.displayName ?? "Unassigned"}
        </MetaItem>
        {issue.project ? (
          <MetaItem theme={theme} label="Project">
            {issue.project.name}
          </MetaItem>
        ) : null}
        {issue.cycle ? (
          <MetaItem theme={theme} label="Cycle">
            {cycleLabel(issue.cycle)}
          </MetaItem>
        ) : null}
        {issue.dueDate ? (
          <MetaItem theme={theme} label="Due date">
            <DueDate theme={theme} issue={issue} />
          </MetaItem>
        ) : null}
      </View>
      {issue.labels.length > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          <LabelPills theme={theme} labels={issue.labels} />
        </View>
      ) : null}
    </Card>
  );
}

function prTone(status: string): Tone {
  switch (status.toLowerCase()) {
    case "open":
      return "success";
    case "merged":
      return "accent";
    case "closed":
      return "danger";
    default:
      return "muted";
  }
}

function PullRequestRow({ theme, pr }: { theme: PluginTheme; pr: LinkedPr }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <Icon name="GitPullRequest" size={15} color={theme.colors.foregroundMuted} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <ExternalLink href={pr.url}>{pr.number === null ? pr.title : `#${pr.number} ${pr.title}`}</ExternalLink>
        {pr.repo ? <Muted theme={theme}>{pr.repo}</Muted> : null}
      </View>
      {pr.status ? <Badge theme={theme} label={pr.status} tone={prTone(pr.status)} /> : null}
    </View>
  );
}

function IssueRefRow({
  theme,
  issue,
  relation,
  onOpen,
}: {
  theme: PluginTheme;
  issue: IssueRef;
  relation?: string;
  onOpen: (id: string) => void;
}) {
  const sz = sizes(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${relation ? `${relation}: ` : ""}${issue.identifier}, ${issue.title}, ${issue.stateName}`}
      onPress={() => onOpen(issue.id)}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        minHeight: 36,
        marginHorizontal: -8,
        paddingHorizontal: 8,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: pressed ? theme.colors.surface2 : "transparent",
      })}
    >
      <StateDot color={issue.stateColor} type={issue.stateType} />
      {relation ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>{relation}</Text>
      ) : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>{issue.identifier}</Text>
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: sz.sm }}>
        {issue.title}
      </Text>
      {issue.assigneeName ? (
        <Text numberOfLines={1} style={{ maxWidth: 110, color: theme.colors.foregroundMuted, fontSize: sz.xs }}>
          {issue.assigneeName}
        </Text>
      ) : null}
      <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function CommentsCard({ theme, issue }: { theme: PluginTheme; issue: IssueDetail }) {
  const sz = sizes(theme);
  const addComment = useRpc(addCommentRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const post = useMutation({
    mutationFn: () => addComment({ issueId: issue.id, body: draft.trim() }),
    onSuccess: () => {
      setDraft("");
      toast.show("Comment posted to Linear.", { variant: "success" });
      return queryClient.invalidateQueries({ queryKey: issueDetailKey(issue.id) });
    },
  });
  return (
    <Card theme={theme} title={issue.comments.length > 0 ? `Comments (${issue.comments.length})` : "Comments"}>
      {issue.comments.map((comment) => (
        <View
          key={comment.id}
          style={{ gap: 4, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ color: theme.colors.foreground, fontSize: sz.sm, fontWeight: "600" }}>
              {comment.authorName}
            </Text>
            <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.xs }}>
              {formatRelativeTime(comment.createdAt)}
            </Text>
          </View>
          <Markdown>{comment.body}</Markdown>
        </View>
      ))}
      <TextInput
        multiline
        value={draft}
        onChangeText={setDraft}
        editable={!post.isPending}
        placeholder="Write a comment. Markdown works."
        placeholderTextColor={theme.colors.foregroundMuted}
        accessibilityLabel="New comment"
        style={{ ...fieldStyle(theme), minHeight: 76, textAlignVertical: "top" }}
      />
      {post.isError ? (
        <ErrorBanner theme={theme} message={`Could not post the comment: ${errorMessage(post.error)}`} />
      ) : null}
      <Button
        theme={theme}
        label="Post comment"
        disabled={draft.trim() === ""}
        loading={post.isPending}
        onPress={() => post.mutate()}
      />
    </Card>
  );
}

function IssueBody({
  theme,
  issue,
  onOpenIssue,
}: {
  theme: PluginTheme;
  issue: IssueDetail;
  onOpenIssue: (id: string) => void;
}) {
  const description = issue.description?.trim();
  return (
    <>
      <MetadataCard theme={theme} issue={issue} />
      <Card theme={theme} title="Description">
        {description ? <Markdown>{description}</Markdown> : <Muted theme={theme}>No description.</Muted>}
      </Card>
      {issue.linkedPrs.length > 0 ? (
        <Card theme={theme} title="Pull requests">
          {issue.linkedPrs.map((pr) => (
            <PullRequestRow key={pr.id} theme={theme} pr={pr} />
          ))}
        </Card>
      ) : null}
      {issue.parent ? (
        <Card theme={theme} title="Parent issue">
          <IssueRefRow theme={theme} issue={issue.parent} onOpen={onOpenIssue} />
        </Card>
      ) : null}
      {issue.children.length > 0 ? (
        <Card theme={theme} title={`Sub-issues (${issue.children.length})`}>
          <View>
            {issue.children.map((child) => (
              <IssueRefRow key={child.id} theme={theme} issue={child} onOpen={onOpenIssue} />
            ))}
          </View>
        </Card>
      ) : null}
      {issue.relations.length > 0 ? (
        <Card theme={theme} title="Related issues">
          <View>
            {issue.relations.map((relation) => (
              <IssueRefRow
                key={relation.id}
                theme={theme}
                issue={relation.issue}
                relation={relationLabel(relation)}
                onOpen={onOpenIssue}
              />
            ))}
          </View>
        </Card>
      ) : null}
      <CommentsCard theme={theme} issue={issue} />
    </>
  );
}

export function IssueDetailView({
  theme,
  compact,
  issueId,
  onBack,
  onOpenIssue,
  onLaunch,
}: {
  theme: PluginTheme;
  compact: boolean;
  issueId: string;
  /** Absent in the split view, where the list stays visible. */
  onBack?: () => void;
  onOpenIssue: (id: string) => void;
  onLaunch: (action: LaunchAction) => void;
}) {
  const sz = sizes(theme);
  const detail = useIssueDetail(issueId);
  const issue = detail.data;

  const actions = (
    <View style={{ flexDirection: "row", gap: 8, flexGrow: compact ? 1 : 0 }}>
      <Button
        theme={theme}
        icon="ScanSearch"
        label="Review"
        grow={compact}
        disabled={!issue}
        onPress={() => onLaunch("review")}
      />
      <Button
        theme={theme}
        variant="primary"
        icon="Play"
        label="Implement"
        grow={compact}
        disabled={!issue}
        onPress={() => onLaunch("implement")}
      />
    </View>
  );

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        {onBack ? <Button theme={theme} inline variant="subtle" size="sm" icon="ArrowLeft" label="Back" onPress={onBack} /> : null}
        {issue ? (
          <>
            <Text selectable style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm, fontWeight: "500" }}>
              {issue.identifier}
            </Text>
            <StatePill theme={theme} state={issue.state} />
            <PriorityBadge theme={theme} priority={issue.priority} label={issue.priorityLabel} />
          </>
        ) : null}
        <View style={{ flex: 1 }} />
        {issue ? <ExternalLink href={issue.url}>Open in Linear</ExternalLink> : null}
        {actions}
      </View>
      {issue ? (
        <ScrollView
          key={issue.id}
          style={{ flex: 1, minHeight: 0 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            width: "100%",
            maxWidth: 860,
            alignSelf: "center",
            gap: 14,
            padding: compact ? 16 : 20,
            paddingBottom: 40,
          }}
        >
          <Text
            selectable
            accessibilityRole="header"
            style={{ color: theme.colors.foreground, fontSize: sz.xl, lineHeight: sz.xl * 1.35, fontWeight: "600" }}
          >
            {issue.title}
          </Text>
          {detail.isError ? (
            <ErrorBanner
              theme={theme}
              tone="warning"
              message={`Showing an older copy. Could not refresh: ${errorMessage(detail.error)}`}
              onRetry={() => void detail.refetch()}
            />
          ) : null}
          <IssueBody theme={theme} issue={issue} onOpenIssue={onOpenIssue} />
        </ScrollView>
      ) : detail.isError ? (
        <View style={{ padding: 16 }}>
          <ErrorBanner
            theme={theme}
            message={`Could not load this issue: ${errorMessage(detail.error)}`}
            onRetry={() => void detail.refetch()}
          />
        </View>
      ) : (
        <Loading />
      )}
    </View>
  );
}
