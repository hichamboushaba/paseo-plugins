import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { keepPreviousData, replaceEqualDeep, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { placeThread } from "../shared/anchor.js";
import {
  type DiffFile,
  type DiffResult,
  type DiffScope,
  expandContextRpc,
  getDiffRpc,
  type ThreadView,
  watchSubscription,
} from "../shared/contracts.js";
import { contextRangesForAnchor, reachesEndOfFile, reuseUnchangedFiles } from "./models/context.js";
import { sortFilesLikeTree } from "./models/tree.js";

interface Expansion {
  lines: Record<number, string>;
  endOfFile: boolean;
}

const NO_FILES: DiffFile[] = [];

/** Must return `previous` itself when nothing changed, or a query showing placeholder data renders forever. */
function shareUnchanged(previous: unknown, next: unknown): unknown {
  if (previous === undefined) return next;
  const before = previous as DiffResult;
  const after = next as DiffResult;
  const files = reuseUnchangedFiles(before.files, after.files);
  const rest = replaceEqualDeep(before, { ...after, files: before.files });
  return files === before.files ? rest : { ...rest, files };
}

export function scopeKeyOf(scope: DiffScope): string {
  return scope.kind === "commit" ? `commit:${scope.sha}` : scope.kind;
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The diff for one scope plus the context lines loaded around it. While `holding` is true a change on
 * disk only sets `stale`, so code does not move under a selection or a half-written reply.
 */
export function useDiff({
  workspaceId,
  scope,
  threads,
  holding,
  onExpandError,
}: {
  workspaceId: string;
  scope: DiffScope;
  threads: ThreadView[];
  holding: boolean;
  onExpandError(message: string): void;
}) {
  const client = useQueryClient();
  const getDiff = useRpc(getDiffRpc);
  const expandContext = useRpc(expandContextRpc);
  const scopeKey = scopeKeyOf(scope);
  const [stale, setStale] = useState(false);

  const query = useQuery({
    queryKey: ["diff", workspaceId, scopeKey],
    queryFn: () => getDiff({ workspaceId, scope }),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: !holding,
    refetchOnReconnect: !holding,
    structuralSharing: shareUnchanged,
  });

  const reload = useCallback(() => {
    setStale(false);
    return client.invalidateQueries({ queryKey: ["diff", workspaceId] });
  }, [client, workspaceId]);

  useSubscription(watchSubscription, { workspaceId }, (event) => {
    if (event.changed === "threads") void client.invalidateQueries({ queryKey: ["threads", workspaceId] });
    else if (holding) setStale(true);
    else void reload();
  });

  useEffect(() => {
    if (stale && !holding) void reload();
  }, [stale, holding, reload]);

  // Another scope's result fills the commit menu while this one loads, but its files must not show.
  const current = query.isPlaceholderData ? undefined : query.data;
  const metaRef = useRef<DiffResult | undefined>(undefined);
  if (query.data !== undefined) metaRef.current = query.data;
  const files = useMemo(
    () => (current === undefined ? NO_FILES : sortFilesLikeTree(current.files)),
    [current?.files],
  );

  // Keyed by file object, which only survives a reload when the file did not change.
  const expansionsRef = useRef(new WeakMap<DiffFile, Expansion>());
  const [expansionVersion, bumpExpansions] = useReducer((count: number) => count + 1, 0);

  const fetchContext = useCallback(
    async (path: string, startLine: number, endLine: number): Promise<Expansion> => {
      const result = await expandContext({ workspaceId, scope, path, startLine, endLine });
      const lines: Record<number, string> = {};
      result.lines.forEach((text, index) => {
        lines[startLine + index] = text;
      });
      return { lines, endOfFile: result.endOfFile };
    },
    [expandContext, workspaceId, scopeKey],
  );

  const addExpansion = useCallback((file: DiffFile, added: Expansion) => {
    const existing = expansionsRef.current.get(file);
    expansionsRef.current.set(file, {
      lines: { ...existing?.lines, ...added.lines },
      endOfFile: existing?.endOfFile === true || added.endOfFile,
    });
    bumpExpansions();
  }, []);

  const expand = (path: string, startLine: number, endLine: number) => {
    const file = files.find((item) => item.path === path);
    if (file === undefined) return;
    fetchContext(path, startLine, endLine)
      .then((added) => addExpansion(file, added))
      .catch((error) => onExpandError(errorText(error)));
  };

  const { expandedByPath, eofByPath } = useMemo(() => {
    const expandedLines: Record<string, Record<number, string>> = {};
    const atEnd: Record<string, boolean> = {};
    for (const file of files) {
      const expansion = expansionsRef.current.get(file);
      if (expansion !== undefined) expandedLines[file.path] = expansion.lines;
      atEnd[file.path] = expansion?.endOfFile === true || reachesEndOfFile(file);
    }
    return { expandedByPath: expandedLines, eofByPath: atEnd };
  }, [files, expansionVersion]);

  // A thread started on expanded context has no line in a fresh diff until that context is loaded.
  const triedRef = useRef(new WeakMap<DiffFile, Set<string>>());
  useEffect(() => {
    for (const { id, anchor } of threads) {
      if (scopeKeyOf(anchor.scope) !== scopeKey) continue;
      const file = files.find((item) => item.path === anchor.path || item.oldPath === anchor.path);
      if (file === undefined) continue;
      const tried = triedRef.current.get(file) ?? new Set<string>();
      triedRef.current.set(file, tried);
      if (tried.has(id) || placeThread(anchor, scope, [file], expandedByPath).kind === "here") continue;
      tried.add(id);
      for (const range of contextRangesForAnchor(file, anchor)) {
        fetchContext(file.path, range.startLine, range.endLine)
          .then((added) => {
            const lines = { ...expansionsRef.current.get(file)?.lines, ...added.lines };
            if (placeThread(anchor, scope, [file], { [file.path]: lines }).kind === "here") addExpansion(file, added);
          })
          // The thread then shows as outdated, which still lets it be read and answered.
          .catch(() => undefined);
      }
    }
  }, [threads, files, expandedByPath, scopeKey, fetchContext, addExpansion]);

  return {
    files,
    commits: metaRef.current?.commits ?? [],
    repoRoot: metaRef.current?.repoRoot ?? null,
    branch: metaRef.current?.branch ?? null,
    baseBranch: metaRef.current?.baseBranch ?? null,
    baseLabel: current?.baseLabel ?? null,
    notice: current?.notice ?? null,
    loading: current === undefined && query.error === null,
    error: query.error === null ? null : errorText(query.error),
    stale,
    reload,
    expandedByPath,
    eofByPath,
    expand,
  };
}
