// Deepgram speech-to-text (Nova-3), server side only. DORMANT: used only by POST /api/smart-entry/transcribe, which needs
// SMART_ENTRY_ENABLED and DEEPGRAM_API_KEY (see stt.js for how the provider is chosen).
//
// API reference followed: https://developers.deepgram.com/reference/speech-to-text/listen-pre-recorded (read 2026-12-09):
//   POST https://api.deepgram.com/v1/listen?model=nova-3&language=…&smart_format=true[&keyterm=…]
//   header Authorization: Token <key> · body: the raw audio bytes with its Content-Type
//   → results.channels[0].alternatives[0].transcript, metadata.duration (seconds)
// keyterm (Nova-3 only) nudges the model towards words it would otherwise miss: here the pets' names.
//
// The audio is handed over from memory and never written to disk, stored or logged. Errors carry a status, never content.

const URL_LISTEN = "https://api.deepgram.com/v1/listen";
const TIMEOUT_MS = 30000;
const MAX_KEYTERMS = 10;

/** { text, seconds } — throws on any HTTP, timeout or shape problem. */
export async function transcribeWithDeepgram({ apiKey, model, audio, mime, language, keyterms = [] }) {
  const params = new URLSearchParams({ model, smart_format: "true" });
  if (language) {
    params.set("language", language);
  } else {
    // Not told: let Nova-3 detect, between the two languages the app speaks.
    params.set("language", "multi");
    params.append("language_hint", "es");
    params.append("language_hint", "en");
  }
  for (const term of keyterms.slice(0, MAX_KEYTERMS)) params.append("keyterm", term);

  const res = await fetch(`${URL_LISTEN}?${params}`, {
    method: "POST",
    headers: { Authorization: `Token ${apiKey}`, "Content-Type": mime },
    body: audio,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res?.ok) throw Object.assign(new Error("transcription failed"), { status: res?.status });
  const data = await res.json();
  const text = data?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  if (typeof text !== "string") throw new Error("transcription answer unusable");
  const seconds = Number(data?.metadata?.duration);
  return { text: text.trim(), seconds: Number.isFinite(seconds) ? seconds : null };
}
