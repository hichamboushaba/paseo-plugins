import type { ProjectGroup } from "../shared/layout.js";
import { isRunning } from "./model/threads.js";
import type { Row, Thread, Workspace } from "./model/types.js";

const OPEN_AGENT_TAB_PREFIX = "paseo.open-agent-tab.";

export type MenuItemId =
  | "rename"
  | "pin"
  | "unpin"
  | "new_thread"
  | "new_thread_in_workspace"
  | "new_thread_on_host"
  | "copy_branch"
  | "copy_path"
  | "archive"
  | "archive_workspace"
  | "move_to_group"
  | "new_group"
  | "no_group"
  | "edit_group"
  | "hide_project"
  | "bulk_archive"
  | "remove_project"
  | "remove_project_host"
  | "delete"
  | "move_up"
  | "move_down";

export interface MenuItem {
  id: MenuItemId;
  label: string;
  icon: string;
  disabled?: boolean;
  danger?: boolean;
  dividerBefore?: boolean;
  groupId?: string | null;
  children?: MenuItem[];
}

export interface GetMenuItemsOptions {
  canDrag: boolean;
  isSearching?: boolean;
  groups?: readonly Pick<ProjectGroup, "id" | "name">[];
  canMoveUp?: boolean;
  canMoveDown?: boolean;
}

export type ArchiveDecision =
  | { kind: "immediate" }
  | { kind: "confirm"; running: boolean; sameWorkspaceSubagents: number }
  | { kind: "workspace_last"; running: boolean; sameWorkspaceSubagents: number };

function moveItems(options: GetMenuItemsOptions): MenuItem[] {
  if (options.canDrag || options.isSearching) return [];
  // Keep Move up / Move down visible and disable at edges so menu height stays stable.
  return [
    {
      id: "move_up",
      label: "Move up",
      icon: "ArrowUp",
      ...(options.canMoveUp === false ? { disabled: true } : {}),
    },
    {
      id: "move_down",
      label: "Move down",
      icon: "ArrowDown",
      ...(options.canMoveDown === false ? { disabled: true } : {}),
    },
  ];
}

function copyItems(workspace: Workspace): MenuItem[] {
  const items: MenuItem[] = [];
  if (workspace.branch !== null && workspace.branch.trim().length > 0) {
    items.push({ id: "copy_branch", label: "Copy branch", icon: "GitBranch" });
  }
  if (workspace.directory.trim().length > 0) {
    items.push({ id: "copy_path", label: "Copy path", icon: "Copy" });
  }
  return items;
}

export function getMenuItems(row: Row, options: GetMenuItemsOptions): MenuItem[] {
  switch (row.kind) {
    case "thread": {
      if (row.isSubagent) {
        return [
          { id: "rename", label: "Rename", icon: "Pencil" },
          { id: "archive", label: "Archive", icon: "Archive", danger: true },
        ];
      }
      const items: MenuItem[] = [
        { id: "rename", label: "Rename", icon: "Pencil" },
        row.pinned
          ? { id: "unpin", label: "Unpin", icon: "PinOff" }
          : { id: "pin", label: "Pin", icon: "Pin" },
        { id: "new_thread_in_workspace", label: "New thread in this workspace", icon: "Plus" },
        ...copyItems(row.workspace),
        { id: "archive", label: "Archive", icon: "Archive", danger: true },
      ];
      if (row.pinned || row.order !== null) {
        items.push(...moveItems(options));
      }
      return items;
    }
    case "workspace": {
      const items: MenuItem[] = [
        { id: "rename", label: "Rename workspace", icon: "Pencil" },
        { id: "new_thread", label: "New thread", icon: "Plus" },
        ...copyItems(row.workspace),
        { id: "archive_workspace", label: "Archive workspace", icon: "Archive", danger: true },
      ];
      if (row.order !== null) {
        items.push(...moveItems(options));
      }
      return items;
    }
    case "project": {
      if (row.hostScoped) {
        return [
          { id: "new_thread", label: "New thread", icon: "Plus" },
          { id: "hide_project", label: "Hide from sidebar", icon: "EyeOff" },
          { id: "bulk_archive", label: "Bulk archive…", icon: "ListChecks" },
          {
            id: "remove_project_host",
            label: "Remove from this host…",
            icon: "Trash2",
            danger: true,
            dividerBefore: true,
          },
        ];
      }
      const groupChoices: MenuItem[] = [];
      for (const group of options.groups ?? []) {
        groupChoices.push({
          id: "move_to_group",
          label: group.name,
          icon: "FolderInput",
          groupId: group.id,
          ...(row.group === group.id ? { disabled: true } : {}),
        });
      }
      groupChoices.push({ id: "new_group", label: "New group", icon: "FolderPlus" });
      groupChoices.push({
        id: "no_group",
        label: "No group",
        icon: "FolderMinus",
        groupId: null,
        ...(row.group === null ? { disabled: true } : {}),
      });
      return [
        { id: "new_thread", label: "New thread", icon: "Plus" },
        { id: "move_to_group", label: "Move to group", icon: "FolderInput", children: groupChoices },
        { id: "rename", label: "Rename project", icon: "Pencil" },
        { id: "hide_project", label: "Hide from sidebar", icon: "EyeOff" },
        { id: "bulk_archive", label: "Bulk archive…", icon: "ListChecks" },
        ...moveItems(options),
        {
          id: "remove_project",
          label: "Remove project…",
          icon: "Trash2",
          danger: true,
          dividerBefore: true,
        },
      ];
    }
    case "host":
      if (row.placement === null) return [];
      return [
        { id: "new_thread_on_host", label: "New thread on this host", icon: "Plus" },
        {
          id: "remove_project_host",
          label: "Remove from this host…",
          icon: "Trash2",
          danger: true,
          dividerBefore: true,
        },
      ];
    case "group":
      return [
        { id: "rename", label: "Rename", icon: "Pencil" },
        { id: "edit_group", label: "Edit group", icon: "Palette" },
        { id: "bulk_archive", label: "Bulk archive…", icon: "ListChecks" },
        { id: "delete", label: "Delete", icon: "Trash2", danger: true },
        ...moveItems(options),
      ];
    case "host_section":
      return row.order !== null ? moveItems(options) : [];
    case "pinned":
    case "no_project":
    case "status_section":
    case "divider":
    case "fold":
    case "empty_fold":
    case "hidden_section":
    case "hidden_project":
      return [];
  }
}

export function hasOpenAgentTab(labels: Readonly<Record<string, string>>): boolean {
  for (const key of Object.keys(labels)) {
    if (key.startsWith(OPEN_AGENT_TAB_PREFIX) && labels[key] === "true") {
      return true;
    }
  }
  return false;
}

export function collectCascadeArchivedKeys(
  thread: Thread,
  threads: readonly Thread[],
  workspaceKey: string,
): Set<string> {
  const childrenByParent = new Map<string, Thread[]>();
  for (const candidate of threads) {
    if (candidate.parentKey === null) continue;
    const list = childrenByParent.get(candidate.parentKey);
    if (list) {
      list.push(candidate);
    } else {
      childrenByParent.set(candidate.parentKey, [candidate]);
    }
  }

  // Matches agent-manager.ts cascadeArchiveChildren: detach (and do not recurse into)
  // children in another workspace or with an open agent tab label.
  const archivedKeys = new Set<string>([thread.key]);
  const stack: string[] = [thread.key];
  while (stack.length > 0) {
    const parentKey = stack.pop()!;
    for (const child of childrenByParent.get(parentKey) ?? []) {
      if (archivedKeys.has(child.key)) continue;
      if (child.workspaceKey !== workspaceKey || hasOpenAgentTab(child.labels)) {
        continue;
      }
      archivedKeys.add(child.key);
      stack.push(child.key);
    }
  }
  return archivedKeys;
}

function isLiveThread(thread: Thread, threadByKey: ReadonlyMap<string, Thread>): boolean {
  const visited = new Set<string>();
  let current: Thread | undefined = thread;
  while (current) {
    if (current.background || visited.has(current.key)) return false;
    visited.add(current.key);
    if (current.parentKey === null) return true;
    current = threadByKey.get(current.parentKey);
  }
  return false;
}

export function getArchiveDecision(
  thread: Thread,
  threads: readonly Thread[],
  workspace: Workspace,
): ArchiveDecision {
  const archivedKeys = collectCascadeArchivedKeys(thread, threads, workspace.key);
  const threadByKey = new Map<string, Thread>();
  for (const candidate of threads) {
    threadByKey.set(candidate.key, candidate);
  }

  const sameWorkspaceSubagents = archivedKeys.size - 1;
  const running = isRunning(thread);
  const hasOtherThreadInWorkspace = threads.some(
    (candidate) =>
      candidate.workspaceKey === workspace.key &&
      !archivedKeys.has(candidate.key) &&
      isLiveThread(candidate, threadByKey),
  );

  if (!hasOtherThreadInWorkspace) {
    return { kind: "workspace_last", running, sameWorkspaceSubagents };
  }
  if (running || sameWorkspaceSubagents > 0) {
    return { kind: "confirm", running, sameWorkspaceSubagents };
  }
  return { kind: "immediate" };
}
