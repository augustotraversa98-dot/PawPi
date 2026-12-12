// Text-to-speech: PawPi's spoken lines (the Voice tab's conversation, Quick add's follow-up questions, onboarding by
// voice), server side only.
//
//   SMART_ENTRY_TTS_PROVIDER = "assemblyai" | "elevenlabs" | "off"
//     unset: ON with AssemblyAI whenever AssemblyAI is already the speech-to-text provider (Tats, 2026-12-12: "no one's
//            talking back"; a conversation needs a voice). Otherwise off.
//     "off": text only, which costs nothing.
//   assemblyai: ASSEMBLYAI_API_KEY (the same key as speech-to-text) + ASSEMBLYAI_TTS_MODEL (default "assemblyai-tts-1-1"),
//               ASSEMBLYAI_TTS_VOICE (default "alloy" = the default voice of the request's language), ASSEMBLYAI_REGION
//   elevenlabs: ELEVENLABS_API_KEY + ELEVENLABS_VOICE_ID (required: no voice, no speech) + ELEVENLABS_TTS_MODEL
//               (default "eleven_flash_v2_5")
//
// Cost stays bounded by /speak's limits (per person per minute, day and month, the household allowance and a shared
// daily cap): a line is short (at most MAX_SPEAK_LENGTH characters) and AssemblyAI lists $15 per 1M characters.
//
// API references followed (read 2026-12-10):
//   AssemblyAI  https://assemblyai.com/docs/tts/openai-compatibility.md
//     POST https://tts.<eu|us>.assemblyai.com/v1/openai/audio/speech · Authorization: Bearer <key>
//     { model, input, voice, response_format: "mp3", language } → audio bytes. $15 per 1M input characters.
//   ElevenLabs  https://elevenlabs.io/docs/api-reference/text-to-speech/convert
//     POST https://api.elevenlabs.io/v1/text-to-speech/<voice_id>?output_format=mp3_44100_64 · xi-api-key
//     { text, model_id, language_code } → audio bytes. Flash $0.04 per 1K characters (https://elevenlabs.io/pricing/api).
//
// Only the question text goes out (written by PawPi, at most MAX_SPEAK_LENGTH characters). Nothing is stored or logged.

import { sttConfig } from "./stt";

export const TTS_PROVIDERS = Object.freeze(["assemblyai", "elevenlabs"]);
export const MAX_SPEAK_LENGTH = 240;
const TIMEOUT_MS = 20000;
const AAI_HOSTS = { eu: "https://tts.eu.assemblyai.com", us: "https://tts.us.assemblyai.com" };

function assemblyAiTts() {
  const apiKey = process.env.ASSEMBLYAI_API_KEY;
  if (!apiKey) return null;
  const wanted = String(process.env.ASSEMBLYAI_REGION || "").trim().toLowerCase();
  return {
    apiKey,
    host: AAI_HOSTS[wanted] || AAI_HOSTS.eu,
    model: process.env.ASSEMBLYAI_TTS_MODEL || "assemblyai-tts-1-1",
    voice: process.env.ASSEMBLYAI_TTS_VOICE || "alloy",
  };
}

function elevenLabsTts() {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  const voice = String(process.env.ELEVENLABS_VOICE_ID || "").trim();
  if (!apiKey || !/^[A-Za-z0-9]{8,64}$/.test(voice)) return null;
  return { apiKey, voice, model: process.env.ELEVENLABS_TTS_MODEL || "eleven_flash_v2_5" };
}

const CONFIGS = { assemblyai: assemblyAiTts, elevenlabs: elevenLabsTts };

/** { provider, ... } or null (off). Read on every call, so a redeploy decides. Keys are never logged. */
export function ttsConfig() {
  let wanted = String(process.env.SMART_ENTRY_TTS_PROVIDER || "").trim().toLowerCase();
  if (!wanted) wanted = sttConfig()?.provider === "assemblyai" ? "assemblyai" : "";
  if (!TTS_PROVIDERS.includes(wanted)) return null; // "off", or a typo: never a provider nobody chose
  const config = CONFIGS[wanted]();
  return config ? { provider: wanted, ...config } : null;
}

/** MP3 bytes (ArrayBuffer) for one short question. Throws on any HTTP, timeout or shape problem (status only). */
export async function synthesize(config, { text, language }) {
  let res;
  if (config.provider === "assemblyai") {
    res = await fetch(`${config.host}/v1/openai/audio/speech`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model: config.model, input: text, voice: config.voice, response_format: "mp3", language }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } else {
    res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${config.voice}?output_format=mp3_44100_64`, {
      method: "POST",
      headers: { "xi-api-key": config.apiKey, "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: config.model, language_code: language }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }
  if (!res?.ok) throw Object.assign(new Error("speech failed"), { status: res?.status });
  const audio = await res.arrayBuffer();
  if (!audio || audio.byteLength === 0) throw new Error("speech answer empty");
  return audio;
}
