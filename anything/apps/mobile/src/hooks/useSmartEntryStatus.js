import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/utils/auth/store";
import { fetchSmartEntryStatus } from "@/utils/smartEntry/api";

/**
 * Whether Quick add is switched on for the signed-in person. False while unknown, signed out, switched off on the server
 * (404) or unreachable: the entry points then do not exist, and nothing else changes.
 */
export function useSmartEntryStatus({ enabled = true } = {}) {
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const { data } = useQuery({
    queryKey: ["smart-entry-status", userId],
    queryFn: fetchSmartEntryStatus,
    enabled: enabled && userId !== undefined && userId !== null,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  return data?.enabled === true;
}
