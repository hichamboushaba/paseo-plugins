import type { PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { useAgent, useAgents, useRpc, useSubscription, useTabState, useWorkspace } from "@getpaseo/plugin/client";
import { Loading, Modal } from "@getpaseo/plugin/client/ui";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { z } from "zod";
import { placeThread, scopeLabel } from "../shared/anchor.js";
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
import type { ExpandRow, LineHow } from "./diff-row.js";
import { DiffViewer, SPLIT_MIN_WIDTH } from "./diff-viewer.js";
import { FileTree } from "./file-tree.js";
import { selectLine, type Selection } from "./models/selection.js";
import { InlineNotice, PillButton } from "./parts.js";
import { CommitStrip, TopBar } from "./top-bar.js";

const TREE_WIDTH = 272;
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

const queryClient = new QueryClient();

export function DiffThreadsPanel(props: PluginWorkspacePanelProps<{ threadId?: string }>) {
  return (
    <QueryClientProvider client={queryClient}>
      <DiffThreadsBody {...props} />
    </QueryClientProvider>
  );
}

function DiffThreadsBody({ workspaceId, tab, layout, theme }: PluginWorkspacePanelProps<{ threadId?: string }>) {
  const { setTitle } = tab;
  const [persisted, setPersisted] = useTabState(tab, panelStateSchema, DEFAULT_STATE);
  const client = useQueryClient();
  const getDiff = useRpc(getDiffRpc);
  const listThreads = useRpc(listThreadsRpc);
  const expandContext = useRpc(expandContextRpc);
  const workspace = useWorkspace(workspaceId);
  const agents = useAgents({
    where: (agent) => agent.workspaceId === workspaceId && !agent.background && agent.status !== "closed",
    orderBy: ["lastActivityAt", "desc"],
  });
  const [selection, setSelection] = useState<Selection | null>(null);
  const [expanded, setExpanded] = useState<Record<string, Record<number, string>>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [width, setWidth] = useState(0);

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
  const activeFile = files.find((file) => file.path === persisted.selectedPath) ?? files[0] ?? null;

  const threadCounts = useMemo(() => countOpenThreads(threadsQuery.data?.threads ?? []), [threadsQuery.data]);
  const viewerThreads = useMemo(() => {
    if (activeFile === null) return [];
    const placed: { id: string; side: LineSide; endLine: number }[] = [];
    for (const thread of threadsQuery.data?.threads ?? []) {
      if (thread.status !== "open" || thread.anchor.path !== activeFile.path) continue;
      const placement = placeThread(thread.anchor, scope, files);
      if (placement.kind === "here") {
        placed.push({ id: thread.id, side: thread.anchor.side, endLine: placement.endLine });
      }
    }
    return placed;
  }, [threadsQuery.data, scope, files, activeFile]);

  const agentIds = agents.map((ref) => ref.id);
  const autoAgentId = agentIds[0] ?? null;
  const mainAgentId = persisted.diffOnly
    ? null
    : persisted.mainAgentId !== null && agentIds.includes(persisted.mainAgentId)
      ? persisted.mainAgentId
      : autoAgentId;
  const mainAgent = useAgent(mainAgentId ?? "");
  const contextLabel = mainAgentId === null ? "Diff only" : (mainAgent?.title ?? mainAgent?.provider ?? "Agent");

  const sideBySide = !layout.compact && width >= TREE_WIDTH + SPLIT_MIN_WIDTH;
  const splitAvailable = (sideBySide ? width - TREE_WIDTH : width) >= SPLIT_MIN_WIDTH;
  const effectiveView = splitAvailable ? persisted.view : "unified";

  const expansionKey = JSON.stringify([scopeKey, activeFile?.path ?? ""]);
  const expandedLines = expanded[expansionKey] ?? NO_EXPANSION;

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
        file={activeFile}
        view={effectiveView}
        expanded={expandedLines}
        threads={viewerThreads}
        selection={selection}
        theme={theme}
        onSelectLine={selectLineHandler}
        onExpand={(row) => void expandLines(row)}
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
      </View>
      {sideBySide ? null : (
        <Modal title="Files" open={drawerOpen} onOpenChange={setDrawerOpen}>
          <Modal.Content scrollable={false} style={{ flex: 1 }}>
            {tree}
          </Modal.Content>
        </Modal>
      )}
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
