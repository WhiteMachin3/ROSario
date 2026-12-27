import { useQuery, useQueryClient } from "@tanstack/react-query";
import { campaignsApi } from "../api/campaigns";
import type { Campaign } from "../api/types";
import { useStore } from "../store";

const EMPTY: Campaign[] = [];

/** A single list for the session picker, launcher and management page. */
export function useCampaigns(enabled = true) {
  const client = useQueryClient();
  const revision = useStore((s) => s.resetKey);
  const queryKey = ["campaigns", revision] as const;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => campaignsApi.list(signal),
    enabled,
    retry: false,
    gcTime: 30_000,
  });

  async function updateCampaigns(update: (current: Campaign[]) => Campaign[]) {
    await client.cancelQueries({ queryKey });
    client.setQueryData<Campaign[]>(queryKey, (current) => current && update(current));
  }

  return {
    campaigns: query.data ?? EMPTY,
    loading: query.isLoading,
    failed: query.isError,
    refresh: query.refetch,
    updateCampaigns,
  };
}
