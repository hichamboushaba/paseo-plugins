import type { PluginChatFooterItemProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import type { HostProps } from "./host.js";
import { useAccountProfilesState, useStateInvalidationSubscription } from "./state.js";

/**
 * Toasts once when this chat's queued switch lands or fails, then renders nothing. Mounted as a chat footer
 * item so the notice arrives even when the composer pill is hidden for the default profile. Notices carry a
 * server sequence number: the first one seen on mount is the baseline and never replays.
 */
export function SwitchNotice(props: PluginChatFooterItemProps & HostProps) {
  const state = useAccountProfilesState();
  const toast = useToast();
  useStateInvalidationSubscription(props.pluginHost);

  const notice = state.data?.switchNotices[props.agentId] ?? null;
  const seenSeq = useRef<number | null>(null);

  useEffect(() => {
    if (notice === null) return;
    if (seenSeq.current === null) {
      seenSeq.current = notice.seq;
      return;
    }
    if (notice.seq === seenSeq.current) return;
    seenSeq.current = notice.seq;
    if (notice.status === "failed") {
      toast.error(notice.message ?? "Could not switch this chat.");
    } else {
      toast.show(notice.message ?? "Switched to the new profile.");
    }
  }, [notice, toast]);

  return null;
}
