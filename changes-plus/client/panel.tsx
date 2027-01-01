import {
  type PluginWorkspacePanelProps,
  useAgent,
  useAgents,
  useComposers,
  usePaseo,
  useRpc,
  useTabState,
  useWorkspace,
  useWorkspaceLayout,
} from "@getpaseo/plugin/client";
import { copyText, Icon, Loading, Modal, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, type TextInput, View } from "react-native";
import { z } from "zod";
import { formatLines, placeThread, sideLines } from "../shared/anchor.js";
import {
  type DiffFile,
  type DiffScope,
  type EditSummary,
  type LineSide,
  listThreadsRpc,
  scopeSchema,
  type ThreadMode,
  type ThreadView,
} from "../shared/contracts.js";
import { CommitBanner } from "./commit-message.js";
import { Composer } from "./composer.js";
import type { RowHandlers } from "./diff-row.js";
import { DiffViewer, type JumpTarget } from "./diff-viewer.js";
import { FileContextMenu, type FileContextMenuTarget } from "./file-context-menu.js";
import { FileTree } from "./file-tree.js";
import { FindBar } from "./find-bar.js";
import { buildFileMenuItems, type FileMenuActionId, resolveDiffFilePaths } from "./models/file-actions.js";
import { findDiffMatches, type FindMatch, groupMatchesByLine, withActiveFindMatch } from "./models/find.js";
import { defaultCollapsedFiles, filterFilesByFolder } from "./models/format.js";
import { resolveFallbackAgentModel } from "./models/model-label.js";
import { buildDocumentRows } from "./models/rows.js";
import { type Selection, selectDiffLine } from "./models/selection.js";
import {
  clampSidebarWidth,
  resolveSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  sidebarBounds,
} from "./models/sidebar.js";
import { threadsAttention } from "./models/thread-status.js";
import { IconButton, InlineNotice, PillButton } from "./parts.js";
import { SendModal, type SendTarget } from "./send-modal.js";
import { SidebarResizeHandle } from "./sidebar-resize-handle.js";
import { palette, type PluginTheme } from "./theme.js";
import { FullChatSheet, InlineThread, type ThreadLines, ThreadPill, ThreadSheet } from "./thread-card.js";
import type { ThreadHost } from "./thread-conversation.js";
import { JUMPER_WIDTH, type JumperThread, ThreadJumper } from "./thread-jumper.js";
import { TopBar } from "./top-bar.js";
import { errorText, scopeKeyOf, useDiff } from "./use-diff.js";
import { useProviders } from "./use-providers.js";
import {
  attachFindListener,
  focusAndSelect,
  isPanelActiveForFind,
  readSavedSidebarWidth,
  trackDragEnd,
  writeSavedSidebarWidth,
} from "./web.js";

const SPLIT_MIN_WIDTH = 800;
/** Narrowest code area worth docking the sidebar next to; below it the sidebar floats over the code. */
const UNIFIED_CODE_WIDTH = 640;
const NO_THREADS: ThreadView[] = [];

const panelStateSchema = z.object({
  scope: scopeSchema,
  view: z.enum(["unified", "split"]),
  flatTree: z.boolean(),
  collapsedFolders: z.array(z.string()),
  mainAgentId: z.string().nullable(),
  diffOnly: z.boolean(),
  sidebarOpen: z.boolean().default(true),
  sidebarWidth: z.number().nullable().default(null),
  folderFilter: z.string().nullable().default(null),
  /** Files the user collapsed or expanded by hand, over the automatic default. */
  fileOverrides: z.record(z.string(), z.boolean()).default({}),
});
type PanelState = z.infer<typeof panelStateSchema>;

const DEFAULT_STATE: PanelState = {
  scope: { kind: "uncommitted" },
  view: "unified",
  flatTree: false,
  collapsedFolders: [],
  mainAgentId: null,
  diffOnly: false,
  sidebarOpen: true,
  sidebarWidth: null,
  folderFilter: null,
  fileOverrides: {},
};

interface Commenting {
  /** The highlighted lines. */
  current: Selection | null;
  /** Where the inline composer sits. It stays put during a drag so rows do not move under the mouse. */
  composer: Selection | null;
  sheetOpen: boolean;
}
const NOT_COMMENTING: Commenting = { current: null, composer: null, sheetOpen: false };

interface PlacedThread {
  thread: ThreadView;
  file: DiffFile | null;
  group: JumperThread["group"];
  lines: ThreadLines;
}

function selectedText(selection: Selection, file: DiffFile, expanded: Record<number, string> | undefined): string {
  return sideLines(file, selection.side, expanded)
    .filter((entry) => entry.line >= selection.from && entry.line <= selection.to)
    .map((entry) => entry.text)
    .join("\n");
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export function ChangesPlusPanel({
  workspaceId,
  tab,
  params,
  revision,
  layout,
  theme,
}: PluginWorkspacePanelProps<{ threadId?: string }>) {
  const { setTitle } = tab;
  const { compact } = layout;
  const p = palette(theme);
  const paseo = usePaseo();
  const toast = useToast();
  const client = useQueryClient();
  const listThreads = useRpc(listThreadsRpc);
  const workspace = useWorkspace(workspaceId);
  const workspaceLayout = useWorkspaceLayout(workspaceId);
  const isFocusedTab = useWorkspaceLayout(workspaceId, (l) => l.focusedTabId === tab.id);
  const rootRef = useRef<View | null>(null);

  const [state, setState] = useTabState(tab, panelStateSchema, DEFAULT_STATE);
  const stateRef = useRef(state);
  stateRef.current = state;
  const patch = useCallback(
    (change: Partial<PanelState>) => {
      stateRef.current = { ...stateRef.current, ...change };
      setState(stateRef.current);
    },
    [setState],
  );
  const { scope, folderFilter, fileOverrides } = state;
  const scopeKey = scopeKeyOf(scope);

  const [width, setWidth] = useState(0);
  const [savedSidebarWidth, setSavedSidebarWidth] = useState<number | null>(() => readSavedSidebarWidth());
  const [dragSidebarWidth, setDragSidebarWidth] = useState<number | null>(null);
  const [commenting, setCommenting] = useState<Commenting>(NOT_COMMENTING);
  const [composerDraft, setComposerDraft] = useState("");
  const [composerMode, setComposerMode] = useState<ThreadMode>("ask");
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [filesOverlayOpen, setFilesOverlayOpen] = useState(false);
  const [scopeTitleCut, setScopeTitleCut] = useState(false);
  const [jumperOpen, setJumperOpen] = useState(false);
  const [expandedThreadId, setExpandedThreadId] = useState<string | null>(null);
  const [threadSheetId, setThreadSheetId] = useState<string | null>(null);
  const [fullChatId, setFullChatId] = useState<string | null>(null);
  const [sendTarget, setSendTarget] = useState<SendTarget | null>(null);
  const [fileMenu, setFileMenu] = useState<FileContextMenuTarget | null>(null);
  const [pendingThreadId, setPendingThreadId] = useState<string | null>(null);
  const [jump, setJump] = useState<{ target: JumpTarget; scopeKey: string } | null>(null);
  const focusRequest = useRef(false);
  const autoFallbackPendingRef = useRef(params.threadId === undefined && state.scope.kind === "uncommitted");
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(0);
  const findInputRef = useRef<TextInput | null>(null);
  const pendingAutoJumpRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Which chat gives new threads their background.
  const agentIds = useAgents({
    where: (agent) => agent.workspaceId === workspaceId && !agent.background && agent.status !== "closed",
    orderBy: ["lastActivityAt", "desc"],
  }).map((ref) => ref.id);
  const autoAgentRef = useRef<string | null>(null);
  if (autoAgentRef.current === null || !agentIds.includes(autoAgentRef.current)) {
    autoAgentRef.current = agentIds[0] ?? null;
  }
  const mainAgentId = state.diffOnly
    ? null
    : state.mainAgentId !== null && agentIds.includes(state.mainAgentId)
      ? state.mainAgentId
      : autoAgentRef.current;
  const mainAgent = useAgent(mainAgentId ?? "");
  const fallbackAgent = useAgent(autoAgentRef.current ?? "");
  const providers = useProviders();
  const composerModel = useMemo(
    () => resolveFallbackAgentModel(providers, mainAgent ?? fallbackAgent),
    [providers, mainAgent, fallbackAgent],
  );
  const mainComposer = useComposers({ agentId: mainAgentId ?? "" })[0];
  const mainAgentTitle = mainAgent?.title ?? mainAgent?.provider ?? "Agent";
  const contextLabel = mainAgentId === null ? "Diff only" : mainAgentTitle;
  const changeContext = (agentId: string | null) => patch({ diffOnly: agentId === null, mainAgentId: agentId });

  const threadsQuery = useQuery({
    queryKey: ["threads", workspaceId],
    queryFn: () => listThreads({ workspaceId }),
  });
  const threads = threadsQuery.data?.threads ?? NO_THREADS;
  const editBlocked = threadsQuery.data?.editBlocked ?? null;
  const refreshThreads = () => void client.invalidateQueries({ queryKey: ["threads", workspaceId] });

  const diff = useDiff({
    workspaceId,
    scope,
    threads,
    holding: commenting.current !== null || Object.values(replyDrafts).some((text) => text.trim() !== ""),
    onExpandError: (message) => toast.error(`Could not load more lines: ${message}`),
  });
  const { files, expandedByPath, eofByPath } = diff;

  useEffect(() => {
    if (!autoFallbackPendingRef.current || diff.loading) return;
    autoFallbackPendingRef.current = false;
    if (scope.kind === "uncommitted" && diff.error === null && files.length === 0) {
      patch({ scope: { kind: "base" } });
    }
  }, [diff.loading, diff.error, files.length, scope.kind, patch]);

  useEffect(() => {
    setTitle("Changes+");
  }, [setTitle]);

  // Files
  const visibleFiles = useMemo(() => filterFilesByFolder(files, folderFilter), [files, folderFilter]);
  useEffect(() => {
    if (folderFilter !== null && files.length > 0 && visibleFiles.length === 0) patch({ folderFilter: null });
  }, [folderFilter, files, visibleFiles, patch]);

  // Defaults are kept from the first time a file shows up, so a file being read never folds by itself.
  const defaultsRef = useRef<Record<string, Record<string, boolean>>>({});
  const collapsedFiles = useMemo(() => {
    const defaults = (defaultsRef.current[scopeKey] ??= {});
    const automatic = defaultCollapsedFiles(files);
    const result = new Set<string>();
    for (const { path } of files) {
      defaults[path] ??= automatic.has(path);
      if (fileOverrides[path] ?? defaults[path]) result.add(path);
    }
    return result;
  }, [files, fileOverrides, scopeKey]);
  const setFilesCollapsed = (paths: string[], collapsed: boolean) =>
    patch({
      fileOverrides: { ...stateRef.current.fileOverrides, ...Object.fromEntries(paths.map((path) => [path, collapsed])) },
    });
  const allCollapsed = visibleFiles.length > 0 && visibleFiles.every((file) => collapsedFiles.has(file.path));

  const revealFile = (path: string) => {
    const filter = stateRef.current.folderFilter;
    if (filter !== null && !path.startsWith(`${filter}/`)) patch({ folderFilter: null });
    setFilesCollapsed([path], false);
  };
  const requestJump = (target: JumpTarget) => setJump({ target, scopeKey: scopeKeyOf(stateRef.current.scope) });
  const selectFile = (path: string) => {
    revealFile(path);
    requestJump({ path });
    setFilesOverlayOpen(false);
  };
  const toggleFolder = (path: string) => {
    const folded = state.collapsedFolders;
    patch({ collapsedFolders: folded.includes(path) ? folded.filter((item) => item !== path) : [...folded, path] });
  };

  const openFileMenuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (openFileMenuTimerRef.current !== null) clearTimeout(openFileMenuTimerRef.current);
    },
    [],
  );
  useEffect(() => setFileMenu(null), [scopeKey]);

  const openFileContextMenu = useCallback(
    (file: DiffFile, point: { x: number; y: number }) => {
      if (openFileMenuTimerRef.current !== null) {
        clearTimeout(openFileMenuTimerRef.current);
        openFileMenuTimerRef.current = null;
      }
      if (compact && filesOverlayOpen) {
        setFilesOverlayOpen(false);
        if (Platform.OS === "ios") {
          openFileMenuTimerRef.current = setTimeout(() => {
            openFileMenuTimerRef.current = null;
            setFileMenu({ file, x: point.x, y: point.y });
          }, 250);
          return;
        }
      }
      setFileMenu({ file, x: point.x, y: point.y });
    },
    [compact, filesOverlayOpen],
  );

  const fileMenuPaths = useMemo(
    () =>
      fileMenu === null
        ? null
        : resolveDiffFilePaths({
            filePath: fileMenu.file.path,
            repoRoot: diff.repoRoot,
            workspaceDirectory: workspace?.directory ?? null,
          }),
    [fileMenu, diff.repoRoot, workspace?.directory],
  );

  const fileMenuItems = useMemo(
    () =>
      fileMenu === null || fileMenuPaths === null
        ? []
        : buildFileMenuItems({
            file: fileMenu.file,
            paths: fileMenuPaths,
            canOpenToSide: !compact,
          }),
    [fileMenu, fileMenuPaths, compact],
  );

  const handleFileMenuAction = useCallback(
    (action: FileMenuActionId) => {
      const paths = fileMenuPaths;
      setFileMenu(null);
      if (paths === null) return;
      switch (action) {
        case "open-file": {
          setFilesOverlayOpen(false);
          try {
            workspaceLayout.open({ panelId: "paseo/file", params: { path: paths.openPath } });
          } catch (error) {
            toast.error(`Could not open file: ${errorText(error)}`);
          }
          return;
        }
        case "open-to-side": {
          setFilesOverlayOpen(false);
          try {
            const opened = workspaceLayout.open(
              { panelId: "paseo/file", params: { path: paths.openPath } },
              { placement: { type: "beside" } },
            );
            const selfPaneId = workspaceLayout.get().tabs.find((entry) => entry.id === tab.id)?.paneId ?? null;
            if (selfPaneId !== null && opened.paneId === selfPaneId) {
              workspaceLayout.move(opened.tabId, { type: "beside" });
              workspaceLayout.focus(opened.tabId);
            }
          } catch (error) {
            toast.error(`Could not open file to the side: ${errorText(error)}`);
          }
          return;
        }
        case "reveal-in-files": {
          if (paths.revealPath === null) return;
          setFilesOverlayOpen(false);
          try {
            workspaceLayout.open(
              { panelId: "paseo/files", params: { reveal: paths.revealPath } },
              { placement: { type: "explorer" } },
            );
            workspaceLayout.explorer.show();
          } catch (error) {
            toast.error(`Could not reveal file: ${errorText(error)}`);
          }
          return;
        }
        case "copy-path": {
          if (paths.absolutePath === null) return;
          void copyText(paths.absolutePath)
            .then(() => toast.show("Path copied", { variant: "success" }))
            .catch((error) => toast.error(`Could not copy path: ${errorText(error)}`));
          return;
        }
        case "copy-relative-path": {
          void copyText(paths.relativePath)
            .then(() => toast.show("Relative path copied", { variant: "success" }))
            .catch((error) => toast.error(`Could not copy path: ${errorText(error)}`));
          return;
        }
      }
    },
    [fileMenuPaths, tab.id, toast, workspaceLayout],
  );

  // Threads
  const placedThreads = useMemo(() => {
    const placed = new Map<string, PlacedThread>();
    for (const thread of threads) {
      const { path } = thread.anchor;
      const placement = placeThread(thread.anchor, scope, files, expandedByPath);
      placed.set(thread.id, {
        thread,
        file: files.find((file) => file.path === path || file.oldPath === path) ?? null,
        group: placement.kind,
        lines: placement.kind === "here" ? placement : null,
      });
    }
    return placed;
  }, [threads, scopeKey, files, expandedByPath]);

  const threadsByFile = useMemo(() => {
    const placed: Record<string, { id: string; side: LineSide; endLine: number }[]> = {};
    const outdated: Record<string, string[]> = {};
    const openCounts: Record<string, number> = {};
    for (const { thread, file, group, lines } of placedThreads.values()) {
      if (file === null || group === "other") continue;
      const open = thread.status === "open";
      if (lines !== null) {
        (placed[file.path] ??= []).push({ id: thread.id, side: thread.anchor.side, endLine: lines.endLine });
      } else if (open) {
        (outdated[file.path] ??= []).push(thread.id);
      }
      if (open) openCounts[file.path] = (openCounts[file.path] ?? 0) + 1;
    }
    return { placed, outdated, openCounts };
  }, [placedThreads]);

  const jumperThreads = useMemo(
    () =>
      [...placedThreads.values()].map(({ thread, group, lines }) => ({
        thread,
        group,
        startLine: lines?.startLine ?? thread.anchor.startLine,
        endLine: lines?.endLine ?? thread.anchor.endLine,
      })),
    [placedThreads],
  );
  const openThreadCount = threads.filter((thread) => thread.status === "open").length;

  const handledParamRef = useRef<string | null>(null);
  useEffect(() => {
    const token = `${revision}:${params.threadId}`;
    if (params.threadId === undefined || handledParamRef.current === token) return;
    handledParamRef.current = token;
    setPendingThreadId(params.threadId);
  }, [params.threadId, revision]);

  // Going to a thread can first need its scope loaded, so this runs again until the thread has a place.
  useEffect(() => {
    if (pendingThreadId === null || threadsQuery.data === undefined || diff.loading) return;
    const target = placedThreads.get(pendingThreadId);
    if (target === undefined) {
      setPendingThreadId(null);
      toast.error("That thread no longer exists.");
      return;
    }
    if (target.group === "other") {
      patch({ scope: target.thread.anchor.scope });
      return;
    }
    setPendingThreadId(null);
    // Resolved outdated threads have no row in the diff.
    if (target.file === null || (target.lines === null && target.thread.status === "resolved")) {
      setThreadSheetId(target.thread.id);
      return;
    }
    revealFile(target.file.path);
    if (!compact) setExpandedThreadId(target.thread.id);
    requestJump({ threadId: target.thread.id });
  }, [pendingThreadId, placedThreads, threadsQuery.data, diff.loading]);

  // Commenting
  const { current: selection } = commenting;
  const inlineComposer = Platform.OS === "web" && !compact;
  const draggingRef = useRef(false);
  const latest = useRef({ inlineComposer, expand: diff.expand });
  latest.current = { inlineComposer, expand: diff.expand };
  const rowHandlers = useMemo<RowHandlers>(
    () => ({
      onMousePress(target, shift) {
        draggingRef.current = true;
        setCommenting((now) => ({ ...now, current: selectDiffLine(now.current, target, shift ? "extend" : "click") }));
        trackDragEnd(() => {
          draggingRef.current = false;
          focusRequest.current = latest.current.inlineComposer;
          setCommenting((now) => ({ ...now, composer: latest.current.inlineComposer ? now.current : null }));
        });
      },
      onMouseEnter(target) {
        if (!draggingRef.current) return;
        setCommenting((now) => ({ ...now, current: selectDiffLine(now.current, target, "drag") }));
      },
      onTap(target) {
        setCommenting((now) => ({
          current: selectDiffLine(now.current, target, "tap"),
          composer: null,
          sheetOpen: false,
        }));
      },
      onExpand(path, startLine, endLine) {
        latest.current.expand(path, startLine, endLine);
      },
    }),
    [],
  );
  const stopCommenting = () => setCommenting(NOT_COMMENTING);

  useEffect(stopCommenting, [scopeKey]);

  // A reload can change the code under a selection, and a comment must not land on other lines.
  const selectionFile = selection === null ? undefined : files.find((file) => file.path === selection.path);
  const selectionFileRef = useRef(selectionFile);
  useEffect(() => {
    const before = selectionFileRef.current;
    selectionFileRef.current = selectionFile;
    if (selection === null || before === undefined || before === selectionFile || diff.loading) return;
    if (before.path !== selection.path) return;
    const expanded = expandedByPath[selection.path];
    if (
      selectionFile !== undefined &&
      selectedText(selection, selectionFile, expanded) === selectedText(selection, before, expanded)
    ) {
      return;
    }
    stopCommenting();
    if (composerDraft.trim() !== "") {
      toast.show("The selected lines changed. Select lines again to continue your comment.", { variant: "warning" });
    }
  }, [selectionFile]);

  const rows = useMemo(
    () =>
      buildDocumentRows({
        files: visibleFiles,
        collapsedFiles,
        view: splitShown(state.view, compact, width),
        expandedByPath,
        eofByPath,
        placedThreadsByPath: threadsByFile.placed,
        outdatedThreadsByPath: threadsByFile.outdated,
        openThreadCountsByPath: threadsByFile.openCounts,
        selection: commenting.composer,
      }),
    [visibleFiles, collapsedFiles, state.view, compact, width, expandedByPath, eofByPath, threadsByFile, commenting.composer],
  );

  // Diff-only text finder
  const findMatches = useMemo(
    () => (findOpen ? findDiffMatches(visibleFiles, expandedByPath, findQuery) : []),
    [findOpen, visibleFiles, expandedByPath, findQuery],
  );
  const activeFindIndex = findMatches.length === 0 ? 0 : Math.min(findIndex, findMatches.length - 1);
  const baseFindByLine = useMemo(
    () => (findMatches.length === 0 ? undefined : groupMatchesByLine(findMatches)),
    [findMatches],
  );
  const findByLine = useMemo(
    () => (baseFindByLine === undefined ? undefined : withActiveFindMatch(baseFindByLine, findMatches[activeFindIndex])),
    [baseFindByLine, findMatches, activeFindIndex],
  );
  const clearPendingAutoJump = () => {
    if (pendingAutoJumpRef.current !== null) {
      clearTimeout(pendingAutoJumpRef.current);
      pendingAutoJumpRef.current = null;
    }
  };
  const jumpToMatch = (match: FindMatch) => {
    if (collapsedFiles.has(match.path)) revealFile(match.path);
    requestJump({ path: match.path, side: match.side, line: match.line });
  };
  const jumpToFirstMatch = () => {
    const first = findMatches[0];
    if (first !== undefined) jumpToMatch(first);
  };
  const jumpToFirstMatchRef = useRef(jumpToFirstMatch);
  jumpToFirstMatchRef.current = jumpToFirstMatch;

  useEffect(() => {
    if (!findOpen || findQuery.length === 0) return;
    pendingAutoJumpRef.current = setTimeout(() => {
      pendingAutoJumpRef.current = null;
      jumpToFirstMatchRef.current();
    }, 150);
    return clearPendingAutoJump;
  }, [findOpen, findQuery, scopeKey]);

  const refocusFind = () => {
    setTimeout(() => focusAndSelect(findInputRef.current), 0);
  };
  const openFind = () => {
    setFindOpen(true);
    refocusFind();
  };
  const closeFind = () => setFindOpen(false);
  const changeFindQuery = (next: string) => {
    setFindQuery(next);
    setFindIndex(0);
  };
  const stepFind = (delta: 1 | -1) => {
    if (findMatches.length === 0) return;
    clearPendingAutoJump();
    const nextIndex = (activeFindIndex + delta + findMatches.length) % findMatches.length;
    setFindIndex(nextIndex);
    jumpToMatch(findMatches[nextIndex]);
  };

  const findShortcut = {
    isFocusedTab,
    isOpen: findOpen,
    blocked:
      filesOverlayOpen ||
      commenting.sheetOpen ||
      threadSheetId !== null ||
      fullChatId !== null ||
      sendTarget !== null ||
      fileMenu !== null,
    open: openFind,
    step: stepFind,
    close: closeFind,
  };
  const findShortcutRef = useRef(findShortcut);
  findShortcutRef.current = findShortcut;
  useEffect(
    () =>
      attachFindListener({
        shouldHandle: () =>
          !findShortcutRef.current.blocked &&
          isPanelActiveForFind(rootRef.current, findShortcutRef.current.isFocusedTab),
        isOpen: () => findShortcutRef.current.isOpen,
        onFind: () => findShortcutRef.current.open(),
        onStep: (direction) => findShortcutRef.current.step(direction === "prev" ? -1 : 1),
        onClose: () => findShortcutRef.current.close(),
      }),
    [],
  );

  const renderComposer = (inSheet: boolean): ReactNode => {
    if (selection === null || selectionFile === undefined) return null;
    const expanded = expandedByPath[selectionFile.path];
    return (
      <Composer
        inSheet={inSheet}
        workspaceId={workspaceId}
        file={selectionFile}
        scope={scope}
        selection={selection}
        availableLines={sideLines(selectionFile, selection.side, expanded).map((entry) => entry.line)}
        expanded={expanded}
        agentIds={agentIds}
        mainAgentId={mainAgentId}
        contextLabel={contextLabel}
        model={composerModel}
        editBlocked={editBlocked}
        draft={composerDraft}
        mode={composerMode}
        focusRequest={focusRequest}
        theme={theme}
        onChangeSelection={(next) => setCommenting((now) => ({ ...now, current: next }))}
        onChangeContext={changeContext}
        onChangeDraft={setComposerDraft}
        onChangeMode={setComposerMode}
        onCancel={stopCommenting}
        onSendToMainChat={(lineRange, prefillText) => {
          // Stacked sheets fight over gestures on phones; the draft stays for when this one closes.
          setCommenting((now) => ({ ...now, sheetOpen: false }));
          setSendTarget({ kind: "direct", path: selection.path, lineRange, prefillText });
        }}
        onCreated={(threadId) => {
          stopCommenting();
          setComposerDraft("");
          setComposerMode("ask");
          if (compact) toast.show("Thread started", { variant: "success" });
          else setExpandedThreadId(threadId);
          refreshThreads();
        }}
      />
    );
  };

  const noteEdit = (thread: ThreadView, edit: EditSummary) => {
    if (mainAgentId === null) return;
    const names = edit.files.map((file) => file.path).join(", ");
    const lines = formatLines(thread.anchor.startLine, thread.anchor.endLine);
    const note = `Edited ${names} via Changes+ (${thread.anchor.path} ${lines})`;
    if (mainComposer !== undefined) {
      mainComposer.insertText(note);
      toast.show(`Added to the draft in ${mainAgentTitle}`, { variant: "success" });
      return;
    }
    paseo.agents
      .ref(mainAgentId)
      .send(note, { activeTurnBehavior: "queue" })
      .then(() => toast.show(`Sent to ${mainAgentTitle}`, { variant: "success" }))
      .catch((error) => toast.error(errorText(error)));
  };

  const threadHost: ThreadHost = {
    workspaceId,
    mainAgentId,
    editBlocked,
    scopeKind: scope.kind,
    theme,
    drafts: replyDrafts,
    onChangeDraft: (threadId, text) => setReplyDrafts((drafts) => ({ ...drafts, [threadId]: text })),
    onOpenFullChat: (threadId) => {
      setThreadSheetId(null);
      setFullChatId(threadId);
    },
    onSendToMainChat: (thread, messages) => {
      setThreadSheetId(null);
      setSendTarget({ kind: "thread", thread, messages });
    },
    onNoteEdit: noteEdit,
    onViewUncommitted: (path) => {
      autoFallbackPendingRef.current = false;
      setThreadSheetId(null);
      patch({ scope: { kind: "uncommitted" } });
      revealFile(path);
      requestJump({ path });
    },
    onDeleted: (threadId) => {
      setThreadSheetId((id) => (id === threadId ? null : id));
      setReplyDrafts(({ [threadId]: _, ...rest }) => rest);
    },
    onThreadsChanged: refreshThreads,
    onFilesChanged: () => void diff.reload(),
  };

  const renderThread = (threadId: string): ReactNode => {
    const placed = placedThreads.get(threadId);
    if (placed === undefined) return null;
    if (!compact && expandedThreadId === threadId) {
      return (
        <InlineThread
          thread={placed.thread}
          lines={placed.lines}
          host={threadHost}
          onCollapse={() => setExpandedThreadId(null)}
        />
      );
    }
    return (
      <ThreadPill
        thread={placed.thread}
        lines={placed.lines}
        host={threadHost}
        onOpen={() => (compact ? setThreadSheetId(threadId) : setExpandedThreadId(threadId))}
      />
    );
  };

  // Layout
  const splitAvailable = !compact && width >= SPLIT_MIN_WIDTH;
  const view = splitShown(state.view, compact, width);
  const minCodeWidth = view === "split" ? SPLIT_MIN_WIDTH : UNIFIED_CODE_WIDTH;
  const docked = !compact && width - SIDEBAR_DEFAULT_WIDTH >= minCodeWidth;
  const sidebarShown = docked && state.sidebarOpen;
  const sidebarLimits = sidebarBounds({ panelWidth: width, view, docked });
  const sidebarLimitsRef = useRef(sidebarLimits);
  sidebarLimitsRef.current = sidebarLimits;
  const sidebarWidth = resolveSidebarWidth({
    panelWidth: width,
    view,
    docked,
    preferredWidth: dragSidebarWidth ?? state.sidebarWidth ?? savedSidebarWidth,
  });
  const commitSidebarWidth = useCallback(
    (next: number) => {
      const clamped = clampSidebarWidth(next, sidebarLimitsRef.current);
      setDragSidebarWidth(null);
      setSavedSidebarWidth(clamped);
      writeSavedSidebarWidth(clamped);
      patch({ sidebarWidth: clamped });
    },
    [patch],
  );
  const cancelSidebarDrag = useCallback(() => setDragSidebarWidth(null), []);
  const resetSidebarWidth = useCallback(() => {
    setDragSidebarWidth(null);
    setSavedSidebarWidth(null);
    writeSavedSidebarWidth(null);
    patch({ sidebarWidth: null });
  }, [patch]);
  const besideSidebar = width - (sidebarShown ? sidebarWidth : 0);
  const jumperPlacement = compact ? "modal" : besideSidebar - JUMPER_WIDTH >= minCodeWidth ? "docked" : "overlay";
  const viewerWidth = besideSidebar - (jumperOpen && jumperPlacement === "docked" ? JUMPER_WIDTH : 0);
  const selectionBarShown = selection !== null && commenting.composer === null && !draggingRef.current;
  const hiddenFileCount = files.length - visibleFiles.length;
  const activeCommit =
    scope.kind === "commit" ? (diff.commits.find((commit) => commit.sha === scope.sha) ?? null) : null;

  const sidebarResizeHandle = (
    <SidebarResizeHandle
      width={sidebarWidth}
      min={sidebarLimits.min}
      max={sidebarLimits.max}
      theme={theme}
      onPreview={setDragSidebarWidth}
      onCommit={commitSidebarWidth}
      onCancel={cancelSidebarDrag}
      onReset={resetSidebarWidth}
    />
  );

  const tree = (
    <FileTree
      files={files}
      threadCounts={threadsByFile.openCounts}
      folderFilter={folderFilter}
      collapsedFolders={state.collapsedFolders}
      flat={state.flatTree}
      contextMenuPath={fileMenu?.file.path ?? null}
      onFlatChange={(flatTree) => patch({ flatTree })}
      onToggleFolder={toggleFolder}
      onFilterFolder={(path) => patch({ folderFilter: path })}
      onSelectFile={selectFile}
      onFileContextMenu={openFileContextMenu}
      theme={theme}
    />
  );

  let body: ReactNode;
  if (diff.loading || width === 0) {
    body = <Loading />;
  } else if (files.length === 0) {
    body = (
      <EmptyDiff
        text={
          diff.error !== null
            ? `Could not load the diff: ${diff.error}`
            : diff.notice ?? (scope.kind === "uncommitted" ? "No uncommitted changes." : "No changes here.")
        }
        action={
          diff.error !== null ? (
            <PillButton tone="secondary" size="md" label="Try again" onPress={() => void diff.reload()} theme={theme} />
          ) : scope.kind === "base" ? null : (
            <PillButton
              tone="secondary"
              size="md"
              label="Show all changes"
              onPress={() => patch({ scope: { kind: "base" } })}
              theme={theme}
            />
          )
        }
        theme={theme}
      />
    );
  } else {
    body = (
      <DiffViewer
        key={scopeKey}
        rows={rows}
        width={viewerWidth}
        selection={selection}
        findByLine={findByLine}
        jump={jump?.scopeKey === scopeKey ? jump.target : null}
        handlers={rowHandlers}
        theme={theme}
        bottomInset={selectionBarShown ? 80 : 24}
        contextMenuPath={fileMenu?.file.path ?? null}
        footer={
          hiddenFileCount === 0 ? null : (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, padding: 16 }}>
              <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
                {`${plural(hiddenFileCount, "file")} hidden`}
              </Text>
              <PillButton tone="secondary" label="Show all" onPress={() => patch({ folderFilter: null })} theme={theme} />
            </View>
          )
        }
        onJumped={() => setJump(null)}
        onToggleFile={(path, collapsed) => setFilesCollapsed([path], collapsed)}
        onFileContextMenu={openFileContextMenu}
        renderComposer={() => renderComposer(false)}
        renderThread={renderThread}
      />
    );
  }

  return (
    <View
      ref={rootRef}
      style={{ flex: 1, minHeight: 0, minWidth: 0, backgroundColor: p.surface0 }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <TopBar
        theme={theme}
        compact={compact}
        width={width}
        fileCount={visibleFiles.length}
        filesOpen={docked ? sidebarShown : filesOverlayOpen}
        filtered={folderFilter !== null}
        onToggleFiles={() =>
          docked ? patch({ sidebarOpen: !state.sidebarOpen }) : setFilesOverlayOpen((open) => !open)
        }
        scope={scope}
        branch={diff.branch ?? workspace?.branch ?? null}
        baseBranch={diff.baseBranch}
        baseLabel={diff.baseLabel}
        commits={diff.commits}
        onScopeChange={(next) => {
          autoFallbackPendingRef.current = false;
          patch({ scope: next });
        }}
        onScopeTitleCutChange={setScopeTitleCut}
        additions={visibleFiles.reduce((sum, file) => sum + file.additions, 0)}
        deletions={visibleFiles.reduce((sum, file) => sum + file.deletions, 0)}
        threadCount={openThreadCount}
        attention={threadsAttention(threads)}
        threadsOpen={jumperOpen}
        onToggleThreads={() => setJumperOpen((open) => !open)}
        allCollapsed={allCollapsed}
        onToggleCollapseAll={() => setFilesCollapsed(visibleFiles.map((file) => file.path), !allCollapsed)}
        view={view}
        splitAvailable={splitAvailable}
        onViewChange={(next) => patch({ view: next })}
        agentIds={agentIds}
        mainAgentId={mainAgentId}
        onContextChange={changeContext}
        onOpenFind={openFind}
        onRefresh={() => {
          void diff.reload();
          refreshThreads();
        }}
      />

      <View style={{ flex: 1, minHeight: 0, minWidth: 0, flexDirection: "row" }}>
        {sidebarShown ? (
          <View
            style={{
              position: "relative",
              zIndex: 1,
              width: sidebarWidth,
              minHeight: 0,
              borderRightWidth: 1,
              borderRightColor: p.border,
              backgroundColor: p.surface1,
            }}
          >
            {tree}
            {sidebarResizeHandle}
          </View>
        ) : null}

        <View style={{ flex: 1, minHeight: 0, minWidth: 0 }}>
          {activeCommit !== null && (scopeTitleCut || activeCommit.body !== "") ? (
            <CommitBanner
              key={activeCommit.sha}
              commit={activeCommit}
              subjectCut={scopeTitleCut}
              compact={compact}
              theme={theme}
            />
          ) : null}
          {folderFilter === null || files.length === 0 ? null : (
            <Strip theme={theme}>
              <Icon name="ListFilter" size={14} color={p.infoText} />
              <Text
                numberOfLines={1}
                ellipsizeMode="head"
                style={{ flexShrink: 1, color: p.foreground, fontSize: p.fontSize.sm, fontWeight: "500" }}
              >
                {`${folderFilter}/`}
              </Text>
              <Text style={{ flex: 1, color: p.foregroundMuted, fontSize: p.fontSize.sm }}>
                {`${visibleFiles.length} of ${plural(files.length, "file")}`}
              </Text>
              <IconButton
                icon="X"
                label="Show all files"
                onPress={() => patch({ folderFilter: null })}
                theme={theme}
              />
            </Strip>
          )}
          {diff.stale ? (
            <Strip theme={theme}>
              <Icon name="RefreshCw" size={14} color={p.infoText} />
              <Text style={{ flex: 1, color: p.foreground, fontSize: p.fontSize.sm }}>Diff updated</Text>
              <PillButton tone="secondary" label="Reload" onPress={() => void diff.reload()} theme={theme} />
            </Strip>
          ) : null}
          {files.length > 0 && (diff.error !== null || diff.notice !== null) ? (
            <View style={{ padding: 8 }}>
              <InlineNotice
                tone={diff.error === null ? "info" : "danger"}
                text={diff.error === null ? (diff.notice ?? "") : `Could not refresh the diff: ${diff.error}`}
                theme={theme}
              />
            </View>
          ) : null}
          {threadsQuery.isError ? (
            <View style={{ padding: 8 }}>
              <InlineNotice
                tone="danger"
                text={`Could not load threads: ${errorText(threadsQuery.error)}`}
                theme={theme}
              />
            </View>
          ) : null}
          {findOpen ? (
            <FindBar
              query={findQuery}
              matchCount={findMatches.length}
              activeIndex={activeFindIndex}
              inputRef={findInputRef}
              theme={theme}
              onChangeQuery={changeFindQuery}
              onNext={() => stepFind(1)}
              onPrev={() => stepFind(-1)}
              onClose={closeFind}
              onRefocus={refocusFind}
            />
          ) : null}
          {body}
          {selectionBarShown ? (
            <SelectionBar
              selection={selection}
              theme={theme}
              onComment={() => {
                focusRequest.current = true;
                setCommenting((now) => ({ ...now, sheetOpen: true }));
              }}
              onClear={stopCommenting}
            />
          ) : null}
        </View>

        {!docked && !compact && filesOverlayOpen ? (
          <>
            <Pressable
              accessibilityLabel="Close files"
              onPress={() => setFilesOverlayOpen(false)}
              style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 30 }}
            />
            <View
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: 0,
                width: sidebarWidth,
                zIndex: 31,
                borderRightWidth: 1,
                borderRightColor: p.border,
                backgroundColor: p.surface1,
              }}
            >
              {tree}
              {sidebarResizeHandle}
            </View>
          </>
        ) : null}

        <ThreadJumper
          open={jumperOpen}
          placement={jumperPlacement}
          threads={jumperThreads}
          theme={theme}
          onClose={() => setJumperOpen(false)}
          onSelect={(threadId) => {
            if (jumperPlacement !== "docked") setJumperOpen(false);
            setPendingThreadId(threadId);
          }}
        />
      </View>

      {compact ? (
        <Modal title="Files" open={filesOverlayOpen} onOpenChange={setFilesOverlayOpen}>
          <Modal.Content scrollable={false} style={{ flex: 1 }} contentContainerStyle={{ flex: 1, padding: 4, gap: 0 }}>
            {tree}
          </Modal.Content>
        </Modal>
      ) : null}
      <Modal
        title="New thread"
        open={commenting.sheetOpen && selection !== null}
        onOpenChange={(open) => (open ? undefined : setCommenting((now) => ({ ...now, sheetOpen: false })))}
      >
        <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
          {commenting.sheetOpen ? renderComposer(true) : null}
        </Modal.Content>
      </Modal>
      <ThreadSheet
        thread={threadSheetId === null ? null : (placedThreads.get(threadSheetId)?.thread ?? null)}
        lines={threadSheetId === null ? null : (placedThreads.get(threadSheetId)?.lines ?? null)}
        host={threadHost}
        onClose={() => setThreadSheetId(null)}
      />
      <FullChatSheet
        thread={fullChatId === null ? null : (placedThreads.get(fullChatId)?.thread ?? null)}
        host={threadHost}
        onClose={() => setFullChatId(null)}
      />
      <SendModal
        target={sendTarget}
        mainAgentId={mainAgentId}
        mainAgentTitle={mainAgentTitle}
        mainAgentRunning={mainAgent?.status === "running" || mainAgent?.status === "initializing"}
        theme={theme}
        onClose={() => setSendTarget(null)}
        onSent={(target) => {
          if (target.kind === "thread") {
            refreshThreads();
            return;
          }
          stopCommenting();
          setComposerDraft("");
        }}
      />
      <FileContextMenu
        target={fileMenu}
        items={fileMenuItems}
        compact={compact}
        theme={theme}
        onSelect={handleFileMenuAction}
        onClose={() => setFileMenu(null)}
      />
    </View>
  );
}

function splitShown(view: PanelState["view"], compact: boolean, width: number): PanelState["view"] {
  return !compact && width >= SPLIT_MIN_WIDTH ? view : "unified";
}

function Strip({ theme, children }: { theme: PluginTheme; children: ReactNode }) {
  const p = palette(theme);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 36,
        paddingLeft: 12,
        paddingRight: 8,
        borderBottomWidth: 1,
        borderBottomColor: p.border,
        backgroundColor: p.infoTint,
      }}
    >
      {children}
    </View>
  );
}

function EmptyDiff({ text, action, theme }: { text: string; action: ReactNode; theme: PluginTheme }) {
  const p = palette(theme);
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
      <Text style={{ color: p.foregroundMuted, fontSize: p.fontSize.base, textAlign: "center" }}>{text}</Text>
      {action}
    </View>
  );
}

function SelectionBar({
  selection,
  theme,
  onComment,
  onClear,
}: {
  selection: Selection;
  theme: PluginTheme;
  onComment(): void;
  onClear(): void;
}) {
  const p = palette(theme);
  return (
    <View
      style={{
        position: "absolute",
        left: 12,
        right: 12,
        bottom: 12,
        zIndex: 20,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        padding: 6,
        paddingLeft: 14,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: p.border,
        backgroundColor: p.surface1,
      }}
    >
      <Text style={{ flex: 1, minWidth: 0, color: p.foreground, fontSize: p.fontSize.base }}>
        <Text style={{ fontWeight: "500" }}>{formatLines(selection.from, selection.to)}</Text>
        <Text style={{ color: p.foregroundMuted }}>{` · ${plural(selection.to - selection.from + 1, "line")}`}</Text>
      </Text>
      <PillButton tone="primary" icon="MessageSquarePlus" label="Comment" onPress={onComment} theme={theme} />
      <IconButton icon="X" label="Clear selection" onPress={onClear} theme={theme} />
    </View>
  );
}
