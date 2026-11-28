// The phone's speech recognizer (the expo-speech-recognition native module), or null.
//
// Installed builds do NOT contain it (package.json → expo.autolinking.exclude, #253), so it is looked up lazily and
// optionally: `requireOptionalNativeModule` answers null for a missing module, and nothing here imports the package's
// JavaScript. (A lazy require of a module that throws while loading is reported as a fatal error by Metro even inside
// try/catch, which is why presence is asked this way.) The try/catch and the availability check cover everything else.

export function loadSpeechModule() {
  try {
    const { requireOptionalNativeModule } = require("expo");
    const speech = requireOptionalNativeModule("ExpoSpeechRecognition");
    if (!speech || typeof speech.start !== "function") return null;
    if (typeof speech.isRecognitionAvailable === "function" && !speech.isRecognitionAvailable()) return null;
    return speech;
  } catch {
    return null;
  }
}
