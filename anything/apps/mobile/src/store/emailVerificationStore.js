import { create } from "zustand";

// In-memory only: whether the "Confirm your email" sheet should be showing. The fetch wrapper (src/__create/fetch.ts) opens
// it when a paid route (Quick add voice, AI document reading) answers 403 with X-PawPi-Required: email-verification;
// EmailVerificationSheet (mounted once in the root layout) closes it.
const useEmailVerificationStore = create((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

export default useEmailVerificationStore;
