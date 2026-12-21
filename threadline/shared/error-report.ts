import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const ERROR_MESSAGE_MAX = 2_000;
export const ERROR_STACK_MAX = 8_000;
export const ERROR_COMPONENT_STACK_MAX = 8_000;
export const ERROR_META_MAX = 64;

export const reportClientErrorInputSchema = z.object({
  surface: z.string().min(1).max(ERROR_META_MAX),
  name: z.string().max(ERROR_META_MAX),
  message: z.string().max(ERROR_MESSAGE_MAX),
  stack: z.string().max(ERROR_STACK_MAX).nullable(),
  componentStack: z.string().max(ERROR_COMPONENT_STACK_MAX).nullable(),
  platform: z.string().max(ERROR_META_MAX),
  osVersion: z.string().max(ERROR_META_MAX),
  compact: z.boolean(),
  timestamp: z.string().max(ERROR_META_MAX),
});

export type ReportClientErrorInput = z.infer<typeof reportClientErrorInputSchema>;

export const reportClientErrorRpc = defineRpc({
  name: "client.error.report",
  input: reportClientErrorInputSchema,
  output: z.object({
    logged: z.boolean(),
  }),
});
