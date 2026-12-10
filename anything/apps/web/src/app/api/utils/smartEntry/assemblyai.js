// AssemblyAI speech-to-text through its Sync API (one request in, transcript out), server side only. Used only by
// POST /api/smart-entry/transcribe, which needs SMART_ENTRY_ENABLED and ASSEMBLYAI_API_KEY (see stt.js).
//
// API reference followed: https://www.assemblyai.com/docs/api-reference/sync-api/transcribe (read 2026-12-10):
//   POST https://sync.<region>.assemblyai.com/v1/transcribe · header Authorization: <key> · header X-AAI-Model
//   multipart/form-data: audio (with its Content-Type, audio/mp4 = M4A, audio/wav) + config (JSON, optional):
//   { language_codes: ["es"], keyterms_prompt: ["Mango"] } → { text, audio_duration_ms, … }
// Price (https://www.assemblyai.com/pricing, read 2026-12-10): Sync API $0.30 / hour, raw transcript only. This is NOT the
// Dictation API (it adds an LLM rewrite) and NOT the LLM Gateway, which the PawPi credits do not cover.
//
// Region: EU by default (ASSEMBLYAI_REGION = "eu" | "us" | "global"). AssemblyAI documents that files sent to its
// European servers are not used for model training, and the audio and transcript stay in the region called.
//
// The audio is handed over from memory and never written to disk, stored or logged. Errors carry a status, never content.

const HOSTS = {
  eu: "https://sync.eu.assemblyai.com",
  us: "https://sync.us.assemblyai.com",
  global: "https://sync.assemblyai.com",
};
const TIMEOUT_MS = 30000;
const MAX_KEYTERMS = 10;

/** Null when ASSEMBLYAI_API_KEY is unset → the route answers 503. Never logged. */
export function assemblyAiConfig() {
  const apiKey = process.env.ASSEMBLYAI_API_KEY;
  if (!apiKey) return null;
  const wanted = String(process.env.ASSEMBLYAI_REGION || "").trim().toLowerCase();
  const region = HOSTS[wanted] ? wanted : "eu";
  return { apiKey, model: process.env.ASSEMBLYAI_STT_MODEL || "universal-3-6-pro", region };
}

/** { text, seconds } — throws on any HTTP, timeout or shape problem. */
export async function transcribeWithAssemblyAi({ apiKey, model, region = "eu", audio, mime, extension, language, keyterms = [] }) {
  const config = {};
  // Not told: steer between the two languages the app speaks.
  config.language_codes = language ? [language] : ["es", "en"];
  const terms = keyterms.slice(0, MAX_KEYTERMS);
  if (terms.length) config.keyterms_prompt = terms;

  const form = new FormData();
  form.append("audio", new Blob([audio], { type: mime }), `audio.${extension}`);
  form.append("config", new Blob([JSON.stringify(config)], { type: "application/json" }));

  const res = await fetch(`${HOSTS[region] || HOSTS.eu}/v1/transcribe`, {
    method: "POST",
    headers: { Authorization: apiKey, "X-AAI-Model": model },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res?.ok) throw Object.assign(new Error("transcription failed"), { status: res?.status });
  const data = await res.json();
  if (typeof data?.text !== "string") throw new Error("transcription answer unusable");
  const ms = Number(data?.audio_duration_ms);
  return { text: data.text.trim(), seconds: Number.isFinite(ms) ? ms / 1000 : null };
}
