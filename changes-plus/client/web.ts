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
  pointerType?: string;
  nativeEvent?: WebEventLike;
  preventDefault?(): void;
  stopPropagation?(): void;
}

interface WebEventTarget {
  addEventListener(type: string, listener: (event: WebEventLike) => void): void;
  removeEventListener(type: string, listener: (event: WebEventLike) => void): void;
  matchMedia?(query: string): { matches: boolean };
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
