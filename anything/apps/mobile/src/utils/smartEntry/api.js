import { Platform } from "react-native";

// Smart Entry ("talk to log"): the two server calls. The server proposes, it never saves (utils/smartEntry/save does that,
// through the existing add routes, only for what the owner confirms). Nothing here logs the owner's text.

export const MAX_TEXT_LENGTH = 2000;

export const DEFAULT_MAX_SECONDS = 60;
const OFF = { enabled: false, voice: false, voiceProvider: null, maxSeconds: DEFAULT_MAX_SECONDS, voiceAllowed: true, dailyTakes: null, speak: false, live: false, voiceAgent: false };

/**
 * { enabled, voice, voiceProvider, maxSeconds }. A 404 is the server's "off"; any other problem throws (the caller then
 * shows nothing). voice: the server can turn a recording into text (the app records); otherwise phone dictation is used.
 */
export async function fetchSmartEntryStatus() {
  const res = await fetch("/api/smart-entry/status");
  if (res.status === 404) return OFF;
  if (!res.ok) throw new Error(`smart entry status ${res.status}`);
  const data = await res.json();
  const enabled = data?.enabled === true;
  const seconds = Number(data?.maxSeconds);
  return {
    enabled,
    voice: enabled && data?.voice === true,
    voiceProvider: enabled && typeof data?.voiceProvider === "string" ? data.voiceProvider : null,
    maxSeconds: Number.isInteger(seconds) && seconds > 0 && seconds <= DEFAULT_MAX_SECONDS ? seconds : DEFAULT_MAX_SECONDS,
    // false after the owner turned anonymous insights sharing off (an older server omits it: allowed).
    voiceAllowed: data?.voiceAllowed !== false,
    // Recorded takes a day for one person (the Voice tab says it). null from an older server: the line is left out.
    dailyTakes: Number.isInteger(data?.dailyTakes) && data.dailyTakes > 0 ? data.dailyTakes : null,
    // Follow-up questions can be read aloud (/speak). false from an older server: text only.
    speak: enabled && data?.speak === true,
    // Live voice (words while you talk, Veterinary Mode): only with a recording provider. false from an older server.
    live: enabled && data?.voice === true && data?.live === true,
    // Cartesia's managed voice agent (the Voice tab's live call), instead of the per-turn conversation. false from an
    // older server, or while the live audio module this build needs (liveAudio.loadLiveAudio) is absent.
    voiceAgent: enabled && data?.voiceAgent === true,
  };
}

/**
 * Behaviour patterns (0194): tell the server which KINDS of Quick add items were kept (food, walk, medication…), so the admin
 * console can see what people really log. Only the item type and kind go out, never a value, a note or the pet. The server
 * counts it anonymously, and not at all for an owner who turned anonymous insights off. Fire and forget: NEVER throws.
 */
export async function reportQuickAddSaved({ drafts, input }) {
  const items = (Array.isArray(drafts) ? drafts : [])
    .filter((d) => d && typeof d.type === "string")
    .slice(0, 20)
    .map((d) => ({
      type: d.type,
      fields: {
        log_kind: d.fields?.log_kind,
        routine_kind: d.fields?.routine_kind,
        care_type: d.fields?.care_type,
      },
    }));
  if (items.length === 0) return;
  try {
    await fetch("/api/me/behaviour", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        surface: "quick_add",
        action: "saved",
        input: input === "voice" || input === "text" ? input : undefined,
        hour: new Date().getHours(),
        platform: Platform.OS,
        items,
      }),
    });
  } catch {
    // Offline or refused: one count is missed, nothing else happens.
  }
}

/** The IANA time zone of the phone, or "UTC" when the engine cannot tell. */
export function deviceTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Ask for a proposal. NEVER throws.
 * @returns {Promise<{ ok: true, items: object[], questions: object[] } | { ok: false, reason: "offline"|"busy"|"disabled"|"denied"|"failed" }>}
 */
export async function requestProposal({ petId, petIds, text, locale, today, species, topic, input, conversation = false }) {
  let res;
  // Several pets: the server checks each one and tags every item with the pet it is about.
  const pets = Array.isArray(petIds) && petIds.length > 1 ? { petIds } : { petId: petId ?? petIds?.[0] };
  try {
    res = await fetch("/api/smart-entry/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...pets,
        text,
        locale,
        timezone: deviceTimeZone(),
        today,
        species: species || undefined,
        topic: topic || undefined,
        // The Voice tab's conversation ("PawPi: …" questions + the owner's answers): only the owner's words are facts.
        conversation: conversation ? true : undefined,
        // Only for the anonymous behaviour counts (0194): said by voice or typed, and the platform. Never stored with the text.
        input: input === "voice" || input === "text" ? input : undefined,
        platform: Platform.OS,
      }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404) return { ok: false, reason: "disabled" };
  if (res.status === 403) return { ok: false, reason: "denied" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    if (data?.degraded || !Array.isArray(data?.items)) return { ok: false, reason: "failed" };
    return { ok: true, items: data.items, questions: Array.isArray(data.questions) ? data.questions : [] };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

// The pet a voice/AI call is about. The server charges it to that pet's owner as well as to the caller, so family members
// share one allowance per household. Optional: without it the server charges the caller's household.
const validPetId = (petId) => (Number.isInteger(Number(petId)) && Number(petId) > 0 ? Number(petId) : null);
const petQuery = (petId) => (validPetId(petId) ? `?petId=${validPetId(petId)}` : "");
const petBody = (petId) => (validPetId(petId) ? { petId: validPetId(petId) } : {});

/**
 * Send one recording to the server's speech-to-text proxy. NEVER throws. The file is the caller's to delete.
 *   keyterms: the pets' names, so the provider hears "Mango" as a name.
 *   petId: the pet this is about, so the use counts toward that pet's owner's shared allowance.
 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: "offline"|"busy"|"too_long"|"disabled"|"failed" }>}
 */
export async function transcribeRecording({ uri, language, keyterms = [], petId }) {
  const form = new FormData();
  form.append("audio", { uri, name: "voice.m4a", type: "audio/mp4" });
  if (language === "es" || language === "en") form.append("language", language);
  const names = keyterms.map((k) => String(k || "").replace(/,/g, " ").trim()).filter(Boolean);
  if (names.length) form.append("keyterms", names.join(","));
  let res;
  try {
    res = await fetch(`/api/smart-entry/transcribe${petQuery(petId)}`, { method: "POST", body: form });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 413) return { ok: false, reason: "too_long" };
  if (res.status === 404 || res.status === 403 || res.status === 503) return { ok: false, reason: "disabled" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    const text = typeof data?.text === "string" ? data.text.trim() : "";
    if (data?.degraded || !text) return { ok: false, reason: "failed" };
    return { ok: true, text };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * Live voice: ask PawPi's server for a short-lived AssemblyAI Realtime address (token, Veterinary Mode and model chosen
 * there). NEVER throws. A refusal of any kind means the caller records a file instead.
 *   keyterms: the pets' names. conversation: one line for a whole spoken conversation (Voz tab).
 * @returns {Promise<{ ok: true, url: string, maxSeconds: number } | { ok: false, reason: "offline"|"busy"|"disabled"|"failed" }>}
 */
export async function requestLiveSession({ language, keyterms = [], petId, conversation = false }) {
  const names = keyterms.map((k) => String(k || "").replace(/,/g, " ").trim()).filter(Boolean);
  let res;
  try {
    res = await fetch(`/api/smart-entry/stream${petQuery(petId)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: language === "es" || language === "en" ? language : undefined,
        keyterms: names.length ? names.join(",") : undefined,
        // A spoken conversation: one line for all its turns (longer cap; AssemblyAI ends a turn after 1.5 s of silence).
        conversation: conversation === true ? true : undefined,
      }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404 || res.status === 403 || res.status === 503) return { ok: false, reason: "disabled" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    if (typeof data?.url !== "string" || !data.url.startsWith("wss://")) return { ok: false, reason: "failed" };
    const seconds = Number(data?.maxSeconds);
    return {
      ok: true,
      url: data.url,
      maxSeconds: Number.isInteger(seconds) && seconds > 0 && seconds <= DEFAULT_MAX_SECONDS ? seconds : DEFAULT_MAX_SECONDS,
    };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** How long a live take was (AssemblyAI's own count), for the anonymous credit meter. Fire and forget: NEVER throws. */
export async function reportLiveUsage({ seconds, ok }) {
  try {
    await fetch("/api/smart-entry/stream/usage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seconds: Number.isFinite(seconds) ? seconds : 0, ok: ok === true }),
    });
  } catch {
    // Offline: the meter misses one take.
  }
}

/**
 * Cartesia's managed voice agent: ask PawPi's server to open ONE call. The server mints a call-bound session carrying the
 * owner's and pet's first names as dynamic variables, so the agent has them from the first word. NEVER throws.
 * @returns {Promise<{ ok: true, url: string, token: string, callId: string|null } | { ok: false, reason: "offline"|"busy"|"disabled"|"failed" }>}
 */
export async function requestAgentSession({ petId, locale }) {
  let res;
  try {
    res = await fetch("/api/smart-entry/voice-agent/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ petId, locale: locale === "en" ? "en" : "es" }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404 || res.status === 403 || res.status === 503) return { ok: false, reason: "disabled" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    if (typeof data?.url !== "string" || !data.url.startsWith("wss://") || typeof data?.token !== "string" || !data.token) {
      return { ok: false, reason: "failed" };
    }
    return { ok: true, url: data.url, token: data.token, callId: typeof data?.callId === "string" ? data.callId : null };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** Once a call ends, ask the server to delete its transcript and recording at Cartesia. Fire and forget: NEVER throws. */
export async function endAgentSession(callId) {
  if (!callId) return;
  try {
    await fetch("/api/smart-entry/voice-agent/end", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ callId }),
    });
  } catch {
    // Offline: Cartesia keeps that one transcript a little longer (the server itself retries once too).
  }
}

/**
 * Registrar > Historial by voice: ask which note change the owner means on an entry they already logged. NEVER throws and
 * saves nothing: the owner accepts each change, which is then saved through PATCH /api/health/log-history.
 * @returns {Promise<{ ok: true, edits: object[], question: string } | { ok: false, reason: "offline"|"busy"|"disabled"|"denied"|"failed" }>}
 */
export async function requestHistoryEdit({ petId, text, locale, today }) {
  let res;
  try {
    res = await fetch("/api/smart-entry/history-edit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ petId, text, locale, timezone: deviceTimeZone(), today }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404 || res.status === 503) return { ok: false, reason: "disabled" };
  if (res.status === 403) return { ok: false, reason: "denied" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    if (data?.degraded || !Array.isArray(data?.edits)) return { ok: false, reason: "failed" };
    return { ok: true, edits: data.edits, question: typeof data.question === "string" ? data.question : "" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * A follow-up answer the phone could not read by itself ("el día antes de mi cumple") → the value for that ONE field, read
 * by the server's tiny model call and checked like a proposal. NEVER throws; saves nothing.
 *   from/to: the period, when the question is which days.
 * @returns {Promise<{ ok: true, value: any } | { ok: false, reason: "offline"|"busy"|"disabled"|"failed" }>}
 */
export async function requestAnswer({ field, question, text, locale, today, from, to, petId }) {
  let res;
  try {
    res = await fetch("/api/smart-entry/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ field, question, text: String(text || "").slice(0, 300), locale, timezone: deviceTimeZone(), today, from, to, ...petBody(petId) }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404 || res.status === 403 || res.status === 503) return { ok: false, reason: "disabled" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    return { ok: true, value: data?.value ?? null };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * The Voice tab's conversation: what PawPi says next, from the conversation so far and the pet's file (server:
 * smart-entry/converse). turns: [{ who: "pawpi"|"owner", text }]. NEVER throws.
 * @returns {Promise<{ ok: true, say: string, done: boolean } | { ok: false, reason: "offline"|"busy"|"disabled"|"failed" }>}
 */
export async function requestConverseTurn({ petId, locale, today, turns }) {
  let res;
  try {
    res = await fetch("/api/smart-entry/converse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        petId,
        locale,
        today,
        turns: (Array.isArray(turns) ? turns : []).slice(-24).map((t) => ({ who: t.who, text: String(t.text || "").slice(0, 600) })),
      }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404 || res.status === 403 || res.status === 503) return { ok: false, reason: "disabled" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    const say = typeof data?.say === "string" ? data.say.trim() : "";
    if (!say) return { ok: false, reason: "failed" };
    return { ok: true, say, done: data.done === true };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * The line PawPi opens the conversation with, written by the server from the pet's file: who it is, what the file is
 * missing, where to start, then one question. Same route with no turns yet. NEVER throws; { ok: false } means the tab
 * falls back to its own plain question.
 */
export async function requestConverseOpening({ petId, locale, today }) {
  return requestConverseTurn({ petId, locale, today, turns: [] });
}

/** The follow-up question read aloud, as MP3 bytes (Uint8Array), or null (off, limit, offline). NEVER throws. */
export async function fetchQuestionAudio({ text, locale, petId }) {
  try {
    const res = await fetch("/api/smart-entry/speak", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: String(text || "").slice(0, 240), locale, ...petBody(petId) }),
    });
    if (!res.ok) return null;
    const buffer = await res.arrayBuffer();
    return buffer && buffer.byteLength > 0 ? new Uint8Array(buffer) : null;
  } catch {
    return null;
  }
}

/**
 * Onboarding by voice: what the owner said about the new pet → the checked fields to put in the wizard (only what was
 * said). asking: the step the wizard is on ("weight"), so a short answer lands there. NEVER throws; saves nothing.
 * @returns {Promise<{ ok: true, fields: object } | { ok: false, reason: "offline"|"busy"|"disabled"|"failed" }>}
 */
export async function requestPetProfile({ text, locale, today, asking }) {
  let res;
  try {
    res = await fetch("/api/smart-entry/pet-profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: String(text || "").slice(0, 1500), locale, today, ...(asking ? { asking } : {}) }),
    });
  } catch {
    return { ok: false, reason: "offline" };
  }
  if (res.status === 429) return { ok: false, reason: "busy" };
  if (res.status === 404 || res.status === 403 || res.status === 503) return { ok: false, reason: "disabled" };
  if (!res.ok) return { ok: false, reason: "failed" };
  try {
    const data = await res.json();
    return { ok: true, fields: data?.fields && typeof data.fields === "object" ? data.fields : {} };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * Guided Quick add: what is already on file for each topic ({ rabies: { known, last, due, reminder }, food: { known, count }, … }),
 * or null when it cannot be read (offline, off, an older server). NEVER throws: null simply means "ask every question".
 */
export async function fetchKnownTopics({ petId, today }) {
  try {
    const res = await fetch(`/api/smart-entry/known?petId=${encodeURIComponent(petId)}&today=${encodeURIComponent(today || "")}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data?.topics && typeof data.topics === "object" ? data.topics : null;
  } catch {
    return null;
  }
}
