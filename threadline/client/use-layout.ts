import { settingsRpc } from "@getpaseo/plugin";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_LAYOUT, layoutSettings, type Layout } from "../shared/layout.js";
import {
  createLayoutSaver,
  type LayoutEdit,
  type LayoutReadResult,
  type LayoutSaver,
  type LayoutWriteResult,
} from "./model/layout.js";

const layoutIo = settingsRpc(layoutSettings.id);

function parseLayout(values: unknown): Layout | null {
  const parsed = layoutSettings.schema.safeParse(values);
  return parsed.success ? parsed.data : null;
}

export interface UseLayoutResult {
  layout: Layout;
  loading: boolean;
  error: string | null;
  edit(edit: LayoutEdit): void;
  reload(): Promise<void>;
}

export function useLayout(): UseLayoutResult {
  const settings = useSettings(layoutSettings);
  const readRpc = useRpc(layoutIo.read);
  const writeRpc = useRpc(layoutIo.write);
  const toast = useToast();

  const [layout, setLayout] = useState<Layout>(() =>
    settings.status === "ready" ? settings.values : DEFAULT_LAYOUT,
  );

  const readRef = useRef(readRpc);
  const writeRef = useRef(writeRpc);
  const toastRef = useRef(toast);
  const mountedRef = useRef(true);
  readRef.current = readRpc;
  writeRef.current = writeRpc;
  toastRef.current = toast;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const readLayout = useCallback(async (): Promise<LayoutReadResult> => {
    const result = await readRef.current({});
    if (result.status !== "ready") {
      return { status: "invalid", revision: result.revision, error: result.error };
    }
    const parsed = parseLayout(result.values);
    if (!parsed) {
      return { status: "invalid", revision: result.revision, error: "Saved layout is invalid" };
    }
    return { status: "ready", values: parsed, revision: result.revision };
  }, []);

  const writeLayout = useCallback(
    async (revision: string, values: Layout): Promise<LayoutWriteResult> => {
      const result = await writeRef.current({ revision, values });
      if (result.status === "saved") {
        const parsed = parseLayout(result.values);
        return {
          status: "saved",
          values: parsed ?? values,
          revision: result.revision,
        };
      }
      if (result.status === "conflict") {
        return { status: "conflict", error: result.error };
      }
      return { status: "invalid", error: result.error };
    },
    [],
  );

  const saverRef = useRef<LayoutSaver | null>(null);
  if (!saverRef.current) {
    saverRef.current = createLayoutSaver({
      initial:
        settings.status === "ready"
          ? { values: settings.values, revision: settings.revision }
          : { values: DEFAULT_LAYOUT, revision: null },
      read: readLayout,
      write: writeLayout,
      onUpdate: ({ values }) => {
        if (mountedRef.current) {
          setLayout(values);
        }
      },
      onError: (message) => {
        if (mountedRef.current) {
          toastRef.current.error(message);
        }
      },
    });
  }

  const readyValues = settings.status === "ready" ? settings.values : null;
  const readyRevision = settings.status === "ready" ? settings.revision : null;

  useEffect(() => {
    if (readyValues !== null && readyRevision !== null) {
      saverRef.current?.setSaved(readyValues, readyRevision);
    }
  }, [readyValues, readyRevision]);

  const edit = useCallback((fn: LayoutEdit) => {
    void saverRef.current?.edit(fn);
  }, []);

  const loading = settings.status === "loading";
  const error =
    settings.status === "error" || settings.status === "invalid" ? settings.error : null;

  return { layout, loading, error, edit, reload: settings.reload };
}
