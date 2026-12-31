import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

/** The repositories of this host's Paseo projects, normalized, sorted, and without duplicates. */
export const listReposRpc = defineRpc({
  name: "repos.list",
  input: z.object({}),
  output: z.object({ repos: z.array(z.string()) }),
});
