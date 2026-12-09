import { useEffect } from "react";
import { AppState } from "react-native";
import { runNudgeCleanup } from "@/utils/nudgeCleanup";

// Keeps the daily "come back" nudge single. Runs when the app starts and every time it comes back to the front,
// whichever screen is showing and whoever is (or is not) signed in. It used to happen only from the Getting started
// card on the owner Feed, so a phone that never reached that card kept its duplicates for good. Mounted once, in the
// root layout. Never throws.
export function useNudgeCleanup() {
  useEffect(() => {
    const run = () => {
      try {
        Promise.resolve(runNudgeCleanup()).catch(() => {});
      } catch {
        // never breaks the app
      }
    };
    run();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") run();
    });
    return () => {
      try {
        subscription?.remove?.();
      } catch {
        // ignore
      }
    };
  }, []);
}
