import type { PluginChatFooterItemProps } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { advanceSwitchNotice } from "./helpers.js";
import type { HostProps } from "./host.js";
import { useAccountProfilesState, useStateInvalidationSubscription } from "./state.js";

/**
 * Toasts once when this chat's queued switch lands or fails, then renders nothing. Mounted as a chat footer
 * item so the notice arrives even when the composer pill is hidden for the default profile. Notices carry a
 * server sequence number: one that is already there when the state first loads is the baseline and never replays.
 */
export function SwitchNotice(props: PluginChatFooterItemProps & HostProps) {
  const state = useAccountProfilesState();
  const toast = useToast();
  useStateInvalidationSubscription(props.pluginHost);

  const loaded = state.data !== undefined;
  const notice = state.data?.switchNotices[props.agentId] ?? null;
  const seenSeq = useRef<number | null>(null);

  useEffect(() => {
    if (!loaded) return;
    const { seen, isNew } = advanceSwitchNotice(seenSeq.current, notice?.seq ?? null);
    seenSeq.current = seen;
    if (notice === null || !isNew) return;
    if (notice.status === "failed") {
      toast.error(notice.message ?? "Could not switch this chat.");
    } else {
      toast.show(notice.message ?? "Switched to the new profile.");
    }
  }, [loaded, notice, toast]);

  return null;
}
