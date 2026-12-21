// Adapted from Sidebar+ (https://github.com/finly/paseo-sidebar-plus, MIT, Copyright (c) 2026 finly).
import { useSyncExternalStore } from "react";
import { MINUTE_MS } from "./model/time.js";

// One shared minute clock for every row, so relative times refresh without per-row timers.
let minuteNow = Date.now();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribeMinute(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    minuteNow = Date.now();
    timer = setInterval(() => {
      minuteNow = Date.now();
      for (const notify of listeners) notify();
    }, MINUTE_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function subscribeNone(): () => void {
  return () => {};
}

function getMinuteNow(): number {
  return minuteNow;
}

function getDisabledNow(): number {
  return 0;
}

/** Current time in ms, updated once a minute while enabled. */
export function useMinuteNow(enabled = true): number {
  return useSyncExternalStore(
    enabled ? subscribeMinute : subscribeNone,
    enabled ? getMinuteNow : getDisabledNow,
    enabled ? getMinuteNow : getDisabledNow,
  );
}
