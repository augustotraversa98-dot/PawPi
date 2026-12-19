// Estrus/heat-cycle tracking: fetch + log, mirroring useHealthTracking's useLogFood shape.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useCurrentPet } from "./usePetProfile";
import { isCycleEligible } from "@/utils/reproductiveCycle";

export function useMedicalProfile(petId) {
  return useQuery({
    queryKey: ["pet-medical-profile", petId],
    queryFn: async () => {
      const response = await fetch(`/api/pet-medical-profiles?petId=${petId}`);
      if (!response.ok) throw new Error("Failed to fetch medical profile");
      return response.json();
    },
    enabled: !!petId,
  });
}

/** Is cycle tracking shown for the CURRENT pet right now? */
export function useCycleEligibility() {
  const { data: currentPet } = useCurrentPet();
  return useCycleEligibilityFor(currentPet);
}

// pet-profile can show ANY of the owner's pets, not just the globally "current" one — take the
// pet explicitly rather than assuming useCurrentPet() matches the screen being viewed.
export function useCycleEligibilityFor(pet) {
  const { data: medicalProfileData } = useMedicalProfile(pet?.id);
  return isCycleEligible(pet, medicalProfileData?.medicalProfile);
}

export function useReproductiveCycles(petId) {
  return useQuery({
    queryKey: ["reproductive-cycles", petId],
    queryFn: async () => {
      const response = await fetch(`/api/health/reproductive-cycles?petId=${petId}`);
      if (!response.ok) throw new Error("Failed to fetch cycles");
      const { cycles } = await response.json();
      return cycles;
    },
    enabled: !!petId,
  });
}

// Historia clínica → "Editar": a single, quick manual correction (start date, one phase date, or
// mark the cycle ended) — never reachable through Voz (Tats: history edits stay manual-only).
export function useUpdateCycle() {
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async ({ cycleId, ...patch }) => {
      const response = await fetch(`/api/health/reproductive-cycles/${cycleId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to update cycle");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reproductive-cycles", currentPet?.id] });
    },
    onError: () => {
      Alert.alert(t("common.error"), t("common.couldNotSave"));
    },
  });
}

export function useDeleteCycle() {
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async (cycleId) => {
      const response = await fetch(`/api/health/reproductive-cycles/${cycleId}`, { method: "DELETE" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete cycle");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reproductive-cycles", currentPet?.id] });
    },
    onError: () => {
      Alert.alert(t("common.error"), t("common.couldNotSave"));
    },
  });
}

export function useAddCycleNote() {
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async ({ cycleId, body }) => {
      const response = await fetch(`/api/health/reproductive-cycles/${cycleId}/notes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to add note");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reproductive-cycles", currentPet?.id] });
    },
    onError: () => {
      Alert.alert(t("common.error"), t("common.couldNotSave"));
    },
  });
}

export function useLogCycleStart() {
  const queryClient = useQueryClient();
  const { data: currentPet } = useCurrentPet();
  const { t } = useTranslation();

  return useMutation({
    mutationFn: async ({ startDate, signs, note }) => {
      if (!currentPet?.id) throw new Error("No current pet selected");
      const response = await fetch("/api/health/reproductive-cycles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ petId: currentPet.id, startDate, signs, note }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to log cycle");
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["reproductive-cycles", currentPet?.id] });
    },
    onError: () => {
      Alert.alert(t("common.error"), t("common.couldNotSave"));
    },
  });
}
