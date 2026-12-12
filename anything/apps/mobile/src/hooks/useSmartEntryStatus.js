import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/utils/auth/store";
import { DEFAULT_MAX_SECONDS, fetchSmartEntryStatus } from "@/utils/smartEntry/api";

/**
 * Whether Quick add is switched on for the signed-in person. False while unknown, signed out, switched off on the server
 * (404) or unreachable: the entry points then do not exist, and nothing else changes.
 */
export function useSmartEntryStatus({ enabled = true } = {}) {
  return useSmartEntryInfo({ enabled }).enabled;
}

// voiceAllowed: kept for older servers only. Since 2026-12-10 voice is for everyone and the app no longer reads it.
const UNKNOWN = { enabled: false, voice: false, voiceProvider: null, maxSeconds: DEFAULT_MAX_SECONDS, voiceAllowed: true, dailyTakes: null, speak: false, live: false };

/**
 * Everything the status says: { enabled, voice, voiceProvider, maxSeconds, voiceAllowed, dailyTakes }. All off while unknown.
 * known: the server has answered (or failed) — false only while the first answer is on its way.
 */
export function useSmartEntryInfo({ enabled = true } = {}) {
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const { data, isPending, fetchStatus } = useQuery({
    queryKey: ["smart-entry-status", userId],
    queryFn: fetchSmartEntryStatus,
    enabled: enabled && userId !== undefined && userId !== null,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const known = !(isPending && fetchStatus === "fetching");
  return data?.enabled === true ? { ...UNKNOWN, ...data, known: true } : { ...UNKNOWN, known };
}
