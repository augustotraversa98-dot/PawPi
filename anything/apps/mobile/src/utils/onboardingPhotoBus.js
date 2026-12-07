// Hands the onboarding photo from the photo screens back to the wizard (0177 order: name + kind of pet → photo → rest).
// The wizard stays mounted underneath the photo screens, so it cannot rely on a mount-time AsyncStorage read; the
// photo is still saved to AsyncStorage ("onboarding_pet_photo") for a restart.
const listeners = new Set();

/** Subscribe; returns the unsubscribe function. */
export function onOnboardingPhoto(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A photo uri, or null when the owner skipped the photo. */
export function emitOnboardingPhoto(photo) {
  for (const listener of [...listeners]) listener(photo);
}

/**
 * Leave the photo screens for the wizard waiting underneath (`depth` = photo screens to close: 1 from the photo
 * screen, 2 from the preview). With no wizard underneath (a restart, a deep link) open one at step 1, after the
 * name step that was already answered.
 */
export function backToWizard(router, depth) {
  if (router.canGoBack?.()) {
    if (depth > 1 && typeof router.dismiss === "function") {
      router.dismiss(depth);
    } else {
      for (let i = 0; i < depth; i += 1) router.back();
    }
    return;
  }
  router.replace({ pathname: "/onboarding", params: { step: "1" } });
}
