import { alertError } from "./appAlert";

// Wrap an async press handler (photo picker, camera, document picker, permission request, upload) so a
// thrown or rejected error shows the friendly, localized "Something went wrong. Please try again."
// instead of silently doing nothing (an unhandled rejection in a press handler is swallowed in release
// builds). The native error text is never shown: it is English and technical. Night run 2026-12-02.
export function withFriendlyError(handler, fallbackKey = "common.somethingWrong") {
  return async (...args) => {
    try {
      return await handler(...args);
    } catch (error) {
      console.warn("[withFriendlyError]", error?.message);
      alertError(null, fallbackKey);
      return undefined;
    }
  };
}

export default withFriendlyError;
