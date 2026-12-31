import { Platform } from "react-native";

interface WebPointerEvent {
  buttons?: number;
  shiftKey?: boolean;
  nativeEvent?: { shiftKey?: boolean };
}

export function isShiftEvent(event: unknown): boolean {
  if (Platform.OS !== "web" || typeof event !== "object" || event === null) return false;
  const web = event as WebPointerEvent;
  return web.shiftKey === true || web.nativeEvent?.shiftKey === true;
}

export function webPointerProps(onStart: (event: unknown) => void, onEnter: () => void): Record<string, unknown> {
  if (Platform.OS !== "web") return {};
  return {
    onPointerDown(event: WebPointerEvent) {
      if (event.buttons === 1) onStart(event);
    },
    onPointerEnter(event: WebPointerEvent) {
      if (event.buttons === 1) onEnter();
    },
  };
}

export function webNoSelectStyle(): Record<string, unknown> {
  return Platform.OS === "web" ? { userSelect: "none" } : {};
}
