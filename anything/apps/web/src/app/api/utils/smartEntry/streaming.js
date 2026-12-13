// Live voice (AssemblyAI Realtime speech-to-text): the phone streams what the person says straight to AssemblyAI and the
// words come back while they talk, with Veterinary Mode on. PawPi's server never sees the audio here: it only mints a
// short-lived token (so the AssemblyAI key never leaves the server) and builds the WebSocket address with every setting
// decided server side. The app falls back to the recorded take (/transcribe) whenever live does not start.
//
//   SMART_ENTRY_STREAMING = "off" turns live voice off (default: on whenever AssemblyAI is the speech-to-text provider)
//   ASSEMBLYAI_STREAMING_MODEL  (default "assemblyai-stt-3-7-realtime", $0.30 / hour list)
//   ASSEMBLYAI_STREAMING_DOMAIN (default "veterinary-v1" = Veterinary Mode, +$0.15 / hour list; "off" = none)
//   ASSEMBLYAI_REGION           (shared with the recorded take: "eu" default, "us", "global")
//
// API references followed (read 2026-12-11):
//   token   https://www.assemblyai.com/docs/streaming/api-spec/generate-streaming-token.md
//           POST https://token.<eu|us>.assemblyai.com/v1/token · authorization: <key>
//           { product: "streaming", expires_in_seconds: 1–600, max_session_duration_seconds: 60–10800 } → { token }
//           The token is NOT single-use until it expires, so it lives only a few seconds.
//   socket  https://www.assemblyai.com/docs/streaming/api-spec/streaming-websocket.md and .../endpoints-and-data-zones.md
//           wss://streaming.<eu|us>.assemblyai.com/v3/ws?token=…&sample_rate=16000&encoding=pcm_s16le&speech_model=…
//           &language_codes=["es"]&keyterms_prompt=[…]&domain=veterinary-v1
//   vet     https://www.assemblyai.com/docs/streaming/veterinary-mode.md (domain "veterinary-v1", beta)
//
// Billing is for the time the session is open, so the token caps a session (max_session_duration_seconds) and the app
// closes the socket as soon as the person stops. Nothing here is logged except the outcome.

import { sttConfig } from "./stt";

const TOKEN_HOSTS = {
  eu: "https://token.eu.assemblyai.com",
  us: "https://token.us.assemblyai.com",
  global: "https://token.assemblyai.com",
};
const SOCKET_HOSTS = {
  eu: "wss://streaming.eu.assemblyai.com/v3/ws",
  us: "wss://streaming.us.assemblyai.com/v3/ws",
  global: "wss://streaming.assemblyai.com/v3/ws",
};

export const STREAM_SAMPLE_RATE = 16000;
// Long enough to open the socket, short enough that a leaked token is useless.
export const TOKEN_TTL_SECONDS = 30;
// The API's floor for a session cap is 60 s; a take is at most 60 s (SMART_ENTRY_MAX_AUDIO_SECONDS) plus closing slack.
export const MAX_SESSION_SECONDS = 90;
const TIMEOUT_MS = 10000;

/** { apiKey, region, model, domain } or null (off, or AssemblyAI is not the speech-to-text provider). Never logged. */
export function streamingConfig() {
  if (String(process.env.SMART_ENTRY_STREAMING || "").trim().toLowerCase() === "off") return null;
  const stt = sttConfig();
  if (!stt || stt.provider !== "assemblyai") return null;
  const wantedDomain = String(process.env.ASSEMBLYAI_STREAMING_DOMAIN ?? "").trim();
  const domain = wantedDomain === "" ? "veterinary-v1" : ["off", "none"].includes(wantedDomain.toLowerCase()) ? null : wantedDomain;
  return {
    apiKey: stt.apiKey,
    region: SOCKET_HOSTS[stt.region] ? stt.region : "eu",
    model: String(process.env.ASSEMBLYAI_STREAMING_MODEL || "").trim() || "assemblyai-stt-3-7-realtime",
    domain,
  };
}

// A spoken conversation (Voz tab) keeps ONE line open for all its turns instead of a new one per answer (~2 s saved per
// turn on build 49). The app closes it when the conversation ends or pauses; this caps a forgotten one.
export const CONVERSATION_MAX_SESSION_SECONDS = 600;
// In a conversation AssemblyAI says when a turn ended: after at most this much silence, so a thinking pause of a second or
// so does not hand half a thought to PawPi (the app waits a short grace on top before answering).
export const CONVERSATION_MAX_TURN_SILENCE_MS = 1500;

// A recorded vet visit (utils/visitSummaries.js) is one long session: up to an hour, the API allows 3 hours.
export const VISIT_MAX_SESSION_SECONDS = 3600;

/**
 * A short-lived streaming token. Throws on any HTTP, timeout or shape problem (status only, never the key).
 * `maxSessionSeconds` caps the session (default MAX_SESSION_SECONDS, one Quick add take; 60–10800 per the API).
 */
export async function mintStreamingToken(config, { maxSessionSeconds = MAX_SESSION_SECONDS } = {}) {
  const cap = Math.min(10800, Math.max(60, Math.round(Number(maxSessionSeconds) || MAX_SESSION_SECONDS)));
  const res = await fetch(`${TOKEN_HOSTS[config.region] || TOKEN_HOSTS.eu}/v1/token`, {
    method: "POST",
    headers: { authorization: config.apiKey, "content-type": "application/json" },
    body: JSON.stringify({
      product: "streaming",
      expires_in_seconds: TOKEN_TTL_SECONDS,
      max_session_duration_seconds: cap,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res?.ok) throw Object.assign(new Error("token failed"), { status: res?.status });
  const data = await res.json();
  if (typeof data?.token !== "string" || !data.token) throw new Error("token answer unusable");
  return data.token;
}

/** The WebSocket address the app opens: every setting chosen here, so the app cannot pick a pricier model. */
export function streamingUrl(config, { token, language, keyterms = [], conversation = false }) {
  const params = new URLSearchParams();
  params.set("token", token);
  params.set("sample_rate", String(STREAM_SAMPLE_RATE));
  params.set("encoding", "pcm_s16le");
  params.set("speech_model", config.model);
  // Not told: steer between the two languages the app speaks.
  params.set("language_codes", JSON.stringify(language ? [language] : ["es", "en"]));
  // Already checked by readKeyterms (the pets' names, at most 10).
  const terms = Array.isArray(keyterms) ? keyterms : [];
  if (terms.length) params.set("keyterms_prompt", JSON.stringify(terms));
  if (config.domain) params.set("domain", config.domain);
  if (conversation) params.set("max_turn_silence", String(CONVERSATION_MAX_TURN_SILENCE_MS));
  return `${SOCKET_HOSTS[config.region] || SOCKET_HOSTS.eu}?${params.toString()}`;
}
