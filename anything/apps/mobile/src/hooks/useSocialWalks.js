import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { alertError, alertText } from "@/utils/appAlert";
import { isValidCoord } from "@/utils/walkBuddies";
import { coarseLocation } from "@/utils/coarseLocation";

// Create a social walk
export function useCreateSocialWalk() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (socialWalkData) => {
      const response = await fetch("/api/social-walks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(socialWalkData),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to create social walk");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["social-walks"] });
      console.log("[useSocialWalks] Social walk created successfully");
    },
    onError: (error) => {
      console.error("[useSocialWalks] Error creating social walk:", error);
      alertText("common.error", "appAlerts.walkCreateFailed");
    },
  });
}

// Get social walks (discoverable or owned).
// options: { location: { lat, lng }, radiusKm, invited } — for ticket 2.43 map discovery.
export function useSocialWalks(visibility = null, myWalks = false, options = {}) {
  const { radiusKm = 25, invited = false } = options;
  // Discovery only needs the area: never send the exact GPS fix (R6-1-05).
  const location = coarseLocation(options.location);
  const hasLocation = !!location && isValidCoord(location.lat, location.lng);

  return useQuery({
    queryKey: [
      "social-walks",
      visibility,
      myWalks,
      invited,
      hasLocation ? `${location.lat},${location.lng}` : null,
      hasLocation ? radiusKm : null,
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (visibility) params.append("visibility", visibility);
      if (myWalks) params.append("myWalks", "true");
      if (invited) params.append("invited", "true");
      if (hasLocation) {
        params.append("lat", String(location.lat));
        params.append("lng", String(location.lng));
        params.append("radiusKm", String(radiusKm));
      }

      const response = await fetch(`/api/social-walks?${params}`);

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to fetch social walks");
      }

      const data = await response.json();
      return data.walks || [];
    },
  });
}

// Request to join a social walk
export function useJoinSocialWalk() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ socialWalkId, petId, message }) => {
      const response = await fetch(
        `/api/social-walks/${socialWalkId}/join-request`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ petId, message }),
        },
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to request join");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["social-walks"] });
      alertText("appAlerts.walkRequestSentTitle", "appAlerts.walkRequestSentBody");
    },
    onError: (error) => {
      console.error("[useSocialWalks] Error requesting to join:", error);
      alertError(error, "appAlerts.couldNotSendRequest");
    },
  });
}

// Get join requests for a social walk (owner only)
export function useJoinRequests(socialWalkId) {
  return useQuery({
    queryKey: ["social-walk-join-requests", socialWalkId],
    queryFn: async () => {
      if (!socialWalkId) return [];

      const response = await fetch(
        `/api/social-walks/${socialWalkId}/join-request`,
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to fetch join requests");
      }

      const data = await response.json();
      return data.joinRequests || [];
    },
    enabled: !!socialWalkId,
  });
}

// Approve a join request
export function useApproveJoinRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ socialWalkId, requestId }) => {
      const response = await fetch(
        `/api/social-walks/${socialWalkId}/join-request/${requestId}/approve`,
        {
          method: "POST",
        },
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to approve request");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["social-walk-join-requests"],
      });
      queryClient.invalidateQueries({ queryKey: ["social-walks"] });
      alertText("appAlerts.walkApprovedTitle", "appAlerts.walkApprovedBody");
    },
    onError: (error) => {
      console.error("[useSocialWalks] Error approving request:", error);
      alertError(error, "appAlerts.couldNotApprove");
    },
  });
}

// Decline a join request
export function useDeclineJoinRequest() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ socialWalkId, requestId }) => {
      const response = await fetch(
        `/api/social-walks/${socialWalkId}/join-request/${requestId}/decline`,
        {
          method: "POST",
        },
      );

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to decline request");
      }

      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["social-walk-join-requests"],
      });
      alertText("appAlerts.walkDeclinedTitle", "appAlerts.walkDeclinedBody");
    },
    onError: (error) => {
      console.error("[useSocialWalks] Error declining request:", error);
      alertError(error, "appAlerts.couldNotDecline");
    },
  });
}
