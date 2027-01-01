import { usePaseo } from "@getpaseo/plugin/client";
import { useQuery } from "@tanstack/react-query";
import type { ProviderEntryLike } from "./models/model-label.js";

const EMPTY_PROVIDERS: readonly ProviderEntryLike[] = [];

export function useProviders(): readonly ProviderEntryLike[] {
  const paseo = usePaseo();
  const query = useQuery({
    queryKey: ["providers"],
    queryFn: async () => (await paseo.providers.snapshot()).entries,
    staleTime: 60_000,
  });
  return query.data ?? EMPTY_PROVIDERS;
}
