import type { PluginAgentSnapshot } from "@getpaseo/plugin";
import {
  type PluginComposer,
  type PluginWorkspacePanelProps,
  useAgent,
  useAgents,
  useComposers,
  usePaseo,
  useRpc,
  useSubscription,
  useTabState,
  useWorkspace,
} from "@getpaseo/plugin/client";
import { AgentChat, Loading, Modal } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { z } from "zod";
import { formatLines, placeThread, scopeLabel } from "../shared/anchor.js";
import {
  type DiffScope,
  expandContextRpc,
  getDiffRpc,
  listThreadsRpc,
  type LineSide,
  scopeSchema,
  type ThreadView,
  watchSubscription,
} from "../shared/contracts.js";
import { Composer } from "./composer.js";
import type { ExpandRow, LineHow } from "./diff-row.js";
import { DiffViewer, type DiffViewerHandle, SPLIT_MIN_WIDTH } from "./diff-viewer.js";
import { FileTree } from "./file-tree.js";
import type { ChatMessage } from "./models/chat.js";
import { selectLine, type Selection } from "./models/selection.js";
import { InlineNotice, PillButton } from "./parts.js";
import { SendModal, type SendTarget } from "./send-modal.js";
import { ThreadCard } from "./thread-card.js";
import { JUMPER_WIDTH, ThreadJumper } from "./thread-jumper.js";
import { CommitStrip, TopBar } from "./top-bar.js";

const TREE_WIDTH = 272;
const JUMPER_SIDE_MIN_WIDTH = 900;
const NO_EXPANSION: Record<number, string> = {};

const panelStateSchema = z.object({
  scope: scopeSchema,
  view: z.enum(["unified", "split"]),
  flatTree: z.boolean(),
  collapsedFolders: z.array(z.string()),
  selectedPath: z.string().nullable(),
  mainAgentId: z.string().nullable(),
  diffOnly: z.boolean(),
});
type PanelState = z.infer<typeof panelStateSchema>;

const DEFAULT_STATE: PanelState = {
  scope: { kind: "uncommitted" },
  view: "unified",
  flatTree: false,
  collapsedFolders: [],
  selectedPath: null,
  mainAgentId: null,
  diffOnly: false,
};

interface PlacedThreadEntry {
  thread: ThreadView;
  startLine: number;
  endLine: number;
  movedFrom: string | null;
}

interface MainAgentInfo {
  agent: PluginAgentSnapshot | null;
  composer: PluginComposer | null;
}

export function DiffThreadsPanel(props: PluginWorkspacePanelProps<{ threadId?: string }>) {
  const { workspaceId, tab } = props;
  const [persisted, setPersisted] = useTabState(tab, panelStateSchema, DEFAULT_STATE);
  const agents = useAgents({
    where: (agent) => agent.workspaceId === workspaceId && !agent.background && agent.status !== "closed",
    orderBy: ["lastActivityAt", "desc"],
  });
  const agentIds = agents.map((ref) => ref.id);
  const autoAgentId = agentIds[0] ?? null;
  const mainAgentId = persisted.diffOnly
    ? null
    : persisted.mainAgentId !== null && agentIds.includes(persisted.mainAgentId)
      ? persisted.mainAgentId
      : autoAgentId;

  if (mainAgentId === null) {
    return (
      <DiffThreadsBody
        {...props}
        persisted={persisted}
        setPersisted={setPersisted}
        agentIds={agentIds}
        mainAgentId={null}
        mainAgent={null}
        mainComposer={null}
      />
    );
  }

  return (
    <MainAgentReader agentId={mainAgentId}>
      {({ agent, composer }) => (
        <DiffThreadsBody
          {...props}
          persisted={persisted}
          setPersisted={setPersisted}
          agentIds={agentIds}
          mainAgentId={mainAgentId}
          mainAgent={agent}
          mainComposer={composer}
        />
      )}
    </MainAgentReader>
  );
}

function MainAgentReader({
  agentId,
  children,
}: {
  agentId: string;
  children(info: MainAgentInfo): ReactNode;
}) {
  const agent = useAgent(agentId);
  const composers = useComposers({ agentId });
  return <>{children({ agent, composer: composers[0] ?? null })}</>;
}

function DiffThreadsBody({
  workspaceId,
  tab,
  params,
  revision,
  layout,
  theme,
  navigation,
  persisted,
  setPersisted,
  agentIds,
  mainAgentId,
  mainAgent,
  mainComposer,
}: PluginWorkspacePanelProps<{ threadId?: string }> & {
  persisted: PanelState;
  setPersisted(next: PanelState): void;
  agentIds: string[];
  mainAgentId: string | null;
  mainAgent: PluginAgentSnapshot | null;
  mainComposer: PluginComposer | null;
}) {
  const { setTitle } = tab;
  const paseo = usePaseo();
  const client = useQueryClient();
  const getDiff = useRpc(getDiffRpc);
  const listThreads = useRpc(listThreadsRpc);
  const expandContext = useRpc(expandContextRpc);
  const workspace = useWorkspace(workspaceId);
  const viewerRef = useRef<DiffViewerHandle>(null);

  const [selection, setSelection] = useState<Selection | null>(null);
  const [composerDraft, setComposerDraft] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<Record<string, Record<number, string>>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [jumperOpen, setJumperOpen] = useState(false);
  const [sendTarget, setSendTarget] = useState<SendTarget | null>(null);
  const [fullChatThread, setFullChatThread] = useState<ThreadView | null>(null);
  const [pendingScrollThreadId, setPendingScrollThreadId] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ tone: "info" | "danger" | "success"; text: string } | null>(null);
  const [width, setWidth] = useState(0);
  const handledParamRef = useRef<string | null>(null);

  const scope = persisted.scope;
  const scopeKey = scopeKeyOf(scope);
  const patch = (change: Partial<PanelState>) => setPersisted({ ...persisted, ...change });

  const diffQuery = useQuery({
    queryKey: ["diff", workspaceId, scopeKey],
    queryFn: () => getDiff({ workspaceId, scope }),
    placeholderData: (previous) => previous,
  });
  const threadsQuery = useQuery({
    queryKey: ["threads", workspaceId],
    queryFn: () => listThreads({ workspaceId }),
    placeholderData: (previous) => previous,
  });

  useSubscription(watchSubscription, { workspaceId }, (event) => {
    void client.invalidateQueries({ queryKey: [event.changed, workspaceId] });
  });

  useEffect(() => {
    setTitle(`Diff · ${scopeLabel(scope)}`);
  }, [setTitle, scopeKey]);

  const diff = diffQuery.data;
  const files = diff?.files ?? [];
  const commits = diff?.commits ?? [];
  const allThreads = threadsQuery.data?.threads ?? [];
  const editBlocked = threadsQuery.data?.editBlocked ?? null;
  const activeFile = files.find((file) => file.path === persisted.selectedPath) ?? files[0] ?? null;

  const threadCounts = useMemo(() => countOpenThreads(allThreads), [allThreads]);
  const openThreadCount = useMemo(
    () => allThreads.filter((thread) => thread.status === "open").length,
    [allThreads],
  );

  const placedByThreadId = useMemo(() => {
    const map = new Map<string, PlacedThreadEntry>();
    if (activeFile === null) return map;
    for (const thread of allThreads) {
      if (thread.anchor.path !== activeFile.path) continue;
      const placement = placeThread(thread.anchor, scope, files);
      if (placement.kind === "here") {
        map.set(thread.id, {
          thread,
          startLine: placement.startLine,
          endLine: placement.endLine,
          movedFrom: placement.movedFrom,
        });
      }
    }
    return map;
  }, [allThreads, scope, files, activeFile]);

  const viewerThreads = useMemo(() => {
    const placed: { id: string; side: LineSide; endLine: number }[] = [];
    for (const entry of placedByThreadId.values()) {
      placed.push({ id: entry.thread.id, side: entry.thread.anchor.side, endLine: entry.endLine });
    }
    return placed;
  }, [placedByThreadId]);

  useEffect(() => {
    const paramThreadId = params.threadId;
    if (!paramThreadId) return;
    const token = `${revision}:${paramThreadId}`;
    if (handledParamRef.current === token) return;
    const target = allThreads.find((thread) => thread.id === paramThreadId);
    if (target === undefined) return;
    handledParamRef.current = token;
    setCollapsed((current) => ({ ...current, [target.id]: false }));
    setPendingScrollThreadId(target.id);
    setPersisted({ ...persisted, scope: target.anchor.scope, selectedPath: target.anchor.path });
  }, [params.threadId, revision, allThreads]);

  useEffect(() => {
    if (pendingScrollThreadId === null) return;
    if (!placedByThreadId.has(pendingScrollThreadId)) return;
    const targetId = pendingScrollThreadId;
    const handle = setTimeout(() => {
      viewerRef.current?.scrollToThread(targetId);
      setPendingScrollThreadId(null);
    }, 50);
    return () => clearTimeout(handle);
  }, [pendingScrollThreadId, placedByThreadId]);

  const mainAgentTitle = mainAgent?.title ?? mainAgent?.provider ?? "Agent";
  const mainAgentRunning = mainAgent?.status === "running" || mainAgent?.status === "initializing";
  const contextLabel = mainAgentId === null ? "Diff only" : mainAgentTitle;

  const sideBySide = !layout.compact && width >= TREE_WIDTH + SPLIT_MIN_WIDTH;
  const jumperAsModal = layout.compact || width < JUMPER_SIDE_MIN_WIDTH;
  const reservedWidth = (sideBySide ? TREE_WIDTH : 0) + (!jumperAsModal && jumperOpen ? JUMPER_WIDTH : 0);
  const splitAvailable = width - reservedWidth >= SPLIT_MIN_WIDTH;
  const effectiveView = splitAvailable ? persisted.view : "unified";

  const expansionKey = JSON.stringify([scopeKey, activeFile?.path ?? ""]);
  const expandedLines = expanded[expansionKey] ?? NO_EXPANSION;

  const invalidateThreads = (refreshDiff = false) => {
    void client.invalidateQueries({ queryKey: ["threads", workspaceId] });
    if (refreshDiff) {
      void client.invalidateQueries({ queryKey: ["diff", workspaceId] });
    }
  };

  const changeScope = (next: DiffScope) => patch({ scope: next });
  const refresh = () => {
    void diffQuery.refetch();
    void threadsQuery.refetch();
  };
  const cycleContext = () => {
    const order: (string | null)[] = [null, ...agentIds];
    const next = order[(order.indexOf(mainAgentId) + 1) % order.length] ?? null;
    setPersisted({ ...persisted, diffOnly: next === null, mainAgentId: next });
  };
  const toggleFolder = (path: string) => {
    const folded = persisted.collapsedFolders;
    patch({
      collapsedFolders: folded.includes(path) ? folded.filter((item) => item !== path) : [...folded, path],
    });
  };
  const selectFile = (path: string) => {
    patch({ selectedPath: path });
    setDrawerOpen(false);
  };
  const selectLineHandler = (side: LineSide, line: number, how: LineHow) => {
    if (activeFile === null) return;
    const path = activeFile.path;
    setSelection((current) => selectLine(current, { path, side, line }, how));
  };
  const expandLines = async (row: ExpandRow) => {
    if (activeFile === null) return;
    const path = activeFile.path;
    const key = JSON.stringify([scopeKey, path]);
    const result = await expandContext({ workspaceId, scope, path, startLine: row.startLine, endLine: row.endLine });
    setExpanded((current) => {
      const merged: Record<number, string> = { ...current[key] };
      for (let index = 0; index < result.lines.length; index++) {
        merged[row.startLine + index] = result.lines[index];
      }
      return { ...current, [key]: merged };
    });
  };

  const toggleCollapseThread = (threadId: string) => {
    const thread = allThreads.find((item) => item.id === threadId);
    const defaultCollapsed = thread?.status === "resolved";
    setCollapsed((current) => {
      const wasCollapsed = current[threadId] ?? defaultCollapsed;
      return { ...current, [threadId]: !wasCollapsed };
    });
  };

  const changeThreadDraft = (threadId: string, text: string) => {
    setDrafts((current) => ({ ...current, [threadId]: text }));
  };

  const jumpToThread = (thread: ThreadView, switchScope: boolean) => {
    setCollapsed((current) => ({ ...current, [thread.id]: false }));
    setPendingScrollThreadId(thread.id);
    if (switchScope) {
      setPersisted({ ...persisted, scope: thread.anchor.scope, selectedPath: thread.anchor.path });
    } else {
      patch({ selectedPath: thread.anchor.path });
    }
    if (jumperAsModal) setJumperOpen(false);
  };

  const viewInUncommitted = (path: string) => {
    setPersisted({ ...persisted, scope: { kind: "uncommitted" }, selectedPath: path });
  };

  const noteEditToMainChat = (thread: ThreadView, filesLabel: string) => {
    if (mainAgentId === null) return;
    const note = `Edited ${filesLabel} via Diff Threads (${thread.anchor.path}:${formatLines(thread.anchor.startLine, thread.anchor.endLine)})`;
    setStatusNotice(null);
    if (mainComposer !== null) {
      mainComposer.insertText(note);
      void mainComposer
        .focus()
        .then(() => {
          setStatusNotice({ tone: "success", text: "Added edit note to main chat draft." });
        })
        .catch((err) => {
          setStatusNotice({ tone: "danger", text: String(err) });
        });
      return;
    }
    void paseo.agents
      .ref(mainAgentId)
      .send(note, { activeTurnBehavior: "queue" })
      .then(() => {
        setStatusNotice({ tone: "success", text: "Queued edit note to main chat." });
      })
      .catch((err) => {
        setStatusNotice({ tone: "danger", text: String(err) });
      });
  };

  const renderThread = (threadId: string) => {
    const entry = placedByThreadId.get(threadId);
    if (entry === undefined) return null;
    const defaultCollapsed = entry.thread.status === "resolved";
    return (
      <ThreadCard
        thread={entry.thread}
        startLine={entry.startLine}
        endLine={entry.endLine}
        movedFrom={entry.movedFrom}
        editBlocked={editBlocked}
        mainAgentId={mainAgentId}
        workspaceId={workspaceId}
        scopeKind={scope.kind}
        isCollapsed={collapsed[threadId] ?? defaultCollapsed}
        draft={drafts[threadId] ?? ""}
        theme={theme}
        onToggleCollapse={toggleCollapseThread}
        onChangeDraft={changeThreadDraft}
        onOpenFullChat={(thread) => setFullChatThread(thread)}
        onSendToMainChat={(thread, messages: ChatMessage[]) =>
          setSendTarget({ kind: "thread", thread, messages })
        }
        onNoteEditToMainChat={noteEditToMainChat}
        onViewInUncommitted={viewInUncommitted}
        onMutated={(refreshDiff) => invalidateThreads(refreshDiff)}
      />
    );
  };

  const renderComposer = (currentSelection: Selection) => {
    if (activeFile === null) return null;
    return (
      <Composer
        workspaceId={workspaceId}
        file={activeFile}
        scope={scope}
        selection={currentSelection}
        mainAgentId={mainAgentId}
        contextLabel={contextLabel}
        draft={composerDraft}
        theme={theme}
        onChangeDraft={setComposerDraft}
        onCancel={() => setSelection(null)}
        onSendToMainChat={(prefillText) =>
          setSendTarget({
            kind: "direct",
            path: activeFile.path,
            lineRange: formatLines(currentSelection.from, currentSelection.to),
            prefillText,
          })
        }
        onCreated={(threadId) => {
          setSelection(null);
          setCollapsed((current) => ({ ...current, [threadId]: false }));
          setPendingScrollThreadId(threadId);
          invalidateThreads(false);
        }}
      />
    );
  };

  const tree = (
    <FileTree
      files={files}
      threadCounts={threadCounts}
      selectedPath={activeFile?.path ?? null}
      collapsedFolders={persisted.collapsedFolders}
      flat={persisted.flatTree}
      onFlatChange={(flat) => patch({ flatTree: flat })}
      onToggleFolder={toggleFolder}
      onSelectFile={selectFile}
      theme={theme}
    />
  );

  let body: ReactNode;
  if (diff === undefined && diffQuery.isPending) {
    body = <Loading />;
  } else if (diff === undefined && diffQuery.isError) {
    body = <InlineNotice tone="danger" text={`Could not load the diff: ${String(diffQuery.error)}`} theme={theme} />;
  } else if (activeFile === null) {
    body = <InlineNotice tone="info" text={diff?.notice ?? "No changes in this scope."} theme={theme} />;
  } else {
    body = (
      <DiffViewer
        ref={viewerRef}
        file={activeFile}
        view={effectiveView}
        expanded={expandedLines}
        threads={viewerThreads}
        selection={selection}
        theme={theme}
        onSelectLine={selectLineHandler}
        onExpand={(row) => void expandLines(row)}
        renderThread={renderThread}
        renderComposer={renderComposer}
      />
    );
  }

  return (
    <View style={{ flex: 1, gap: 8, padding: 10 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <TopBar
        theme={theme}
        branch={diff?.branch ?? workspace?.branch ?? null}
        scope={scope}
        commits={commits}
        onScopeChange={changeScope}
        contextLabel={contextLabel}
        onCycleContext={cycleContext}
        view={effectiveView}
        splitAvailable={splitAvailable}
        onViewChange={(next) => patch({ view: next })}
        refreshing={diffQuery.isFetching}
        onRefresh={refresh}
        threadCount={openThreadCount}
        jumperOpen={jumperOpen}
        onToggleJumper={() => setJumperOpen((open) => !open)}
      />
      {scope.kind === "commit" ? (
        <CommitStrip
          commits={commits}
          selectedSha={scope.sha}
          onSelect={(sha) => changeScope({ kind: "commit", sha })}
          theme={theme}
        />
      ) : null}
      {activeFile !== null && diff?.notice ? <InlineNotice tone="info" text={diff.notice} theme={theme} /> : null}
      {statusNotice === null ? null : (
        <InlineNotice
          tone={statusNotice.tone}
          text={statusNotice.text}
          action={
            <PillButton tone="ghost" size="sm" label="Dismiss" onPress={() => setStatusNotice(null)} theme={theme} />
          }
          theme={theme}
        />
      )}
      <View style={{ flex: 1, flexDirection: sideBySide ? "row" : "column", gap: 8 }}>
        {sideBySide ? <View style={{ width: TREE_WIDTH }}>{tree}</View> : null}
        <View style={{ flex: 1, gap: 8 }}>
          {sideBySide || files.length === 0 ? null : (
            <PillButton
              tone="secondary"
              size="sm"
              icon="ListTree"
              label={`Files (${files.length})`}
              onPress={() => setDrawerOpen(true)}
              theme={theme}
            />
          )}
          {body}
        </View>
        {jumperAsModal ? null : (
          <ThreadJumper
            open={jumperOpen}
            asModal={false}
            threads={allThreads}
            scope={scope}
            files={files}
            theme={theme}
            onClose={() => setJumperOpen(false)}
            onJumpHere={(thread) => jumpToThread(thread, false)}
            onJumpOther={(thread) => jumpToThread(thread, true)}
            onMutated={() => invalidateThreads(false)}
          />
        )}
      </View>

      {sideBySide ? null : (
        <Modal title="Files" open={drawerOpen} onOpenChange={setDrawerOpen}>
          <Modal.Content scrollable={false} style={{ flex: 1 }}>
            {tree}
          </Modal.Content>
        </Modal>
      )}

      {jumperAsModal ? (
        <ThreadJumper
          open={jumperOpen}
          asModal
          threads={allThreads}
          scope={scope}
          files={files}
          theme={theme}
          onClose={() => setJumperOpen(false)}
          onJumpHere={(thread) => jumpToThread(thread, false)}
          onJumpOther={(thread) => jumpToThread(thread, true)}
          onMutated={() => invalidateThreads(false)}
        />
      ) : null}

      <SendModal
        open={sendTarget !== null}
        target={sendTarget}
        mainAgentId={mainAgentId}
        mainAgentTitle={mainAgentTitle}
        mainAgentRunning={mainAgentRunning}
        theme={theme}
        onClose={() => setSendTarget(null)}
        onResolved={() => invalidateThreads(false)}
      />

      <Modal
        title={fullChatThread?.title ?? "Thread chat"}
        open={fullChatThread !== null}
        onOpenChange={(next) => {
          if (!next) setFullChatThread(null);
        }}
      >
        <Modal.Content scrollable={false} style={{ flex: 1 }}>
          {fullChatThread === null ? null : typeof AgentChat === "function" ? (
            <AgentChat agentId={fullChatThread.agentId} composer={false} />
          ) : (
            <InlineNotice
              tone="info"
              text="Full inline chat is not available in this app version."
              action={
                navigation === undefined ? undefined : (
                  <PillButton
                    tone="primary"
                    size="sm"
                    label="Open agent"
                    onPress={() => navigation.openAgent({ agentId: fullChatThread.agentId })}
                    theme={theme}
                  />
                )
              }
              theme={theme}
            />
          )}
        </Modal.Content>
      </Modal>
    </View>
  );
}

function scopeKeyOf(scope: DiffScope): string {
  return scope.kind === "commit" ? `commit:${scope.sha}` : scope.kind;
}

function countOpenThreads(threads: ThreadView[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const thread of threads) {
    if (thread.status === "open") counts[thread.anchor.path] = (counts[thread.anchor.path] ?? 0) + 1;
  }
  return counts;
}
