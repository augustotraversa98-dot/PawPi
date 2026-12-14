import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Mic, Square, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import {
  useAddVetNoteForPet,
  useBusinessTranscribe,
  useCreateAvailabilityWindow,
  useCreateService,
  useCreateShopProduct,
  usePanelVoiceActions,
  useProvider,
  useProviderBookingsCalendar,
  useProviderCalendarEntries,
  useProviderServices,
  useRescheduleBooking,
  useSaveCalendarEntry,
  useSharedPets,
} from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import { WEEKDAYS, weekdayName } from "../lib/hours";
import { dollarsToCents, importedPriceToInput, parseDurationMin } from "../lib/money";
import { sayLine, stopLine } from "../lib/panelSpeak";
import { canRecord, startRecording } from "../lib/wavRecorder";
import {
  blockRange,
  findAppointments,
  findService,
  findSharedPets,
  lengthOf,
  rangeFor,
  todayInZone,
} from "../lib/voiceActions";
import voiceCopy from "../i18n/panelVoice";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDateTime } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";

// PanelVoice — "Do it by voice", a mic button on every page of the business panel. Someone at the business talks (each
// take is transcribed into an editable box) or types; the server proposes actions; NOTHING changes until each one is
// accepted, and each is saved through the route the panel already uses for it, with that route's own check:
//   weekly slot → availability (owner|admin) · block / new appointment → calendar-entries (any staff)
//   move → bookings reschedule (the owner is told) or calendar-entries PATCH · service / product → owner|admin
//   pet note → pets/[petId]/notes, only for a pet whose owner shares its record with this business (care grant).
// When the panel asked by voice, PawPi says one short line back (.../voice/speak) so someone holding a dog hears that
// the cards are ready without looking. Silent when no text-to-speech provider is set up, and silent on any failure.

const MAX_TAKE_SECONDS = 55;
const LOOKAHEAD_DAYS = 90;

const cell =
  "rounded-lg border-2 border-[#FFD9B3] bg-white px-2 py-1.5 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";
const pill = "inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-60";

// A proposal from the server → the editable card state (prices and minutes as the viewer types them).
function toCard(action, i, lang) {
  return {
    ...action,
    key: `a${i}`,
    status: "pending",
    priceText: importedPriceToInput(action.price, lang),
    durationText: action.duration_min != null ? String(action.duration_min) : "",
    pick: null, // the chosen appointment / pet when more than one matches
  };
}

function Field({ label, children }) {
  return (
    <label className="flex flex-col gap-0.5 text-xs font-semibold text-[#7A6254]">
      {label}
      {children}
    </label>
  );
}

export default function PanelVoice({ providerId }) {
  const { t, lang } = useProviderCopy(voiceCopy);
  const failed = (err, fallback) => serverErrorMessage(err, lang, fallback, voiceCopy);

  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [cards, setCards] = useState(null);
  const spoken = useRef(null); // the line being said out loud, so closing the panel stops it
  const spokeLast = useRef(false); // true when this round came in by voice, not typing
  const [notConfigured, setNotConfigured] = useState(false);
  const [saving, setSaving] = useState(null);
  const stopRef = useRef(null);
  const voice = useMemo(() => canRecord(), []);

  const { data: providerData } = useProvider(open ? providerId : null);
  const timeZone = providerData?.provider?.time_zone;

  const proposer = usePanelVoiceActions(providerId);
  const transcriber = useBusinessTranscribe(providerId);
  const createWindow = useCreateAvailabilityWindow(providerId);
  const saveEntry = useSaveCalendarEntry(providerId);
  const reschedule = useRescheduleBooking(providerId);
  const createService = useCreateService(providerId);
  const createProduct = useCreateShopProduct(providerId);
  const addNote = useAddVetNoteForPet(providerId);

  // What a proposal is matched against — loaded only once a proposal needs it.
  const needs = (type) => (cards ?? []).some((c) => c.type === type && c.status === "pending");
  const needCalendar = needs("move_appointment");
  const range = useMemo(() => {
    if (!needCalendar) return { from: null, to: null };
    const now = Date.now();
    return {
      from: new Date(now - 31 * 86400000).toISOString(),
      to: new Date(now + LOOKAHEAD_DAYS * 86400000).toISOString(),
    };
  }, [needCalendar]);
  const { data: bookings } = useProviderBookingsCalendar(providerId, range.from, range.to);
  const { data: entriesData } = useProviderCalendarEntries(providerId, range.from, range.to);
  const { data: sharedPets } = useSharedPets(needs("add_pet_note") ? providerId : null);
  const { data: services } = useProviderServices(needs("add_appointment") ? providerId : null);

  useEffect(() => {
    if (!recording) return undefined;
    const timer = setInterval(() => {
      const secs = Math.floor((Date.now() - recording.startedAt) / 1000);
      setElapsed(secs);
      if (secs >= MAX_TAKE_SECONDS) stopRef.current?.();
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => () => recording?.handle?.cancel?.(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing the panel stops the line mid-sentence; nobody wants PawPi talking to an empty screen.
  useEffect(() => {
    if (!open) stopLine(spoken);
  }, [open]);
  useEffect(() => () => stopLine(spoken), []);

  const onStartRecording = async () => {
    try {
      const handle = await startRecording();
      setElapsed(0);
      setRecording({ handle, startedAt: Date.now() });
    } catch {
      toast.error(t.micDenied);
    }
  };

  const onStopRecording = async () => {
    const current = recording;
    if (!current) return;
    setRecording(null);
    let audio;
    try {
      audio = await current.handle.stop();
    } catch {
      toast.error(t.transcribeFailed);
      return;
    }
    transcriber.mutate(
      { audio, language: lang },
      {
        onSuccess: (data) => {
          const said = String(data?.text ?? "").trim();
          if (!said) {
            toast.error(data?.degraded ? t.transcribeFailed : t.heardNothing);
            return;
          }
          spokeLast.current = true;
          setText((prev) => (prev.trim() ? `${prev.trim()}\n${said}` : said));
        },
        onError: (err) => toast.error(err?.status === 503 ? t.voiceUnavailable : failed(err, t.transcribeFailed)),
      },
    );
  };
  stopRef.current = onStopRecording;

  const onPropose = () => {
    setNotConfigured(false);
    proposer.mutate(
      { text: text.trim(), today: todayInZone(timeZone), locale: lang },
      {
        onSuccess: (data) => {
          const actions = data?.actions ?? [];
          if (actions.length === 0) {
            toast.info(t.nothingFound);
            setCards(null);
            return;
          }
          setCards(actions.map((a, i) => toCard(a, i, lang)));
          if (spokeLast.current) {
            const line = actions.length === 1 ? t.spokenReadyOne : fill(t.spokenReady, { count: actions.length });
            sayLine({ providerId, text: line, locale: lang, current: spoken });
          }
        },
        onError: (err) => {
          if (err?.status === 503) setNotConfigured(true);
          else toast.error(failed(err, t.failed));
        },
      },
    );
  };

  const setCard = (key, change) => setCards((prev) => prev.map((c) => (c.key === key ? { ...c, ...change } : c)));

  const entries = entriesData?.entries ?? [];
  const appointmentsFor = (card) => findAppointments(card, { bookings: bookings ?? [], entries, timeZone });
  const petsFor = (card) => findSharedPets(card.pet_name, sharedPets ?? []);

  // The one target a card acts on: the picked one, or the only match.
  const targetOf = (card, matches, idOf) =>
    card.pick != null ? matches.find((m) => idOf(m) === card.pick) : matches.length === 1 ? matches[0] : null;
  const apptId = (m) => `${m.source}-${m.id}`;

  // --- accept: each through its existing route --------------------------------------------------------------------

  const accept = async (card) => {
    const run = async () => {
      switch (card.type) {
        case "add_weekly_hours":
          return createWindow.mutateAsync({ weekday: card.weekday, start_time: card.start, end_time: card.end });
        case "block_time":
          return saveEntry.mutateAsync({ kind: "block", ...blockRange(card, timeZone), title: card.note || undefined });
        case "add_appointment": {
          const dur = parseDurationMin(card.durationText, lang);
          if (dur.error) throw new Error(dur.error);
          const service = findService(card.service_name, services ?? []);
          return saveEntry.mutateAsync({
            kind: "appointment",
            ...rangeFor(card.date, card.start, dur.value ?? service?.duration_min, timeZone),
            client_name: card.client_name || undefined,
            pet_name: card.pet_name || undefined,
            service_id: service?.id ?? undefined,
            notes: card.note || undefined,
            lang,
          });
        }
        case "move_appointment": {
          const target = targetOf(card, appointmentsFor(card), apptId);
          if (!target) return null;
          const next = rangeFor(card.date, card.start, lengthOf(target), timeZone);
          if (target.source === "booking") {
            return reschedule.mutateAsync({ appointmentId: target.id, start_at: next.starts_at, end_at: next.ends_at });
          }
          return saveEntry.mutateAsync({ id: target.id, ...next });
        }
        case "add_service": {
          const price = dollarsToCents(card.priceText, lang);
          const dur = parseDurationMin(card.durationText, lang);
          if (price.error || dur.error) throw new Error(price.error || dur.error);
          return createService.mutateAsync({
            name: card.name.trim(),
            description: card.description?.trim() || undefined,
            price_cents: price.cents ?? null,
            duration_min: dur.value ?? null,
          });
        }
        case "add_product": {
          const price = dollarsToCents(card.priceText, lang);
          if (price.error || price.cents == null) throw new Error(price.error || t.hints.priceRequired);
          return createProduct.mutateAsync({
            name: card.name.trim(),
            description: card.description?.trim() || undefined,
            price_cents: price.cents,
          });
        }
        case "add_pet_note": {
          const pet = targetOf(card, petsFor(card), (p) => p.pet_id);
          if (!pet) return null;
          return addNote.mutateAsync({ petId: pet.pet_id, note: card.note.trim() });
        }
        default:
          return null;
      }
    };
    setSaving(card.key);
    try {
      await run();
      toast.success(t.done[card.type]);
      setCard(card.key, { status: "applied" });
    } catch (err) {
      const ownersOnly = err?.status === 403 && ["add_weekly_hours", "add_service", "add_product"].includes(card.type);
      toast.error(ownersOnly ? t.hints.ownersOnly : failed(err, t.errors[card.type]));
    } finally {
      setSaving(null);
    }
  };

  // --- one card's editable body ------------------------------------------------------------------------------------

  const body = (card) => {
    const set = (change) => setCard(card.key, change);
    const input = (field, props = {}) => (
      <input value={card[field] ?? ""} onChange={(e) => set({ [field]: e.target.value })} className={cell} {...props} />
    );
    switch (card.type) {
      case "add_weekly_hours":
        return (
          <div className="flex flex-wrap gap-2">
            <Field label={t.fields.day}>
              <select value={card.weekday} onChange={(e) => set({ weekday: Number(e.target.value) })} className={cell}>
                {WEEKDAYS.map((d, i) => (
                  <option key={d.key} value={i}>{weekdayName(d.key, lang)}</option>
                ))}
              </select>
            </Field>
            <Field label={t.fields.start}>{input("start", { type: "time" })}</Field>
            <Field label={t.fields.end}>{input("end", { type: "time" })}</Field>
          </div>
        );
      case "block_time":
        return (
          <div className="flex flex-wrap gap-2">
            <Field label={t.fields.date}>{input("date", { type: "date" })}</Field>
            <Field label={t.fields.start}>{input("start", { type: "time", "aria-label": t.fields.start })}</Field>
            <Field label={t.fields.end}>{input("end", { type: "time", "aria-label": t.fields.end })}</Field>
            {!card.start && <p className="self-end text-xs text-[#7A6254]">{t.fields.wholeDay}</p>}
            <Field label={t.fields.reason}>{input("note", { maxLength: 120 })}</Field>
          </div>
        );
      case "add_appointment": {
        const service = findService(card.service_name, services ?? []);
        return (
          <div className="flex flex-wrap gap-2">
            <Field label={t.fields.date}>{input("date", { type: "date" })}</Field>
            <Field label={t.fields.time}>{input("start", { type: "time" })}</Field>
            <Field label={t.fields.minutes}>{input("durationText", { inputMode: "numeric", className: `${cell} w-20` })}</Field>
            <Field label={t.fields.client}>{input("client_name")}</Field>
            <Field label={t.fields.pet}>{input("pet_name")}</Field>
            {card.service_name && (
              <p className="self-end text-xs text-[#7A6254]">
                {t.fields.service}: {service?.name ?? t.fields.noService}
              </p>
            )}
            <Field label={t.fields.note}>{input("note")}</Field>
          </div>
        );
      }
      case "move_appointment": {
        const matches = appointmentsFor(card);
        const target = targetOf(card, matches, apptId);
        const name = card.pet_name || card.client_name;
        return (
          <div className="space-y-2">
            {matches.length === 0 ? (
              <p className="text-xs text-[#B23B30]">{fill(t.hints.noAppointment, { name })}</p>
            ) : (
              <Field label={t.fields.appointment}>
                {matches.length > 1 && <span className="font-normal">{t.hints.pickAppointment}</span>}
                <select
                  value={card.pick ?? (target ? apptId(target) : "")}
                  onChange={(e) => set({ pick: e.target.value || null })}
                  className={cell}
                >
                  {matches.length > 1 && <option value="">—</option>}
                  {matches.map((m) => (
                    <option key={apptId(m)} value={apptId(m)}>
                      {[m.pet_name, m.client_name].filter(Boolean).join(" · ")} — {formatDateTime(m.starts_at, lang, { timeZone })}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <div className="flex flex-wrap gap-2">
              <Field label={t.fields.newTime}>{input("date", { type: "date", "aria-label": t.fields.date })}</Field>
              <Field label={t.fields.time}>{input("start", { type: "time" })}</Field>
            </div>
            {target?.source === "booking" && <p className="text-xs text-[#7A6254]">{t.hints.clientNotified}</p>}
          </div>
        );
      }
      case "add_service":
      case "add_product":
        return (
          <div className="flex flex-wrap gap-2">
            <Field label={t.fields.name}>{input("name", { maxLength: 120 })}</Field>
            <Field label={t.fields.price}>{input("priceText", { inputMode: "decimal", className: `${cell} w-28` })}</Field>
            {card.type === "add_service" && (
              <Field label={t.fields.minutes}>{input("durationText", { inputMode: "numeric", className: `${cell} w-20` })}</Field>
            )}
            <Field label={t.fields.description}>{input("description")}</Field>
            {card.type === "add_product" && !card.priceText.trim() && (
              <p className="self-end text-xs text-[#7A6254]">{t.hints.priceRequired}</p>
            )}
          </div>
        );
      case "add_pet_note": {
        const matches = petsFor(card);
        return (
          <div className="space-y-2">
            {matches.length === 0 && sharedPets && (
              <p className="text-xs text-[#B23B30]">{fill(t.hints.noSharedPet, { name: card.pet_name })}</p>
            )}
            {matches.length > 1 && (
              <Field label={fill(t.hints.pickPet, { name: card.pet_name })}>
                <select value={card.pick ?? ""} onChange={(e) => set({ pick: e.target.value ? Number(e.target.value) : null })} className={cell}>
                  <option value="">—</option>
                  {matches.map((p) => (
                    <option key={p.pet_id} value={p.pet_id}>{p.pet_name}</option>
                  ))}
                </select>
              </Field>
            )}
            <Field label={fill(`${t.fields.note} · {name}`, { name: card.pet_name })}>
              <textarea rows={3} value={card.note ?? ""} onChange={(e) => set({ note: e.target.value })} className={`${cell} w-full resize-y`} />
            </Field>
            {matches.length > 0 && <p className="text-xs text-[#7A6254]">{t.hints.ownerSees}</p>}
          </div>
        );
      }
      default:
        return null;
    }
  };

  // A card can be accepted only when it has a single clear target and the fields its route needs.
  const ready = (card) => {
    switch (card.type) {
      case "move_appointment":
        return Boolean(card.date && card.start && targetOf(card, appointmentsFor(card), apptId));
      case "add_pet_note":
        return Boolean(card.note?.trim() && targetOf(card, petsFor(card), (p) => p.pet_id));
      case "add_product":
        return Boolean(card.name?.trim() && card.priceText.trim());
      case "add_service":
        return Boolean(card.name?.trim());
      case "add_appointment":
        return Boolean(card.date && card.start && (card.client_name?.trim() || card.pet_name?.trim()));
      case "add_weekly_hours":
        return Boolean(card.start && card.end && card.start < card.end);
      case "block_time":
        return Boolean(card.date);
      default:
        return false;
    }
  };

  const busy = proposer.isPending;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t.open}
        title={t.open}
        className="fixed bottom-5 right-5 z-40 flex h-14 w-14 items-center justify-center rounded-full text-white shadow-lg"
        style={{ backgroundColor: COLORS.coral }}
      >
        <Mic className="h-6 w-6" />
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30" role="dialog" aria-modal="true" aria-label={t.title}>
          <div className="h-full w-full max-w-lg overflow-y-auto bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#3B241B]">{t.title}</h2>
                <p className="mt-1 text-sm text-[#7A6254]">{t.subtitle}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} aria-label={t.close} className="rounded-lg p-1 text-[#7A6254]">
                <X className="h-5 w-5" />
              </button>
            </div>

            <textarea
              rows={4}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={t.placeholder}
              aria-label={t.title}
              maxLength={4000}
              className={`${cell} mt-4 w-full resize-y`}
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {voice &&
                (recording ? (
                  <button type="button" onClick={onStopRecording} className={`${pill} text-white`} style={{ backgroundColor: COLORS.terracotta }}>
                    <Square className="h-3.5 w-3.5" />
                    {fill(t.stop, { seconds: String(Math.max(0, MAX_TAKE_SECONDS - elapsed)) })}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStartRecording}
                    disabled={transcriber.isPending}
                    className={`${pill} border-2`}
                    style={{ borderColor: COLORS.coral, color: COLORS.terracotta }}
                  >
                    {transcriber.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
                    {transcriber.isPending ? t.transcribing : t.record}
                  </button>
                ))}
              <button
                type="button"
                disabled={busy || !text.trim() || !!recording || transcriber.isPending}
                onClick={onPropose}
                className={`${pill} text-white`}
                style={{ backgroundColor: COLORS.coral }}
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
                {busy ? t.reading : t.propose}
              </button>
            </div>

            {notConfigured && <p className="mt-3 text-sm text-[#7A6254]">{t.notConfigured}</p>}

            {cards && (
              <div className="mt-5 space-y-3">
                <p className="text-sm font-semibold text-[#3B241B]">{t.heading}</p>
                {cards.map((card) => (
                  <div key={card.key} className="rounded-xl border-2 border-[#FFD9B3] p-3" data-testid={`voice-card-${card.type}`}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-[#3B241B]">{t.kinds[card.type]}</p>
                      {card.status === "applied" && (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1F7A4D]">
                          <Check className="h-3.5 w-3.5" />
                          {t.accepted}
                        </span>
                      )}
                    </div>
                    {card.status === "pending" && (
                      <>
                        {body(card)}
                        <div className="mt-3 flex gap-2">
                          <button
                            type="button"
                            disabled={!ready(card) || saving !== null}
                            onClick={() => accept(card)}
                            className={`${pill} text-white`}
                            style={{ backgroundColor: COLORS.coral }}
                          >
                            {saving === card.key ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            {t.accept}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCard(card.key, { status: "skipped" })}
                            className={`${pill} border-2`}
                            style={{ borderColor: COLORS.peach, color: COLORS.terracotta }}
                          >
                            {t.skip}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
