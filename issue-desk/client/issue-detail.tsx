import { openExternalUrl, useRpc } from "@getpaseo/plugin/client";
import { ExternalLink, Icon, Loading, Markdown, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { type DimensionValue, Pressable, Text, View } from "react-native";
import { PROVIDER_META } from "../shared/providers.js";
import { addCommentRpc } from "../shared/rpc.js";
import type { IssueDetail, IssuePerson, IssueRef, LaunchAction, LinkedPr, ProviderId } from "../shared/types.js";
import {
  issueDetailKey,
  useCatalog,
  useContainerFacets,
  useIssueDetail,
  useSearchMembers,
  useUpdateIssue,
} from "./data.js";
import {
  assigneeOptions,
  errorMessage,
  formatAssigneesDetail,
  formatRelativeTime,
  relationLabel,
  type Tone,
  UNASSIGNED,
} from "./helpers.js";
import {
  Badge,
  Button,
  Card,
  DueDate,
  ErrorBanner,
  fieldStyle,
  IconButton,
  InlineLoading,
  LabelPills,
  Muted,
  PickerModal,
  type PluginTheme,
  PriorityBadge,
  sizes,
  StateDot,
  ValueButton,
} from "./ui.js";

function useDebounced(value: string, delay: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

/** The rest of a picker whose options come from the issue's team or repository. */
function FacetsStatus({
  theme,
  facets,
  what,
}: {
  theme: PluginTheme;
  facets: ReturnType<typeof useContainerFacets>;
  what: string;
}) {
  if (facets.isPending) return <InlineLoading theme={theme} label={`Loading ${what}`} />;
  return (
    <ErrorBanner
      theme={theme}
      message={`Could not load ${what}: ${errorMessage(facets.error)}`}
      onRetry={() => void facets.refetch()}
    />
  );
}

function StatusControl({
  theme,
  provider,
  issue,
}: {
  theme: PluginTheme;
  provider: ProviderId;
  issue: IssueDetail;
}) {
  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const facets = useContainerFacets(provider, issue.canChangeState ? issue.container.id : null);
  const update = useUpdateIssue(provider);
  const states = facets.data?.states ?? [issue.state];

  if (!issue.canChangeState) {
    return (
      <Badge
        theme={theme}
        label={issue.state.name}
        leading={<StateDot color={issue.state.color} type={issue.state.type} size={10} />}
      />
    );
  }

  return (
    <>
      <View ref={anchorRef} collapsable={false} style={{ flexShrink: 1 }}>
        <ValueButton
          theme={theme}
          name="Status"
          value={issue.state.name}
          leading={<StateDot color={issue.state.color} type={issue.state.type} size={11} />}
          saving={update.isPending}
          onPress={() => setOpen(true)}
        />
      </View>
      <PickerModal
        theme={theme}
        title="Status"
        open={open}
        value={issue.state.id}
        pinSelected={false}
        options={states.map((state) => ({
          value: state.id,
          label: state.name,
          leading: <StateDot color={state.color} type={state.type} />,
        }))}
        status={facets.data ? undefined : <FacetsStatus theme={theme} facets={facets} what="statuses" />}
        anchorRef={anchorRef}
        onClose={() => setOpen(false)}
        onChange={(stateId) => {
          if (stateId !== issue.state.id) update.mutate({ issueId: issue.id, stateId });
        }}
      />
    </>
  );
}

function AssigneeControl({
  theme,
  provider,
  issue,
}: {
  theme: PluginTheme;
  provider: ProviderId;
  issue: IssueDetail;
}) {
  const meta = PROVIDER_META[provider];
  const anchorRef = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const [memberQuery, setMemberQuery] = useState("");
  const debouncedQuery = useDebounced(memberQuery, 250);
  const facets = useContainerFacets(provider, issue.canAssign ? issue.container.id : null);
  const hasMoreMembers = Boolean(facets.data?.hasMoreMembers);
  const searchedMembers = useSearchMembers(provider, issue.container.id, debouncedQuery, hasMoreMembers && open);
  const viewer = useCatalog(provider).data?.viewer ?? null;
  const update = useUpdateIssue(provider);

  const currentIds = issue.assignees.map((person) => person.id);
  const mergedMembers = useMemo(() => {
    const byId = new Map<string, IssuePerson>();
    for (const member of facets.data?.members ?? []) byId.set(member.id, member);
    for (const member of searchedMembers.data ?? []) byId.set(member.id, member);
    return [...byId.values()];
  }, [facets.data?.members, searchedMembers.data]);

  const summary = formatAssigneesDetail(issue.assignees);
  const viewerAssigned = viewer !== null && currentIds.includes(viewer.id);

  if (!issue.canAssign) {
    return (
      <Text style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: sizes(theme).base }}>{summary}</Text>
    );
  }

  const options = assigneeOptions(viewer, mergedMembers, issue.assignees, {
    includeUnassigned: !meta.multiAssignee,
  });

  const assignSingle = (id: string) => {
    const current = currentIds[0] ?? UNASSIGNED;
    if (id === current) return;
    if (id === UNASSIGNED) {
      if (currentIds.length > 0) update.mutate({ issueId: issue.id, removeAssigneeIds: currentIds });
    } else {
      update.mutate({ issueId: issue.id, addAssigneeIds: [id] });
    }
  };

  const toggleMulti = (id: string) => {
    if (currentIds.includes(id)) {
      update.mutate({ issueId: issue.id, removeAssigneeIds: [id] });
    } else {
      update.mutate({ issueId: issue.id, addAssigneeIds: [id] });
    }
  };

  const pickerStatus = !facets.data ? (
    <FacetsStatus theme={theme} facets={facets} what={provider === "github" ? "assignable users" : "team members"} />
  ) : searchedMembers.isFetching ? (
    <InlineLoading theme={theme} label="Searching users" />
  ) : hasMoreMembers && memberQuery.trim() === "" ? (
    <Muted theme={theme}>Type a username to search all assignable users.</Muted>
  ) : undefined;

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
      <View ref={anchorRef} collapsable={false} style={{ flexShrink: 1 }}>
        <ValueButton
          theme={theme}
          name="Assignee"
          value={summary}
          leading={<Icon name="CircleUser" size={14} color={theme.colors.foregroundMuted} />}
          saving={update.isPending}
          onPress={() => setOpen(true)}
        />
      </View>
      {viewer && !viewerAssigned ? (
        <Button
          theme={theme}
          inline
          variant="subtle"
          size="sm"
          icon="UserPlus"
          label="Assign to me"
          disabled={update.isPending}
          onPress={() => update.mutate({ issueId: issue.id, addAssigneeIds: [viewer.id] })}
        />
      ) : null}
      <PickerModal
        theme={theme}
        title={meta.multiAssignee ? "Assignees" : "Assignee"}
        open={open}
        multi={meta.multiAssignee}
        value={currentIds[0] ?? UNASSIGNED}
        selectedValues={currentIds}
        searchable={hasMoreMembers}
        clearValue={meta.multiAssignee ? undefined : UNASSIGNED}
        clearLabel={meta.multiAssignee ? "Unassign all" : "Unassign"}
        options={options}
        status={pickerStatus}
        anchorRef={anchorRef}
        onClose={() => {
          setOpen(false);
          setMemberQuery("");
        }}
        onQueryChange={hasMoreMembers ? setMemberQuery : undefined}
        onChange={meta.multiAssignee ? undefined : assignSingle}
        onToggle={meta.multiAssignee ? toggleMulti : undefined}
        onClearAll={
          meta.multiAssignee
            ? () => {
                if (currentIds.length > 0) update.mutate({ issueId: issue.id, removeAssigneeIds: currentIds });
              }
            : undefined
        }
      />
    </View>
  );
}

function MetaItem({
  theme,
  label,
  width,
  children,
}: {
  theme: PluginTheme;
  label: string;
  width: DimensionValue;
  children: ReactNode;
}) {
  const sz = sizes(theme);
  return (
    <View style={{ width, gap: 2, paddingRight: 12 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>{label}</Text>
      {/* As tall as the assignee button, so the values of a row line up. */}
      <View style={{ flexDirection: "row", alignItems: "center", minHeight: 28 }}>
        {typeof children === "string" ? (
          <Text style={{ flexShrink: 1, color: theme.colors.foreground, fontSize: sz.base }}>{children}</Text>
        ) : (
          children
        )}
      </View>
    </View>
  );
}

function MetadataCard({
  theme,
  compact,
  provider,
  issue,
}: {
  theme: PluginTheme;
  compact: boolean;
  provider: ProviderId;
  issue: IssueDetail;
}) {
  const meta = PROVIDER_META[provider];
  const column = compact ? "50%" : "33.33%";
  return (
    <Card theme={theme}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 10 }}>
        {/* Two columns wide, to fit "Assign to me" beside the name. */}
        <MetaItem theme={theme} label={meta.multiAssignee ? "Assignees" : "Assignee"} width={compact ? "100%" : "66.66%"}>
          <AssigneeControl theme={theme} provider={provider} issue={issue} />
        </MetaItem>
        <MetaItem theme={theme} label={meta.containerLabel} width={column}>
          {issue.container.name}
        </MetaItem>
        {issue.project ? (
          <MetaItem theme={theme} label="Project" width={column}>
            {issue.project.name}
          </MetaItem>
        ) : null}
        {issue.period ? (
          <MetaItem theme={theme} label={meta.periodLabel} width={column}>
            {issue.period.label}
          </MetaItem>
        ) : null}
        {issue.dueDate ? (
          <MetaItem theme={theme} label="Due date" width={column}>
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
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>{relation}</Text>
      ) : null}
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>{issue.identifier}</Text>
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: sz.base }}>
        {issue.title}
      </Text>
      {issue.assigneeName ? (
        <Text numberOfLines={1} style={{ maxWidth: 110, color: theme.colors.foregroundMuted, fontSize: sz.sm }}>
          {issue.assigneeName}
        </Text>
      ) : null}
      <Icon name="ChevronRight" size={14} color={theme.colors.foregroundMuted} />
    </Pressable>
  );
}

function formatAssociation(raw: string | null | undefined): string | null {
  if (!raw || raw.toUpperCase() === "NONE") return null;
  return raw.toLowerCase().replace(/_/g, " ");
}

function CommentsCard({
  theme,
  provider,
  issue,
}: {
  theme: PluginTheme;
  provider: ProviderId;
  issue: IssueDetail;
}) {
  const sz = sizes(theme);
  const meta = PROVIDER_META[provider];
  const addComment = useRpc(addCommentRpc);
  const queryClient = useQueryClient();
  const toast = useToast();
  const [draft, setDraft] = useState("");
  const post = useMutation({
    mutationFn: () => addComment({ provider, issueId: issue.id, body: draft.trim() }),
    onSuccess: () => {
      setDraft("");
      toast.show(`Comment posted to ${meta.label}.`, { variant: "success" });
      return queryClient.invalidateQueries({ queryKey: issueDetailKey(provider, issue.id) });
    },
  });
  return (
    <Card theme={theme} title={issue.comments.length > 0 ? `Comments (${issue.comments.length})` : "Comments"}>
      {issue.comments.map((comment) => {
        const assoc = formatAssociation(comment.authorAssociation);
        return (
          <View
            key={comment.id}
            style={{ gap: 4, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text style={{ color: theme.colors.foreground, fontSize: sz.base, fontWeight: "500" }}>
                {comment.authorName}
              </Text>
              {assoc ? <Badge theme={theme} label={assoc} /> : null}
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: sz.sm }}>
                {formatRelativeTime(comment.createdAt)}
              </Text>
            </View>
            <Markdown>{comment.body}</Markdown>
          </View>
        );
      })}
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
  compact,
  provider,
  issue,
  onOpenIssue,
}: {
  theme: PluginTheme;
  compact: boolean;
  provider: ProviderId;
  issue: IssueDetail;
  onOpenIssue: (id: string) => void;
}) {
  const description = issue.description?.trim();
  return (
    <>
      <MetadataCard theme={theme} compact={compact} provider={provider} issue={issue} />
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
      <CommentsCard theme={theme} provider={provider} issue={issue} />
    </>
  );
}

export function IssueDetailView({
  theme,
  compact,
  provider,
  issueId,
  onBack,
  onOpenIssue,
  onLaunch,
}: {
  theme: PluginTheme;
  compact: boolean;
  provider: ProviderId;
  issueId: string;
  /** Absent in the split view, where the list stays visible. */
  onBack?: () => void;
  onOpenIssue: (id: string) => void;
  onLaunch: (action: LaunchAction) => void;
}) {
  const sz = sizes(theme);
  const meta = PROVIDER_META[provider];
  const detail = useIssueDetail(provider, issueId);
  const issue = detail.data;

  const size = compact ? "lg" : "md";
  const actions = (
    <View style={{ flexGrow: compact ? 1 : 0, flexDirection: "row", gap: 8 }}>
      <Button
        theme={theme}
        variant="primary"
        size={size}
        icon="Play"
        label="Implement"
        inline
        grow={compact}
        disabled={!issue}
        onPress={() => onLaunch("implement")}
      />
      <Button
        theme={theme}
        size={size}
        icon="Eye"
        label="Review"
        inline
        grow={compact}
        disabled={!issue}
        onPress={() => onLaunch("review")}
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
          gap: 8,
          minHeight: 52,
          paddingLeft: onBack ? 8 : 16,
          paddingRight: compact ? 8 : 16,
          paddingVertical: 8,
          borderBottomWidth: 1,
          borderBottomColor: theme.colors.border,
        }}
      >
        <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
          {onBack ? <IconButton theme={theme} icon="ArrowLeft" label="Back" compact={compact} onPress={onBack} /> : null}
          {issue ? (
            <>
              <Text
                selectable
                numberOfLines={1}
                style={{ flexShrink: 1, color: theme.colors.foregroundMuted, fontSize: sz.base, fontWeight: "500" }}
              >
                {issue.identifier}
              </Text>
              <StatusControl key={issue.id} theme={theme} provider={provider} issue={issue} />
              <PriorityBadge theme={theme} priority={issue.priority} label={issue.priorityLabel} />
            </>
          ) : null}
        </View>
        {issue ? (
          <IconButton
            theme={theme}
            icon="ExternalLink"
            label={`Open in ${meta.label}`}
            compact={compact}
            onPress={() => void openExternalUrl(issue.url)}
          />
        ) : null}
        {compact ? null : actions}
      </View>
      {issue ? (
        <ScrollView
          key={issue.id}
          style={{ flex: 1, minHeight: 0 }}
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{
            width: "100%",
            maxWidth: 860,
            alignSelf: "center",
            gap: 12,
            padding: 16,
            paddingBottom: compact ? 24 : 40,
          }}
        >
          <Text
            selectable
            accessibilityRole="header"
            style={{ color: theme.colors.foreground, fontSize: sz.xl, lineHeight: sz.xl * 1.35, fontWeight: "500" }}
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
          {issue.warning ? <ErrorBanner theme={theme} tone="warning" message={issue.warning} /> : null}
          <IssueBody theme={theme} compact={compact} provider={provider} issue={issue} onOpenIssue={onOpenIssue} />
        </ScrollView>
      ) : detail.isError ? (
        <View style={{ flex: 1, padding: 16 }}>
          <ErrorBanner
            theme={theme}
            message={`Could not load this issue: ${errorMessage(detail.error)}`}
            onRetry={() => void detail.refetch()}
          />
        </View>
      ) : (
        <Loading />
      )}
      {compact ? (
        <View
          style={{
            paddingHorizontal: 16,
            paddingVertical: 12,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
          }}
        >
          {actions}
        </View>
      ) : null}
    </View>
  );
}
