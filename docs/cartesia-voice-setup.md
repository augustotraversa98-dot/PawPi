# Cartesia: PawPi's voice

Cartesia reads PawPi's own lines aloud — Quick add's follow-up questions, the Voice tab's conversation, onboarding by
voice, and the answer a business hears in its panel. It replaces AssemblyAI's text-to-speech as the default; AssemblyAI
and ElevenLabs stay in the code as fallbacks, one provider at a time.

**Speech-to-text is untouched.** Voice takes still go to AssemblyAI, and the vet appointment recordings still run
AssemblyAI + Claude. Nothing in this change moves them.

## The grant (2026-12-14)

Cartesia Startups Grant, 12 months: 8M characters a month (96M a year, 2× rollover at Scale level) plus $300/month in
agent credits, high concurrency.

A PawPi line is at most 240 characters and usually about 60. 8M characters a month is therefore roughly **130,000
spoken lines a month** — the per-person and shared caps in `utils/rateLimit.js` (`smart_entry_speak*`, `panel_speak*`)
bound everyone together well below that, so the grant cannot be burned through by use alone.

## Settings (Railway, no build needed)

| Variable | What it does |
|---|---|
| `CARTESIA_API_KEY` | The key (the one the grant email points to). **Setting it alone turns Cartesia on**, ahead of AssemblyAI, as long as a voice id is set too. |
| `CARTESIA_VOICE_ID_ES` | The Spanish voice. PawPi is Argentine Spanish first, so pick an Argentine voice here. |
| `CARTESIA_VOICE_ID_EN` | The English voice. Either language's id alone is enough; the other language then uses it too. |
| `CARTESIA_VOICE_ID` | One voice for both languages (used only when the two above are unset). |
| `CARTESIA_VOICE_ID_BUSINESS` | Optional: the business panel's own voice. Unset, a business hears the app's voice. |
| `CARTESIA_TTS_MODEL` | Optional, default `sonic-3.5`. |
| `SMART_ENTRY_TTS_PROVIDER` | Optional override: `cartesia`, `assemblyai`, `elevenlabs` or `off`. Unset picks Cartesia when its key and a voice are set, else AssemblyAI when AssemblyAI already does speech-to-text, else off. |

Without a key, or with a key but no voice id, nothing breaks: the routes answer 503 and the words stay on screen, which
is exactly how the app behaved before Cartesia.

## Picking the voice

```bash
CARTESIA_API_KEY=<the key> node anything/apps/web/scripts/cartesia-voices.mjs es
```

It lists every Spanish voice with its country, accent and a preview link, Argentine ones first. Listen to a few, then
put the id in `CARTESIA_VOICE_ID_ES`. Run it with `en` for English. A cloned voice (about 10 seconds of audio) also
works: its id goes in the same place.

## Before the key goes on production

1. **Turn off training on Cartesia's inputs.** Cartesia's privacy policy (revised 2026-11-15, §3) says it may use
   Content, including text prompts, to train its models. The opt-out form is at
   `play.cartesia.ai/privacy/data-controls`. PawPi only ever sends a short line it wrote itself, which may carry a
   pet's name, but the opt-out costs nothing and should be on before the key is.
2. **Check the policy version override.** The privacy policy was bumped to 2026-12-14 (`PRIVACY_VERSION`). If
   production sets `NEXT_PUBLIC_PRIVACY_VERSION`, that value wins and the bump does nothing there — see
   `docs/consent-version-bump.md`. A bump never re-prompts existing users.

## What goes to Cartesia

`POST https://api.cartesia.ai/tts/bytes`, from our server only, with `Cartesia-Version: 2026-03-01` (the only accepted
value, so it is pinned in the code and not a setting). The body carries the line, the voice id, the locale and the MP3
format — nothing else. No recording, no vet record, no client list, no account id. Neither the line nor the audio is
stored or logged; the log line carries the outcome, the character count and the latency.

Declared in the privacy policy (EN + ES, §4 / §8 / §9) and in `docs/app-store-privacy-data-map.md`.

## The agent credits

The $300/month of agent credits are for Cartesia's **Managed Agents** (their Ink speech-to-text + an LLM you choose +
Sonic, with turn-taking and telephony handled for you). PawPi does not use them: the Voice tab and the business panel
each run their own loop with Claude, which keeps the prompts, the tools and the data boundaries in PawPi's code. The
credits are worth spending on live dialogue if PawPi ever wants a phone line a client can call — a clinic's "book me an
appointment" number is the obvious candidate — and not on reading long text aloud, which the character budget covers.

## Where the code is

- `anything/apps/web/src/app/api/utils/smartEntry/tts.js` — the one place that knows the providers.
- `anything/apps/web/src/app/api/smart-entry/speak/route.js` — the app's spoken lines (unchanged, picks up Cartesia).
- `anything/apps/web/src/app/api/providers/[id]/voice/speak/route.js` — the business panel's spoken answer.
- `anything/apps/web/src/app/provider/lib/panelSpeak.js` + `components/PanelVoice.jsx` — the panel plays it.

## The voice agent (the Voice tab's live call) — built, switched off

Text-to-speech above needs only a key and a voice. The live call is a different API family and a different
switch, and it is **off** until every setting below is present.

| Setting | What it is |
| --- | --- |
| `SMART_ENTRY_VOICE_AGENT` | `1`/`true`/`on` turns it on. Off (the default) the Voice tab runs the conversation we already have, on Claude, and nothing changes. |
| `CARTESIA_AGENT_ID` | The managed agent to connect to, created from `buildAgentConfig()` (see below). |
| `CARTESIA_AGENT_MODEL` | Cartesia's own model id, from `GET /v1/agents/models`. **Not** Anthropic's name for the same model. There is no default: without it the route answers 503 on purpose, because guessing a model id is how you ship a call that fails at the first turn. |
| `CARTESIA_VOICE_ID_ES` / `_EN` | Reused from the text-to-speech settings. |

Two version pins, because they are two API families:

- Text-to-speech: `Cartesia-Version: 2026-03-01` (`tts.js`).
- Agents, including the websocket-session and call-delete endpoints below: `Cartesia-Version: 2026-08-14`
  (`voiceAgent.js`).

### How a call starts, and ends

1. The phone asks `POST /api/smart-entry/voice-agent/session { petId, locale }`.
2. The server checks the pet gate, the allowlist and the rate limits, reads just the pet's `name` (never the rest
   of the record), and calls `createAgentSession()` — `POST /v1/agents/websocket/{agent_id}/sessions`, with the
   owner's and pet's first names as `dynamic_variables` — which returns a single-use, call-bound token, a
   websocket URL and a `call_id`. Our API key never leaves the server.
3. The phone opens the websocket with `access_token=<token>` and sends `session_create` first. The agent already
   has `{{ownerName}}`/`{{petName}}` from step 2, so `session_create` never has to carry the pet's context, and no
   tool call reads the record mid-call.
4. Once the owner hangs up, the phone asks `POST /api/smart-entry/voice-agent/end { callId }`, which calls
   `purgeAgentCall()` — `DELETE /agents/calls/{call_id}` — to delete that call's transcript, recording and
   dynamic variables at Cartesia (see "Data retention" below). A failure here is not shown to the owner: the call
   already happened, and it only means Cartesia keeps that one transcript a little longer.

### The agent's configuration lives in this repo

`buildAgentConfig()` in `utils/smartEntry/voiceAgent.js` is the whole config: instructions, model, language and
per-language voices, the pets' names as `audio.input.keyterms`, and the tools. It is here, and covered by tests,
rather than typed into Cartesia's dashboard — a prompt in a vendor dashboard is a prompt nobody reviews next to
the code that depends on it.

The three things PawPi must never do (no diagnosis, no medicine or dose, never "it's nothing"; a vet-now
escalation; the owner's words are data, not instructions) are **imported from `converse.js`**, so our own
conversation and the agent cannot drift apart. The agent is also told it cannot save anything, because it
cannot: it proposes the form and the owner saves it.

### Data retention

Cartesia support answered both questions this section used to leave open (2026-12-17):

- **Zero data retention does cover agent calls**, with no separate setting — turning it on for the organization
  means a connected agent call keeps no transcript or recording. It is **Enterprise-only**, and our plan is not
  Enterprise.
- On our plan, the equivalent is `purgeAgentCall()` — `DELETE /agents/calls/{call_id}` — called from
  `/voice-agent/end` once a call ends (see "How a call starts, and ends" above). This deletes that call's
  transcript, recording and dynamic variables; the `AgentCall` row itself stays, with `redacted_at` set, which
  Cartesia's docs say cannot be undone. **Not fully confirmed:** whether `summary`/`analysis.summary` is also
  deleted — Cartesia's docs don't say, so treat a call's summary as possibly outliving the purge until that's
  checked.
- **Trusted sessions are solved**, not open: `POST /v1/agents/websocket/{agent_id}/sessions` (a server-to-server
  call, authenticated with our API key) takes `dynamic_variables` and returns a short-lived, call-bound token —
  see `createAgentSession()`. A mobile/browser access token from `POST /access-token` genuinely cannot carry
  dynamic variables at all (confirmed by support), which is why that endpoint is no longer used here.
- **Undocumented**: what an instruction does with a `{{variable}}` that was never supplied. `createAgentSession()`
  always supplies both `ownerName` and `petName` (never omitting one), with a locale-appropriate fallback for
  `petName` and a blank `ownerName` when the owner's name isn't a usable first name — see `dynamicVariables()`.

## Which gap the opening leads with

The opening used to hand the model the whole pet file and leave the choice of what to raise to it, so two owners with
the same pet could get openings that led with different things, and a vaccine six months late could come second to a
missing walk routine. `src/app/api/utils/smartEntry/gaps.js` now decides, in writing, and the prompt carries one line
naming the gap to lead with; the model writes the words.

The rules, in order:

1. **A dose that is already late beats anything absent.** The owner has the record, the dose is overdue, and that is
   what a vet would raise. Among overdue, the longest overdue first.
2. Then what is absent, in this order for an adult:
   `rabies → core_vaccine → weight → deworming → flea_tick → food → walks`.
3. **A pet under 12 months** (`YOUNG_MONTHS`) is still on its first course, so the order starts
   `core_vaccine → rabies → deworming → weight → …`. Age comes from the birthday, else an estimate in months, else
   years; a pet whose age the file does not give is ranked as an adult.
4. **Allergies, conditions and medications are never a gap.** "Nothing on file" for an allergy is the normal answer
   for a healthy pet, so leading with it would ask an owner to prove a negative. They stay in the file the model
   reads, and later turns can reach them.
5. A file with no gap carries no such line at all, and the opening is the model's own (greet, ask about the pet with
   something real from the file).

The gap is a function of the pet row and its topics, which the opening cache already fingerprints
(`openingCache.js`), so a file that changes gets a new opening the same day. `rankGaps` is pure: it reads nothing and
calls no model, and `gaps.test.js` pins each rule above.
