import { defineSubscription, type SubscriptionEvent } from "@getpaseo/plugin";
import { z } from "zod";

export const statusSubscription = defineSubscription({
  name: "keep-awake.status",
  input: z.object({}),
  event: z.object({
    platform: z.string(),
    supported: z.boolean(),
    holding: z.boolean(),
    heldBy: z.array(z.string()),
    holdReason: z.string().nullable(),
    command: z.string().nullable(),
    commandError: z.string().nullable(),
  }),
});

export type KeepAwakeStatus = SubscriptionEvent<typeof statusSubscription>;

// Lightweight placement feed for the client contribution: it pushes only when a placement
// flag changes, so the client can register/unregister placements without holding the status
// subscription (and its 1s release-countdown timer) open when no UI needs live status.
export const placementSubscription = defineSubscription({
  name: "keep-awake.placement",
  input: z.object({}),
  event: z.object({
    showAboveComposer: z.boolean(),
    showInSidebarFooter: z.boolean(),
    showInSidebarHeader: z.boolean(),
    showInWorkspaceHeader: z.boolean(),
  }),
});

export type KeepAwakePlacement = SubscriptionEvent<typeof placementSubscription>;
