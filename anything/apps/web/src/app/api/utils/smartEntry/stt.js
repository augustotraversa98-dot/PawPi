// Which speech-to-text provider the transcription proxy uses. ONE place decides, so switching provider is a setting, not
// a code change:
//
//   SMART_ENTRY_STT_PROVIDER = "assemblyai" | "deepgram" | "elevenlabs"
//                              (optional: unset = the first one whose key is set, in that order)
//   ASSEMBLYAI_API_KEY (+ ASSEMBLYAI_STT_MODEL, default "universal-3-6-pro"; ASSEMBLYAI_REGION, default "eu")
//   DEEPGRAM_API_KEY  (+ DEEPGRAM_STT_MODEL, default "nova-3")
//   ELEVENLABS_API_KEY (+ ELEVENLABS_STT_MODEL, default "scribe_v2")
//
// No usable provider → null → the route answers 503 and the app keeps using the phone's own dictation. Keys are never logged.

import { assemblyAiConfig, transcribeWithAssemblyAi } from "./assemblyai";
import { transcribeWithDeepgram } from "./deepgram";
import { elevenLabsConfig, transcribeWithElevenLabs } from "./elevenlabs";

export const STT_PROVIDERS = Object.freeze(["assemblyai", "deepgram", "elevenlabs"]);

function deepgramConfig() {
  const apiKey = process.env.DEEPGRAM_API_KEY;
  if (!apiKey) return null;
  return { apiKey, model: process.env.DEEPGRAM_STT_MODEL || "nova-3" };
}

const CONFIGS = { assemblyai: assemblyAiConfig, deepgram: deepgramConfig, elevenlabs: elevenLabsConfig };

/** { provider, apiKey, model } or null. Read on every call, so a redeploy decides. */
export function sttConfig() {
  const wanted = String(process.env.SMART_ENTRY_STT_PROVIDER || "").trim().toLowerCase();
  if (wanted) {
    if (!STT_PROVIDERS.includes(wanted)) return null; // a typo never falls through to a provider nobody chose
    const config = CONFIGS[wanted]();
    return config ? { provider: wanted, ...config } : null;
  }
  for (const provider of STT_PROVIDERS) {
    const config = CONFIGS[provider]();
    if (config) return { provider, ...config };
  }
  return null;
}

/** { text, seconds } from the configured provider; throws like the provider does. */
export function transcribe(config, { audio, mime, extension, language, keyterms = [] }) {
  if (config.provider === "assemblyai") {
    return transcribeWithAssemblyAi({ apiKey: config.apiKey, model: config.model, region: config.region, audio, mime, extension, language, keyterms });
  }
  if (config.provider === "deepgram") {
    return transcribeWithDeepgram({ apiKey: config.apiKey, model: config.model, audio, mime, language, keyterms });
  }
  return transcribeWithElevenLabs({ apiKey: config.apiKey, model: config.model, audio, mime, extension, language });
}
