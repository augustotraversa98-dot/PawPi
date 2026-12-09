// useVetContact — tapping the vet's name on a treatment they sent (Health > Today) or on the routine it became
// (Reminders) offers "Chat" (the business conversation, with a first line already written in the app's language) and
// "View profile" (the business's public page, when it has one).
//
// A routine only stores the treatment's id (medication_details.carePlanId), so the business is looked up from the
// pet's treatments the first time; a treatment from Health > Today already carries it.

import { useCallback, useRef } from "react";
import { Alert } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { useStartThread } from "@/hooks/useProviders";
import { friendlyErrorMessage } from "@/utils/appAlert";

/** The treatment `carePlanId` of `petId`, as GET /api/care-plans?petId= sends it, or null. */
async function findPlan(petId, carePlanId) {
  if (petId == null || carePlanId == null) return null;
  try {
    const res = await fetch(`/api/care-plans?petId=${encodeURIComponent(String(petId))}`);
    if (!res.ok) return null;
    const data = await res.json();
    return (data?.plans ?? []).find((p) => String(p.id) === String(carePlanId)) ?? null;
  } catch {
    return null;
  }
}

export function useVetContact() {
  const { t } = useTranslation();
  const router = useRouter();
  const { mutateAsync: startThread } = useStartThread();
  const busy = useRef(false);

  const openChat = useCallback(
    async (vet) => {
      if (busy.current) return;
      busy.current = true;
      try {
        const res = await startThread({ providerId: vet.providerId });
        const thread = res?.thread;
        if (!thread?.id) throw new Error("no thread");
        router.push({
          pathname: "/provider-chat",
          params: {
            threadId: String(thread.id),
            providerName: vet.providerName || t("carePlans.yourVet"),
            providerSlug: vet.providerSlug || "",
            ownerUserId: String(thread.owner_user_id),
            draft: t("carePlans.chatDraft", {
              medicine: vet.medicine || t("carePlans.theTreatment"),
              name: vet.petName || t("carePlans.yourDog"),
            }),
          },
        });
      } catch (e) {
        Alert.alert(t("adoption.listing.chatErrorTitle"), friendlyErrorMessage(e));
      } finally {
        busy.current = false;
      }
    },
    [router, startThread, t],
  );

  /**
   * `vet`: { providerId?, providerSlug?, providerName, medicine?, petName?, petId?, carePlanId? }. Missing business
   * details are looked up from the pet's treatments (a routine knows only its carePlanId).
   */
  const contactVet = useCallback(
    async (vet) => {
      let full = vet;
      if (vet.providerId == null || !vet.providerSlug) {
        const plan = await findPlan(vet.petId, vet.carePlanId);
        if (plan) {
          full = {
            ...vet,
            providerId: vet.providerId ?? plan.providerId,
            providerSlug: vet.providerSlug || plan.providerSlug,
            providerName: vet.providerName || plan.providerName,
          };
        }
      }
      const buttons = [];
      if (full.providerId != null) buttons.push({ text: t("carePlans.chat"), onPress: () => openChat(full) });
      if (full.providerSlug) {
        buttons.push({
          text: t("carePlans.viewProfile"),
          onPress: () => router.push({ pathname: "/service/provider", params: { slug: full.providerSlug } }),
        });
      }
      if (buttons.length === 0) {
        Alert.alert(full.providerName || t("carePlans.yourVet"), t("carePlans.vetUnavailable"));
        return;
      }
      buttons.push({ text: t("common.cancel", "Cancel"), style: "cancel" });
      Alert.alert(full.providerName || t("carePlans.yourVet"), t("carePlans.contactVetBody"), buttons);
    },
    [openChat, router, t],
  );

  return contactVet;
}

export default useVetContact;
