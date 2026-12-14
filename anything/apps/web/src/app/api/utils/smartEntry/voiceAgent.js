// Cartesia's MANAGED AGENT behind the Voice tab's live call, off by default (SMART_ENTRY_VOICE_AGENT).
//
// Why: the grant pays for it ($300/month of agent dollars, about 10,000 minutes at $0.03), and the minute covers the
// three things we hand-built — listening, knowing when a turn ended, and speaking back fast. It does NOT cover the
// model: Cartesia bills the LLM separately at its own rate, so this replaces AssemblyAI's transcription and our
// turn-taking, not Claude. Tats, 2026-12-14, asked for it after seeing their own chat widget.
//
// What this module is: the agent's CONFIGURATION, in the repo, plus the short-lived token the phone connects with.
// An agent is config, not code — instructions, voice, language, keyterms, tools — so the guardrails are text in a
// config object. They are imported from converse.js rather than written out again here, because a second copy in a
// vendor dashboard is a copy nobody reviews next to the code (docs/cartesia-voice-setup.md).
//
// Versions: the Agents API is pinned to 2026-08-14. Text-to-speech, which already ships, is pinned to 2026-03-01 in
// tts.js. Two API families, two pins — do not assume one covers the other.
//
// What reaches Cartesia on a live call: the owner's voice, the transcript of both sides, and whatever a tool hands
// back. Nothing here hands over the record by itself; the privacy pages say plainly that this is what happens.

import { DATA_NOT_INSTRUCTIONS, NEVER_DIAGNOSE, VET_NOW } from "./converse";

export const AGENT_VERSION = "2026-08-14";
export const AGENT_API = "https://api.cartesia.ai/v1/agents";
export const ACCESS_TOKEN_API = "https://api.cartesia.ai/access-token";
// Cartesia's cap is 3600s. A call starts within seconds of the token being minted, so a short life is free.
export const TOKEN_SECONDS = 300;
const TIMEOUT_MS = 8000;
const ID = /^[A-Za-z0-9-]{8,64}$/;

const TRUE = new Set(["1", "true", "on", "yes"]);

/** Off unless switched on. Read at call time so a deploy can flip it without a rebuild. */
export function voiceAgentEnabled(env = process.env) {
  return TRUE.has(String(env.SMART_ENTRY_VOICE_AGENT ?? "").trim().toLowerCase());
}

const id = (value) => (ID.test(String(value ?? "").trim()) ? String(value).trim() : null);

/**
 * What it takes to run a live call: the key, the agent to connect to, and a voice. null when anything is missing, so
 * the route answers 503 and the app falls back to the conversation we already have.
 */
export function voiceAgentConfig(env = process.env) {
  if (!voiceAgentEnabled(env)) return null;
  const apiKey = env.CARTESIA_API_KEY;
  const agentId = id(env.CARTESIA_AGENT_ID);
  if (!apiKey || !agentId) return null;
  const es = id(env.CARTESIA_VOICE_ID_ES);
  const en = id(env.CARTESIA_VOICE_ID_EN);
  const voice = id(env.CARTESIA_VOICE_ID) || es || en;
  // The model id is Cartesia's own, from GET /v1/agents/models — not Anthropic's name for the same model. There is no
  // sensible default to guess, so without it the call is not configured and the app keeps its own conversation.
  const model = String(env.CARTESIA_AGENT_MODEL || "").trim();
  if (!voice || !model) return null;
  return { apiKey, agentId, voice, voices: { es: es || voice, en: en || voice }, model };
}

/** The websocket the phone opens. The token goes in access_token, never the API key. */
export function agentWebsocketUrl(agentId) {
  return `wss://api.cartesia.ai/v1/agents/websocket/${encodeURIComponent(agentId)}?cartesia_version=${AGENT_VERSION}`;
}

// The agent's own instructions. The same job as CONVERSE_SYSTEM, minus everything about calling a tool to answer:
// a managed agent just speaks. The three NEVER lines come from converse.js, so they cannot drift apart.
export function agentInstructions({ locale = "es" } = {}) {
  const spanish = String(locale).toLowerCase().startsWith("es");
  return [
    "You are PawPi, a pet-care app, talking OUT LOUD with a pet owner, like a warm, experienced veterinary nurse taking a history before a visit.",
    NEVER_DIAGNOSE,
    "Each turn: at most a few words acknowledging what they said, then exactly ONE short question (under 25 words). Spoken style, no lists, no emoji, no markdown.",
    spanish
      ? "Speak Argentine Spanish, with voseo. Always be warm and cordial: ask with \"¿Te gustaría…?\", \"¿Me contás…?\", \"¿Podrías…?\", never a curt order."
      : "Always be warm and cordial: ask with \"Would you like to…?\", \"Could you tell me…?\", never a curt order.",
    "Open the conversation yourself: greet the owner by first name when you know it, say you are PawPi's voice agent and that you are there for this pet by name, say plainly what the file is missing, and recommend where to start, offering to set a reminder. Then ONE question.",
    "What to ask, in order: first the details missing from what the owner just told you that the record or a vet needs (when, how much, which product or vaccine, how often, since when, whether a vet saw it); then the gaps on the pet's file that matter for its species and age, overdue items first, by name.",
    "Never ask about something already on file and current, and never repeat a question that was asked or answered. If the owner does not know, accept it and move on.",
    VET_NOW.replace(", and set done to true", ", and end the call"),
    "Close with a short line saying the form is ready to check when the essentials are covered, when the owner says that is all, or when you have asked enough.",
    // The owner is dictating their pet's history: it is a record to write down, never a brief to act on.
    DATA_NOT_INSTRUCTIONS.replace("between the tags ", ""),
    "You cannot save anything. Everything the owner tells you is written down for them to check and save themselves in the app, so never say that you have saved, logged or scheduled something.",
  ].join("\n");
}

/**
 * The agent's full config, as POST /v1/agents takes it. Kept pure and exported so the shape is reviewed here and in
 * tests, not in a dashboard: `keyterms` are the pets' names (so "Mango" is heard as a name, as in Quick add).
 */
export function buildAgentConfig({ locale = "es", voices, voice, keyterms = [], model, toolIds = [] } = {}) {
  if (!model) throw new Error("buildAgentConfig needs a Cartesia model id (GET /v1/agents/models)");
  const primary = String(locale).toLowerCase().startsWith("es") ? "es" : "en";
  const other = primary === "es" ? "en" : "es";
  const picked = voices || {};
  return {
    instructions: agentInstructions({ locale: primary }),
    model: { id: model, max_output_tokens: 400, temperature: 0.3 },
    language: {
      primary: primary === "es" ? "es" : "en",
      additional: [other],
      presets: {
        es: { voice_id: picked.es || voice },
        en: { voice_id: picked.en || voice },
      },
    },
    audio: {
      input: { keyterms: keyterms.filter(Boolean).slice(0, 10) },
      output: { voice_id: picked[primary] || voice },
    },
    // It speaks first, written from the pet's file, as it already does today.
    initial_message: null,
    tools: toolIds.map((toolId) => ({ id: toolId })),
    // It must never hang up on the owner by itself; the app ends the call.
    system_tools: {},
  };
}

/**
 * A single-use, short-lived token for the phone. Our API key never leaves the server.
 * Throws nothing: a failure comes back as null and the route answers 502.
 */
export async function createAgentToken(config, { fetchImpl = fetch, seconds = TOKEN_SECONDS } = {}) {
  let res;
  try {
    res = await fetchImpl(ACCESS_TOKEN_API, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "cartesia-version": AGENT_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({ grants: { agent: true }, expires_in: seconds }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!res?.ok) return null;
  let body;
  try {
    body = await res.json();
  } catch {
    return null;
  }
  const token = typeof body?.token === "string" ? body.token.trim() : "";
  return token ? { token, expiresIn: seconds } : null;
}
