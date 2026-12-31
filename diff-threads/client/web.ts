import { type RefObject, useEffect, useRef } from "react";
import { Platform } from "react-native";
import type { LineSide } from "../shared/contracts.js";

interface WebEventLike {
  key?: string;
  button?: number;
  buttons?: number;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  nativeEvent?: {
    key?: string;
    shiftKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
  };
  preventDefault?(): void;
}

interface WebEventTarget {
  addEventListener(type: string, listener: (event: WebEventLike) => void): void;
  removeEventListener(type: string, listener: (event: WebEventLike) => void): void;
}

let listenersAttached = false;
let shiftHeld = false;
let draggingPath: string | null = null;
let draggingSide: LineSide | null = null;
let activeDragEnd: (() => void) | null = null;

function webWindow(): WebEventTarget | null {
  if (Platform.OS !== "web") return null;
  const candidate = (globalThis as { window?: unknown }).window;
  if (typeof candidate !== "object" || candidate === null) return null;
  const target = candidate as Partial<WebEventTarget>;
  if (typeof target.addEventListener !== "function" || typeof target.removeEventListener !== "function") {
    return null;
  }
  return target as WebEventTarget;
}

function clearDrag(): void {
  draggingPath = null;
  draggingSide = null;
  const cb = activeDragEnd;
  activeDragEnd = null;
  cb?.();
}

function ensureGlobalListeners(): void {
  if (listenersAttached) return;
  const win = webWindow();
  if (win === null) return;
  listenersAttached = true;

  win.addEventListener("keydown", (event) => {
    if (event.key === "Shift" || event.shiftKey === true) shiftHeld = true;
  });
  win.addEventListener("keyup", (event) => {
    if (event.key === "Shift") shiftHeld = false;
    else if (typeof event.shiftKey === "boolean") shiftHeld = event.shiftKey;
  });
  win.addEventListener("mouseup", () => {
    clearDrag();
  });
  win.addEventListener("pointerup", () => {
    clearDrag();
  });
  win.addEventListener("blur", () => {
    shiftHeld = false;
    clearDrag();
  });
}

function asEventTarget(node: unknown): WebEventTarget | null {
  if (typeof node !== "object" || node === null) return null;
  const target = node as Partial<WebEventTarget>;
  if (typeof target.addEventListener === "function" && typeof target.removeEventListener === "function") {
    return target as WebEventTarget;
  }
  return null;
}

export function isShiftEvent(event: unknown): boolean {
  if (Platform.OS !== "web") return false;
  ensureGlobalListeners();
  if (shiftHeld) return true;
  if (typeof event !== "object" || event === null) return false;
  const web = event as WebEventLike;
  return web.shiftKey === true || web.nativeEvent?.shiftKey === true;
}

export function isSubmitKey(event: unknown): boolean {
  if (Platform.OS !== "web") return false;
  if (typeof event !== "object" || event === null) return false;
  const web = event as WebEventLike;
  const key = web.key ?? web.nativeEvent?.key;
  if (key !== "Enter") return false;
  return (
    web.metaKey === true ||
    web.ctrlKey === true ||
    web.nativeEvent?.metaKey === true ||
    web.nativeEvent?.ctrlKey === true
  );
}

export interface WebGutterDragOptions {
  path: string;
  side: LineSide;
  altSide?: LineSide;
  rowRef?: RefObject<unknown>;
  onDragStart(event: unknown): void;
  onDragMove(dragSide: LineSide): void;
  onDragEnd?: () => void;
}

export function useWebGutterDrag(ref: RefObject<unknown>, options: WebGutterDragOptions): void {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const rowRef = options.rowRef;

  useEffect(() => {
    if (Platform.OS !== "web") return;
    ensureGlobalListeners();
    const gutterNode = asEventTarget(ref.current);
    if (gutterNode === null) return;
    const moveNode = asEventTarget(rowRef?.current) ?? gutterNode;

    const handleMouseDown = (event: WebEventLike) => {
      ensureGlobalListeners();
      if (typeof event.button === "number" && event.button !== 0) return;
      event.preventDefault?.();
      if (event.shiftKey === true) shiftHeld = true;
      const current = optionsRef.current;
      draggingPath = current.path;
      draggingSide = current.side;
      activeDragEnd = current.onDragEnd ?? null;
      current.onDragStart(event);
    };

    const handleMouseEnter = (event: WebEventLike) => {
      if (draggingPath === null || draggingSide === null) return;
      if (typeof event.buttons === "number" && event.buttons !== 1) {
        clearDrag();
        return;
      }
      const current = optionsRef.current;
      if (draggingPath !== current.path) return;
      if (draggingSide === current.side || draggingSide === current.altSide) {
        current.onDragMove(draggingSide);
      }
    };

    gutterNode.addEventListener("mousedown", handleMouseDown);
    moveNode.addEventListener("mouseenter", handleMouseEnter);
    return () => {
      gutterNode.removeEventListener("mousedown", handleMouseDown);
      moveNode.removeEventListener("mouseenter", handleMouseEnter);
    };
  }, [ref, rowRef]);
}

export function webNoSelectStyle(): Record<string, unknown> {
  return Platform.OS === "web" ? { userSelect: "none", cursor: "pointer" } : {};
}
