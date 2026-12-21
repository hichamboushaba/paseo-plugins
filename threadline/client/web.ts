import { Platform } from "react-native";

const ROW_KEY_ATTR = "data-threadline-row-key";
const DRAG_MIME = "application/x-paseo-threadline-row";

interface DomRect {
  top: number;
  height: number;
}

interface DomDataTransfer {
  effectAllowed: string;
  dropEffect: string;
  types: { length: number; [index: number]: string };
  setData(format: string, data: string): void;
  getData(format: string): string;
}

interface DomEvent {
  target: unknown;
  clientX: number;
  clientY: number;
  key?: string;
  dataTransfer?: DomDataTransfer | null;
  preventDefault(): void;
  stopPropagation(): void;
}

interface DomStyle {
  border?: string;
  padding?: string;
  margin?: string;
  background?: string;
}

interface DomElement {
  draggable: boolean;
  style?: DomStyle;
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  closest?(selector: string): DomElement | null;
  getBoundingClientRect(): DomRect;
  addEventListener(type: string, listener: (event: DomEvent) => void): void;
  removeEventListener(type: string, listener: (event: DomEvent) => void): void;
  showPopover?(): void;
  hidePopover?(): void;
}

interface DomWindow {
  addEventListener(type: string, listener: (event: DomEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: DomEvent) => void, capture?: boolean): void;
}

function getWindow(): DomWindow | null {
  if (Platform.OS !== "web") return null;
  const w = (globalThis as { window?: DomWindow }).window;
  return w ?? null;
}

function closestRow(target: unknown): DomElement | null {
  if (!target || typeof target !== "object") return null;
  const el = target as DomElement;
  if (typeof el.closest === "function") {
    return el.closest(`[${ROW_KEY_ATTR}]`);
  }
  return null;
}

function hasDragMime(dataTransfer: DomDataTransfer | null | undefined): boolean {
  if (!dataTransfer || !dataTransfer.types) return false;
  for (let i = 0; i < dataTransfer.types.length; i += 1) {
    if (dataTransfer.types[i] === DRAG_MIME) return true;
  }
  return false;
}

export function registerRowElement(node: unknown, key: string, draggable: boolean): void {
  if (!getWindow() || !node || typeof node !== "object") return;
  const el = node as DomElement;
  el.draggable = draggable;
  if (typeof el.setAttribute === "function") {
    el.setAttribute(ROW_KEY_ATTR, key);
  }
}

export interface ListHandlers {
  onDragStart(rowKey: string): void;
  canDrop?(draggedKey: string, targetKey: string, lowerHalf: boolean): boolean;
  onDragOver(targetKey: string, lowerHalf: boolean): void;
  onDrop(draggedKey: string, targetKey: string, lowerHalf: boolean): void;
  onDragCancel(): void;
  onContextMenu?(rowKey: string, x: number, y: number): void;
}

export function attachContextMenuHandler(
  node: unknown,
  onContextMenu: (rowKey: string, x: number, y: number) => void,
): () => void {
  const win = getWindow();
  if (!win || !node || typeof node !== "object") {
    return () => {};
  }
  const container = node as DomElement;
  const handleContextMenu = (event: DomEvent) => {
    const rowEl = closestRow(event.target);
    if (!rowEl) return;
    const key = rowEl.getAttribute(ROW_KEY_ATTR);
    if (!key) return;
    event.preventDefault();
    event.stopPropagation();
    onContextMenu(key, event.clientX, event.clientY);
  };
  container.addEventListener("contextmenu", handleContextMenu);
  return () => {
    container.removeEventListener("contextmenu", handleContextMenu);
  };
}

export function attachListHandlers(node: unknown, handlers: ListHandlers): () => void {
  const win = getWindow();
  if (!win || !node || typeof node !== "object") {
    return () => {};
  }
  const container = node as DomElement;
  let activeDragKey: string | null = null;
  let dropped = false;

  const isLowerHalf = (rowEl: DomElement, clientY: number): boolean => {
    const rect = rowEl.getBoundingClientRect();
    return clientY >= rect.top + rect.height / 2;
  };

  const handleDragStart = (event: DomEvent) => {
    const rowEl = closestRow(event.target);
    if (!rowEl || !rowEl.draggable) return;
    const key = rowEl.getAttribute(ROW_KEY_ATTR);
    if (!key) return;
    activeDragKey = key;
    dropped = false;
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(DRAG_MIME, key);
    }
    handlers.onDragStart(key);
  };

  const handleDragOver = (event: DomEvent) => {
    if (!activeDragKey && !hasDragMime(event.dataTransfer)) return;
    const rowEl = closestRow(event.target);
    if (!rowEl) return;
    const targetKey = rowEl.getAttribute(ROW_KEY_ATTR);
    if (!targetKey) return;
    const lowerHalf = isLowerHalf(rowEl, event.clientY);
    const allowed =
      !handlers.canDrop ||
      (activeDragKey !== null && handlers.canDrop(activeDragKey, targetKey, lowerHalf));
    if (allowed) {
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
    }
    handlers.onDragOver(targetKey, lowerHalf);
  };

  const handleDrop = (event: DomEvent) => {
    const draggedKey = event.dataTransfer?.getData(DRAG_MIME) || activeDragKey;
    if (!draggedKey) return;
    const rowEl = closestRow(event.target);
    if (!rowEl) return;
    const targetKey = rowEl.getAttribute(ROW_KEY_ATTR);
    if (!targetKey) return;
    const lowerHalf = isLowerHalf(rowEl, event.clientY);
    if (handlers.canDrop && !handlers.canDrop(draggedKey, targetKey, lowerHalf)) {
      return;
    }
    event.preventDefault();
    dropped = true;
    activeDragKey = null;
    swallowNextClick();
    handlers.onDrop(draggedKey, targetKey, lowerHalf);
  };

  const handleDragEnd = () => {
    if (activeDragKey === null) return;
    const wasDropped = dropped;
    activeDragKey = null;
    dropped = false;
    if (!wasDropped) {
      handlers.onDragCancel();
    }
  };

  const handlePointerCancelDrag = () => {
    if (activeDragKey === null) return;
    activeDragKey = null;
    dropped = false;
    handlers.onDragCancel();
  };

  const handleContextMenu = handlers.onContextMenu
    ? (event: DomEvent) => {
        const rowEl = closestRow(event.target);
        if (!rowEl) return;
        const key = rowEl.getAttribute(ROW_KEY_ATTR);
        if (!key) return;
        event.preventDefault();
        event.stopPropagation();
        handlers.onContextMenu!(key, event.clientX, event.clientY);
      }
    : null;

  container.addEventListener("dragstart", handleDragStart);
  container.addEventListener("dragover", handleDragOver);
  container.addEventListener("drop", handleDrop);
  container.addEventListener("dragend", handleDragEnd);
  if (handleContextMenu) {
    container.addEventListener("contextmenu", handleContextMenu);
  }
  win.addEventListener("dragend", handleDragEnd);
  win.addEventListener("pointermove", handlePointerCancelDrag);
  win.addEventListener("pointerdown", handlePointerCancelDrag);

  return () => {
    container.removeEventListener("dragstart", handleDragStart);
    container.removeEventListener("dragover", handleDragOver);
    container.removeEventListener("drop", handleDrop);
    container.removeEventListener("dragend", handleDragEnd);
    if (handleContextMenu) {
      container.removeEventListener("contextmenu", handleContextMenu);
    }
    win.removeEventListener("dragend", handleDragEnd);
    win.removeEventListener("pointermove", handlePointerCancelDrag);
    win.removeEventListener("pointerdown", handlePointerCancelDrag);
  };
}

export function attachPopoverLayer(node: unknown): () => void {
  if (!getWindow() || !node || typeof node !== "object") return () => {};
  const el = node as DomElement;
  if (typeof el.setAttribute === "function") {
    el.setAttribute("popover", "manual");
  }
  if (el.style) {
    el.style.border = "0";
    el.style.padding = "0";
    el.style.margin = "0";
    el.style.background = "transparent";
  }
  try {
    el.showPopover?.();
  } catch {
    // Engine without Popover API support, already open, or detached.
  }
  return () => {
    try {
      el.hidePopover?.();
    } catch {
      // Engine without Popover API support, already closed, or detached.
    }
  };
}

export function attachEscapeListener(onEscape: () => void): () => void {
  const win = getWindow();
  if (!win) return () => {};
  const handleKeyDown = (event: DomEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    }
  };
  win.addEventListener("keydown", handleKeyDown);
  return () => {
    win.removeEventListener("keydown", handleKeyDown);
  };
}

// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
export function swallowNextClick(): void {
  const win = getWindow();
  if (!win) return;
  const swallow = (event: DomEvent) => {
    event.stopPropagation();
    event.preventDefault();
    remove();
  };
  const remove = () => {
    win.removeEventListener("click", swallow, true);
    clearTimeout(timer);
  };
  win.addEventListener("click", swallow, true);
  // No click follows when the pointer is released outside the window.
  const timer = setTimeout(remove, 100);
}

/**
 * Tracks pointer hover on a row's outer DOM element with pointerenter/pointerleave so moving into
 * nested Pressable buttons (Archive, menu, +, Show, PR link) never un-hovers the row.
 */
export function attachRowHover(
  node: unknown,
  onHover: (hovered: boolean) => void,
): () => void {
  if (!getWindow() || !node || typeof node !== "object") return () => {};
  const el = node as DomElement;
  if (typeof el.addEventListener !== "function" || typeof el.removeEventListener !== "function") {
    return () => {};
  }
  const handleEnter = () => onHover(true);
  const handleLeave = () => onHover(false);
  el.addEventListener("pointerenter", handleEnter);
  el.addEventListener("pointerleave", handleLeave);
  return () => {
    el.removeEventListener("pointerenter", handleEnter);
    el.removeEventListener("pointerleave", handleLeave);
  };
}
