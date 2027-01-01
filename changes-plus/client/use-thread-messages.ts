import type { AgentPermissionRequest } from "@getpaseo/plugin";
import { usePaseo } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ChatMessage, toMessages } from "./models/chat.js";

const THROTTLE_MS = 500;

export interface ThreadMessagesState {
  messages: ChatMessage[];
  pendingPermissions: AgentPermissionRequest[];
  loading: boolean;
  error: string | null;
  isRunning: boolean;
  agentModel: string | null;
  agentThinking: string | null;
  refetch(): Promise<void>;
}

const EMPTY_MESSAGES: ChatMessage[] = [];
const EMPTY_PERMISSIONS: AgentPermissionRequest[] = [];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useThreadMessages(agentId: string, enabled: boolean): ThreadMessagesState {
  const paseo = usePaseo();
  const [messages, setMessages] = useState<ChatMessage[]>(EMPTY_MESSAGES);
  const [pendingPermissions, setPendingPermissions] = useState<AgentPermissionRequest[]>(EMPTY_PERMISSIONS);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [agentModel, setAgentModel] = useState<string | null>(null);
  const [agentThinking, setAgentThinking] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const agentIdRef = useRef(agentId);
  agentIdRef.current = agentId;
  const loadedForRef = useRef<string | null>(null);
  const seqRef = useRef(0);

  const doFetch = useCallback(
    async (targetAgentId: string) => {
      const requestSeq = ++seqRef.current;
      try {
        const page = await paseo.agents.ref(targetAgentId).timeline.refetch({
          direction: "tail",
          limit: 60,
          wholeTurns: true,
        });
        if (!mountedRef.current || agentIdRef.current !== targetAgentId || requestSeq !== seqRef.current) {
          return;
        }
        loadedForRef.current = targetAgentId;
        setMessages(toMessages(page.entries));
        setPendingPermissions(page.agent?.pendingPermissions ?? EMPTY_PERMISSIONS);
        const status = page.agent?.status;
        setIsRunning(status === "running" || status === "initializing");
        setAgentModel(page.agent?.model ?? null);
        setAgentThinking(page.agent?.thinkingOptionId ?? null);
        setError(null);
        setLoading(false);
      } catch (err) {
        if (!mountedRef.current || agentIdRef.current !== targetAgentId || requestSeq !== seqRef.current) {
          return;
        }
        setError(errorMessage(err));
        setLoading(false);
      }
    },
    [paseo],
  );

  const refetch = useCallback(() => doFetch(agentIdRef.current), [doFetch]);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      return () => {
        mountedRef.current = false;
      };
    }

    if (loadedForRef.current !== agentId) {
      setMessages(EMPTY_MESSAGES);
      setPendingPermissions(EMPTY_PERMISSIONS);
      setIsRunning(false);
      setAgentModel(null);
      setAgentThinking(null);
      setError(null);
      setLoading(true);
    }

    let active = true;
    let lastFetchAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;

    void doFetch(agentId);

    const scheduleRefetch = () => {
      if (!active || timer !== null) return;
      const wait = THROTTLE_MS - (Date.now() - lastFetchAt);
      if (wait <= 0) {
        lastFetchAt = Date.now();
        void doFetch(agentId);
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        if (!active) return;
        lastFetchAt = Date.now();
        void doFetch(agentId);
      }, wait);
    };

    const unsubscribe = paseo.agents.ref(agentId).timeline.subscribe(scheduleRefetch);

    return () => {
      active = false;
      mountedRef.current = false;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      unsubscribe();
    };
  }, [agentId, enabled, doFetch, paseo]);

  return { messages, pendingPermissions, loading, error, isRunning, agentModel, agentThinking, refetch };
}
