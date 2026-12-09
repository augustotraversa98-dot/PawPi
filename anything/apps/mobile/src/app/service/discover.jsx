import React from "react";
import { useLocalSearchParams } from "expo-router";
import ServicesDiscovery, { ALL_SEARCH_ALLOWED } from "@/components/Services/ServicesDiscovery";

// Pushed /service/discover screen: the unified Services discovery UX with a back arrow.
// The full body lives in ServicesDiscovery (shared with the Services TAB LANDING). A
// ?category=<key> deep link pre-applies a chip (aliases resolve legacy keys). ?q=<text> runs a typed or spoken
// search once ("walker free Monday 9am"); with ?all=1 every hub's categories are shown, so a walker asked for on
// Stores & Vets is answered here.
export default function DiscoverScreen() {
  const params = useLocalSearchParams();
  return (
    <ServicesDiscovery
      variant="screen"
      allowedCategories={params.all === "1" ? ALL_SEARCH_ALLOWED : undefined}
      initialQuery={typeof params.q === "string" ? params.q.slice(0, 200) : undefined}
      initialCategory={
        typeof params.category === "string" ? params.category : undefined
      }
    />
  );
}
