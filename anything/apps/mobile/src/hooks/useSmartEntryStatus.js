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

// voiceAllowed: false after the owner turned anonymous insights sharing off (server decides; true when an older server omits it).
const UNKNOWN = { enabled: false, voice: false, voiceProvider: null, maxSeconds: DEFAULT_MAX_SECONDS, voiceAllowed: true };

/** Everything the status says: { enabled, voice, voiceProvider, maxSeconds, voiceAllowed }. All off while unknown. */
export function useSmartEntryInfo({ enabled = true } = {}) {
  const userId = useAuthStore((s) => s.auth?.user?.id);
  const { data } = useQuery({
    queryKey: ["smart-entry-status", userId],
    queryFn: fetchSmartEntryStatus,
    enabled: enabled && userId !== undefined && userId !== null,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  return data?.enabled === true ? { ...UNKNOWN, ...data } : UNKNOWN;
}
