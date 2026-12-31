import type { DiffFile } from "../../shared/contracts.js";

export interface FolderNode {
  kind: "folder";
  path: string;
  name: string;
  additions: number;
  deletions: number;
  threads: number;
  children: TreeNode[];
}
export interface FileNode {
  kind: "file";
  path: string;
  name: string;
  file: DiffFile;
  threads: number;
}
export type TreeNode = FolderNode | FileNode;

function fileNode(file: DiffFile, threadCounts: Record<string, number>): FileNode {
  return { kind: "file", path: file.path, name: file.path, file, threads: threadCounts[file.path] ?? 0 };
}

function insertFile(
  nodes: TreeNode[],
  segments: string[],
  prefix: string,
  file: DiffFile,
  threadCounts: Record<string, number>,
): void {
  if (segments.length === 1) {
    nodes.push(fileNode(file, threadCounts));
    return;
  }
  const name = segments[0];
  const path = prefix === "" ? name : `${prefix}/${name}`;
  let folder: FolderNode | undefined;
  for (const node of nodes) {
    if (node.kind === "folder" && node.name === name && node.path === path) {
      folder = node;
      break;
    }
  }
  if (folder === undefined) {
    folder = { kind: "folder", path, name, additions: 0, deletions: 0, threads: 0, children: [] };
    nodes.push(folder);
  }
  insertFile(folder.children, segments.slice(1), path, file, threadCounts);
}

function compareNodes(a: TreeNode, b: TreeNode): number {
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

function aggregateAndSort(node: TreeNode): TreeNode {
  if (node.kind === "file") return node;
  const children = node.children.map(aggregateAndSort);
  let additions = 0;
  let deletions = 0;
  let threads = 0;
  for (const child of children) {
    if (child.kind === "folder") {
      additions += child.additions;
      deletions += child.deletions;
      threads += child.threads;
    } else {
      additions += child.file.additions;
      deletions += child.file.deletions;
      threads += child.threads;
    }
  }
  children.sort(compareNodes);
  return { ...node, additions, deletions, threads, children };
}

function compact(node: TreeNode): TreeNode {
  if (node.kind === "file") return node;
  let current: FolderNode = { ...node, children: node.children.map(compact) };
  while (current.children.length === 1 && current.children[0].kind === "folder") {
    const child = current.children[0];
    current = { ...child, name: `${current.name}/${child.name}`, path: child.path };
  }
  return current;
}

export function buildTree(
  files: DiffFile[],
  threadCounts: Record<string, number>,
  filter: string,
  flat: boolean,
): TreeNode[] {
  const needle = filter.trim().toLowerCase();
  const kept = needle === "" ? files : files.filter((file) => file.path.toLowerCase().includes(needle));
  if (flat) {
    return kept
      .slice()
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
      .map((file) => fileNode(file, threadCounts));
  }
  const roots: TreeNode[] = [];
  for (const file of kept) {
    insertFile(roots, file.path.split("/"), "", file, threadCounts);
  }
  return roots.map(aggregateAndSort).sort(compareNodes).map(compact);
}

export type TreeRow =
  | { kind: "folder"; key: string; depth: number; open: boolean; node: FolderNode }
  | { kind: "file"; key: string; depth: number; node: FileNode };

export function flattenTree(nodes: TreeNode[], collapsed: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      if (node.kind === "file") {
        rows.push({ kind: "file", key: `file:${node.path}`, depth, node });
        continue;
      }
      const open = !collapsed.has(node.path);
      rows.push({ kind: "folder", key: `folder:${node.path}`, depth, open, node });
      if (open) visit(node.children, depth + 1);
    }
  };
  visit(nodes, 0);
  return rows;
}

/** Puts the diff in the order the tree lists it. */
export function sortFilesLikeTree(files: DiffFile[]): DiffFile[] {
  const sorted: DiffFile[] = [];
  for (const row of flattenTree(buildTree(files, {}, "", false), new Set())) {
    if (row.kind === "file") sorted.push(row.node.file);
  }
  return sorted;
}
