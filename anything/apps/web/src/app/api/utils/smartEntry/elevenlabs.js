// ElevenLabs speech-to-text, server side only. DORMANT: used only by POST /api/smart-entry/transcribe, which needs
// SMART_ENTRY_ENABLED and ELEVENLABS_API_KEY, and no build of the app calls it yet.
//
// API reference followed: https://elevenlabs.io/docs/api-reference/speech-to-text/convert (read 2026-11-28):
//   POST https://api.elevenlabs.io/v1/speech-to-text · header xi-api-key · multipart/form-data
//   model_id (required) · file · language_code (optional) · tag_audio_events · diarize → { text, audio_duration_secs?, … }
// The zero-retention option (?enable_logging=false) is documented as enterprise-only and is NOT set here: what ElevenLabs
// keeps follows its own policy for the account.
//
// The audio is handed over from memory and never written to disk, stored or logged. Errors carry a status, never content.

const URL_STT = "https://api.elevenlabs.io/v1/speech-to-text";
const TIMEOUT_MS = 30000;

/** Null when ELEVENLABS_API_KEY is unset → the route answers 503. Never logged. */
export function elevenLabsConfig() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) return null;
  return { apiKey, model: process.env.ELEVENLABS_STT_MODEL || "scribe_v2" };
}

/** { text, seconds } — throws on any HTTP, timeout or shape problem. */
export async function transcribeWithElevenLabs({ apiKey, model, audio, mime, extension, language }) {
  const form = new FormData();
  form.append("model_id", model);
  form.append("file", new Blob([audio], { type: mime }), `audio.${extension}`);
  if (language) form.append("language_code", language);
  form.append("tag_audio_events", "false");
  form.append("diarize", "false");

  const res = await fetch(URL_STT, {
    method: "POST",
    headers: { "xi-api-key": apiKey },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res?.ok) throw Object.assign(new Error("transcription failed"), { status: res?.status });
  const data = await res.json();
  if (typeof data?.text !== "string") throw new Error("transcription answer unusable");
  const seconds = Number(data.audio_duration_secs);
  return { text: data.text.trim(), seconds: Number.isFinite(seconds) ? seconds : null };
}
