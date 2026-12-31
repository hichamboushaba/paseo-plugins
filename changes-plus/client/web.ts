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

interface WebBoxLike {
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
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

export interface KeyInfo {
  key: string;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  ctrl: boolean;
  composing: boolean;
}

export function readKey(event: unknown): KeyInfo | null {
  if (!IS_WEB) return null;
  const web = event as WebEventLike;
  const native = web.nativeEvent ?? web;
  return {
    key: native.key ?? "",
    shift: web.shiftKey === true || native.shiftKey === true,
    alt: web.altKey === true || native.altKey === true,
    meta: web.metaKey === true || native.metaKey === true,
    ctrl: web.ctrlKey === true || native.ctrlKey === true,
    composing: web.isComposing === true || native.isComposing === true || native.keyCode === 229,
  };
}

export function consumeKeyEvent(event: unknown): void {
  const web = event as WebEventLike;
  web.preventDefault?.();
  web.stopPropagation?.();
}

export function isFindKey(event: unknown): boolean {
  const k = readKey(event);
  if (!k || k.composing || k.key.toLowerCase() !== "f" || k.shift || k.alt) return false;
  return isMacPlatform() ? k.meta && !k.ctrl : k.ctrl && !k.meta;
}

export function isFindNextKey(event: unknown): "next" | "prev" | null {
  const k = readKey(event);
  if (!k || k.composing || k.alt) return null;
  if (k.key === "F3" && !k.meta && !k.ctrl) return k.shift ? "prev" : "next";
  if (k.key.toLowerCase() === "g" && (isMacPlatform() ? k.meta && !k.ctrl : k.ctrl && !k.meta)) {
    return k.shift ? "prev" : "next";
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
    if (event.defaultPrevented === true) return;
    if (isFindKey(event)) {
      if (!options.shouldHandle()) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      options.onFind();
      return;
    }
    if (options.isOpen()) {
      const nav = isFindNextKey(event);
      if (nav !== null && options.shouldHandle()) {
        event.preventDefault?.();
        event.stopPropagation?.();
        options.onStep(nav);
      }
    }
  };
  const onBubble = (event: WebEventLike) => {
    if (event.defaultPrevented === true || event.key !== "Escape") return;
    if (!options.isOpen() || !options.shouldHandle()) return;
    event.preventDefault?.();
    options.onClose();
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
  const k = readKey(event);
  if (!k || k.key !== "Enter" || k.composing || k.shift || k.alt) return false;
  const mod = k.meta || k.ctrl;
  if (!mod && webWindow()?.matchMedia?.("(pointer: coarse)")?.matches === true) return false;
  return true;
}

export function isEscapeKey(event: unknown): boolean {
  return readKey(event)?.key === "Escape";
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

/** Whether a text with `numberOfLines` is cut off. Native cannot measure this, so it assumes yes. */
export function isTruncated(node: unknown): boolean {
  if (!IS_WEB) return true;
  if (node === null) return false;
  const box = node as WebBoxLike;
  return box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1;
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
