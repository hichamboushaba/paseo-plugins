import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, View } from "react-native";
import { clampSidebarWidth, SIDEBAR_KEY_FAST_STEP, SIDEBAR_KEY_STEP } from "./models/sidebar.js";
import { palette, type PluginTheme } from "./theme.js";
import {
  consumeKeyEvent,
  readKey,
  resizeHandleProps,
  resizeHandleStyle,
  setElementTitle,
  startHorizontalDrag,
} from "./web.js";

export function SidebarResizeHandle({
  width,
  min,
  max,
  theme,
  onPreview,
  onCommit,
  onCancel,
  onReset,
}: {
  width: number;
  min: number;
  max: number;
  theme: PluginTheme;
  onPreview(nextWidth: number): void;
  onCommit(nextWidth: number): void;
  onCancel(): void;
  onReset(): void;
}) {
  const p = palette(theme);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const stopDragRef = useRef<(() => void) | null>(null);
  const latestRef = useRef({ width, min, max, onPreview, onCommit, onCancel, onReset });
  latestRef.current = { width, min, max, onPreview, onCommit, onCancel, onReset };

  useEffect(() => () => stopDragRef.current?.(), []);
  useEffect(() => {
    if (max <= min) stopDragRef.current?.();
  }, [min, max]);

  const attachTitle = useCallback((node: View | null) => {
    setElementTitle(node, "Drag to resize · Double-click to reset");
  }, []);

  if (Platform.OS !== "web" || max <= min) return null;

  const handlePointerDown = (event: unknown) => {
    const startWidth = latestRef.current.width;
    let lastPreview = startWidth;
    const stop = startHorizontalDrag(event, {
      onMove(deltaX) {
        const { min: curMin, max: curMax, onPreview: preview } = latestRef.current;
        const next = clampSidebarWidth(startWidth + deltaX, { min: curMin, max: curMax });
        if (next === lastPreview) return;
        lastPreview = next;
        preview(next);
      },
      onEnd(deltaX, moved, cancelled) {
        stopDragRef.current = null;
        setDragging(false);
        const { min: curMin, max: curMax, onCommit: commit, onCancel: cancel } = latestRef.current;
        if (cancelled || !moved) {
          cancel();
          return;
        }
        commit(clampSidebarWidth(startWidth + deltaX, { min: curMin, max: curMax }));
      },
    });
    if (stop === null) return;
    stopDragRef.current = stop;
    setDragging(true);
  };

  const handleKeyDown = (event: unknown) => {
    const key = readKey(event);
    if (key === null || key.composing || key.alt || key.meta || key.ctrl) return;
    const { width: curWidth, min: curMin, max: curMax, onCommit: commit, onReset: reset } = latestRef.current;
    const step = key.shift ? SIDEBAR_KEY_FAST_STEP : SIDEBAR_KEY_STEP;
    if (key.key === "ArrowRight") {
      consumeKeyEvent(event);
      commit(clampSidebarWidth(curWidth + step, { min: curMin, max: curMax }));
    } else if (key.key === "ArrowLeft") {
      consumeKeyEvent(event);
      commit(clampSidebarWidth(curWidth - step, { min: curMin, max: curMax }));
    } else if (key.key === "Home") {
      consumeKeyEvent(event);
      commit(curMin);
    } else if (key.key === "End") {
      consumeKeyEvent(event);
      commit(curMax);
    } else if (key.key === "0" || key.key === "Enter") {
      consumeKeyEvent(event);
      reset();
    }
  };

  const indicatorColor = dragging || focused ? p.accent : hovered ? p.borderStrong : "transparent";

  return (
    <View
      ref={attachTitle}
      {...resizeHandleProps({
        width,
        min,
        max,
        onPointerDown: handlePointerDown,
        onDoubleClick: () => latestRef.current.onReset(),
        onKeyDown: handleKeyDown,
        onHoverChange: setHovered,
        onFocusChange: setFocused,
      })}
      style={{
        position: "absolute",
        top: 0,
        bottom: 0,
        right: -4,
        width: 8,
        zIndex: 20,
        alignItems: "center",
        ...resizeHandleStyle(),
      }}
    >
      <View
        pointerEvents="none"
        style={{
          width: dragging || focused || hovered ? 2 : 0,
          height: "100%",
          backgroundColor: indicatorColor,
        }}
      />
    </View>
  );
}
