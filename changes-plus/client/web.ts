import { Platform } from "react-native";

interface WebEventLike {
  key?: string;
  keyCode?: number;
  button?: number;
  buttons?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  pointerType?: string;
  nativeEvent?: WebEventLike;
  preventDefault?(): void;
  stopPropagation?(): void;
}

interface WebEventTarget {
  addEventListener(type: string, listener: (event: WebEventLike) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: WebEventLike) => void, capture?: boolean): void;
  matchMedia?(query: string): { matches: boolean };
}

interface WebElementLike {
  contains?(node: unknown): boolean;
  closest?(selector: string): unknown;
  getClientRects?(): { length: number };
  focus?(): void;
  select?(): void;
}

interface WebDocumentLike extends WebEventTarget {
  activeElement?: WebElementLike | null;
}

interface WebNavigatorLike {
  platform?: string;
  userAgent?: string;
  userAgentData?: { platform?: string };
}

interface PopoverElement {
  setAttribute(name: string, value: string): void;
  showPopover?(): void;
  hidePopover?(): void;
}

const IS_WEB = Platform.OS === "web";

function webWindow(): WebEventTarget | null {
  if (!IS_WEB) return null;
  return (globalThis as { window?: WebEventTarget }).window ?? null;
}

function webDocument(): WebDocumentLike | null {
  if (!IS_WEB) return null;
  return (globalThis as { document?: WebDocumentLike }).document ?? null;
}

function isMacPlatform(): boolean {
  const nav = (globalThis as { navigator?: WebNavigatorLike }).navigator;
  const platform = nav?.userAgentData?.platform ?? nav?.platform ?? nav?.userAgent ?? "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function isFindKey(event: unknown): boolean {
  if (!IS_WEB) return false;
  const web = event as WebEventLike;
  const native = web.nativeEvent ?? web;
  if (web.isComposing === true || native.isComposing === true || native.keyCode === 229) return false;
  const key = (native.key ?? "").toLowerCase();
  if (key !== "f") return false;
  if (web.shiftKey === true || native.shiftKey === true || web.altKey === true || native.altKey === true) return false;
  const meta = web.metaKey === true || native.metaKey === true;
  const ctrl = web.ctrlKey === true || native.ctrlKey === true;
  return isMacPlatform() ? meta && !ctrl : ctrl && !meta;
}

export function isFindNextKey(event: unknown): "next" | "prev" | null {
  if (!IS_WEB) return null;
  const web = event as WebEventLike;
  const native = web.nativeEvent ?? web;
  if (web.isComposing === true || native.isComposing === true || native.keyCode === 229) return null;
  const key = native.key ?? "";
  const shift = web.shiftKey === true || native.shiftKey === true;
  const alt = web.altKey === true || native.altKey === true;
  const meta = web.metaKey === true || native.metaKey === true;
  const ctrl = web.ctrlKey === true || native.ctrlKey === true;
  if (key === "F3" && !meta && !ctrl && !alt) return shift ? "prev" : "next";
  if (key.toLowerCase() === "g" && !alt && (isMacPlatform() ? meta && !ctrl : ctrl && !meta)) {
    return shift ? "prev" : "next";
  }
  return null;
}

export function isPanelActiveForFind(rootNode: unknown, isFocusedTab: boolean): boolean {
  const doc = webDocument();
  if (doc === null || rootNode === null || rootNode === undefined) return false;
  const root = rootNode as WebElementLike;
  if ((root.getClientRects?.().length ?? 0) === 0) return false;
  const active = doc.activeElement ?? null;
  if (active !== null) {
    const dialog = active.closest?.('[role="dialog"], [aria-modal="true"]');
    if (dialog != null && root.contains?.(dialog) !== true) return false;
    if (root.contains?.(active) === true) return true;
  }
  return isFocusedTab;
}

export function attachFindListener(options: {
  shouldHandle(): boolean;
  isOpen(): boolean;
  onFind(): void;
  onStep(direction: "next" | "prev"): void;
  onClose(): void;
}): () => void {
  const doc = webDocument();
  if (doc === null) return () => {};
  const onCapture = (event: WebEventLike) => {
    if (event.defaultPrevented === true || !options.shouldHandle()) return;
    if (isFindKey(event)) {
      event.preventDefault?.();
      event.stopPropagation?.();
      options.onFind();
      return;
    }
    if (options.isOpen()) {
      const nav = isFindNextKey(event);
      if (nav !== null) {
        event.preventDefault?.();
        event.stopPropagation?.();
        options.onStep(nav);
      }
    }
  };
  const onBubble = (event: WebEventLike) => {
    if (event.defaultPrevented === true || !options.isOpen() || !options.shouldHandle()) return;
    if (event.key === "Escape") {
      event.preventDefault?.();
      options.onClose();
    }
  };
  doc.addEventListener("keydown", onCapture, true);
  doc.addEventListener("keydown", onBubble, false);
  return () => {
    doc.removeEventListener("keydown", onCapture, true);
    doc.removeEventListener("keydown", onBubble, false);
  };
}

export function focusAndSelect(inputNode: unknown): void {
  if (inputNode === null || inputNode === undefined) return;
  const input = inputNode as WebElementLike;
  input.focus?.();
  if (IS_WEB) input.select?.();
}

export function isSubmitKey(event: unknown): boolean {
  if (!IS_WEB) return false;
  const web = event as WebEventLike;
  const native = web.nativeEvent ?? web;
  if (native.key !== "Enter") return false;
  if (web.isComposing === true || native.isComposing === true || native.keyCode === 229) return false;
  if (web.shiftKey === true || native.shiftKey === true) return false;
  if (web.altKey === true || native.altKey === true) return false;
  const mod = web.metaKey === true || native.metaKey === true || web.ctrlKey === true || native.ctrlKey === true;
  if (!mod && webWindow()?.matchMedia?.("(pointer: coarse)")?.matches === true) return false;
  return true;
}

export function isEscapeKey(event: unknown): boolean {
  if (!IS_WEB) return false;
  const web = event as WebEventLike;
  return (web.nativeEvent ?? web).key === "Escape";
}

export function attachEscapeListener(onEscape: () => void): () => void {
  const win = webWindow();
  if (win === null) return () => {};
  const onKeyDown = (event: WebEventLike) => {
    if (event.key !== "Escape") return;
    event.preventDefault?.();
    event.stopPropagation?.();
    onEscape();
  };
  win.addEventListener("keydown", onKeyDown);
  return () => win.removeEventListener("keydown", onKeyDown);
}

/** Puts a popover card in the browser's top layer, above app chrome that already lives there. */
export function attachPopoverLayer(node: unknown): () => void {
  if (!IS_WEB || node === null) return () => {};
  const element = node as PopoverElement;
  element.setAttribute("popover", "manual");
  element.showPopover?.();
  return () => {
    try {
      element.hidePopover?.();
    } catch {
      // The element is already detached.
    }
  };
}

let endActiveDrag: (() => void) | null = null;

/** Calls `onEnd` once, when the mouse button that started a line drag is released anywhere. */
export function trackDragEnd(onEnd: () => void): void {
  const win = webWindow();
  if (win === null) return;
  endActiveDrag?.();
  const finish = () => {
    if (endActiveDrag !== finish) return;
    endActiveDrag = null;
    win.removeEventListener("mouseup", finish);
    win.removeEventListener("blur", finish);
    onEnd();
  };
  endActiveDrag = finish;
  win.addEventListener("mouseup", finish);
  win.addEventListener("blur", finish);
}

/** Mouse press starts a selection; a touch waits for the click so scrolling never selects lines. */
export function gutterProps(onMouse: (shift: boolean) => void, onTap: () => void): Record<string, unknown> {
  let touch = false;
  return {
    onPointerDown: (event: WebEventLike) => {
      touch = (event.nativeEvent ?? event).pointerType === "touch";
    },
    onMouseDown: (event: WebEventLike) => {
      if (touch || event.button !== 0) return;
      event.preventDefault?.();
      onMouse(event.shiftKey === true);
    },
    onClick: () => {
      if (touch) onTap();
    },
  };
}

export function hoverProps(onEnter: () => void, onLeave: () => void): Record<string, unknown> {
  if (!IS_WEB) return {};
  return {
    onPointerEnter: (event: WebEventLike) => {
      const native = event.nativeEvent ?? event;
      if (native.pointerType !== "mouse") return;
      if (native.buttons === 0) endActiveDrag?.();
      onEnter();
    },
    onPointerLeave: onLeave,
  };
}

export function noSelectStyle(): Record<string, unknown> {
  return IS_WEB ? { userSelect: "none", cursor: "pointer" } : {};
}

export function codeTextStyle(): Record<string, unknown> {
  return IS_WEB ? { userSelect: "text", cursor: "text", overflowWrap: "anywhere" } : {};
}

/** Keeps the wheel inside a scroll area that sits in the diff list. */
export function containScrollStyle(): Record<string, unknown> {
  return IS_WEB ? { overscrollBehavior: "contain" } : {};
}

/** A browser text area is two rows tall and never grows by itself, unlike the native input. */
export function growingInputProps(): Record<string, unknown> {
  return IS_WEB ? { rows: 1 } : {};
}
export function growingInputStyle(): Record<string, unknown> {
  return IS_WEB ? { fieldSizing: "content" } : {};
}
