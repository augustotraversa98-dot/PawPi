import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import {
  Stethoscope,
  ShieldCheck,
  ChevronRight,
  Loader2,
  Search,
  CalendarDays,
  Share2,
  Lock,
  Send,
  Check,
  MessageSquare,
  ChevronDown,
} from "lucide-react";
import { toast } from "sonner";
import { useProviderBookings, useSharedPets, useRequestAccess, useOpenFamilyThread } from "../hooks/useProviders";
import { CLINICAL_SCOPES } from "../lib/clinicalScopes";
import { COLORS } from "../lib/colors";
import clinicalCopy from "../i18n/clinical";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatDateTime, formatNumber, plural, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { bookingStatusName } from "../i18n/lib/labels";
import { serverErrorMessage } from "../i18n/lib/serverError";
import ClinicalShareOffers from "./ClinicalShareOffers";
import ClinicPatients from "./ClinicPatients";
import Pager, { PAGE_SIZES } from "./Pager";
import { MissingFilter } from "./ClinicDialog";
import { useClinicRecordsPage } from "../hooks/useClinicRecords";
import { readSessionState, writeSessionState } from "../lib/sessionState";

// A hover / keyboard-focus explanation. The text is the element's accessible description, so it is read out too.
function Hint({ text, children, className = "", align = "left" }) {
  const id = useId();
  return (
    <span className={`group relative inline-flex ${className}`}>
      {children(id)}
      <span
        id={id}
        role="tooltip"
        className={`pointer-events-none invisible absolute bottom-full ${align === "right" ? "right-0" : "left-0"} z-20 mb-2 w-72 rounded-xl bg-[#3B241B] px-3 py-2 text-xs font-normal leading-snug text-[#FFF7EF] opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100`}
      >
        {text}
      </span>
    </span>
  );
}

// A booking that is still ahead: not cancelled / declined / done, and its time is in the future.
const OPEN_STATUSES = ["requested", "confirmed", "pending", "pending_payment", "accepted"];
const isUpcoming = (b, now) => {
  const status = String(b.booking_status ?? b.status ?? "").toLowerCase();
  if (status && !OPEN_STATUSES.includes(status)) return false;
  return sortTime(b) > now;
};

const sortTime = (b) => {
  const value = b.start_at ?? b.appointment_date;
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? -Infinity : time;
};

// How many of its own patients to see at a time is remembered on this computer, like Reservas and Clientes.
const OWN_SIZE_KEY = "pawpi.clinicalOwn.pageSize";
const savedOwnSize = () => {
  try {
    const size = Number(window.localStorage.getItem(OWN_SIZE_KEY));
    return PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0];
  } catch {
    return PAGE_SIZES[0];
  }
};

const STATE_KEY = "pawpi.clinical.state";

// Historias clínicas. Two kinds of record, one tab each, and "all" with both, so a search always finds the pet:
//   "own"     the clinic's own patients (clinic_patients): what it imported or wrote. Its data, always open to it.
//   "shared"  the pets families have in PawPi (c3). Their data, pet-specific and consent-gated.
//
// The second tab lists only the DISTINCT pets the provider already sees — through bookings, or because the family shared the record (with or without a
// booking) — one row per pet, saying why each is listed. It surfaces NO medical data; the record itself opens
// under assertCareAccess.
export default function ProviderClinical({ providerId, initialQuery = "" }) {
  const { data: bookings, isLoading, isError, error } = useProviderBookings(providerId);
  const { t, lang } = useProviderCopy(clinicalCopy);
  const shared = useSharedPets(providerId);
  const sharedPets = shared.data ?? [];

  const restored = useRef(readSessionState(STATE_KEY)).current;
  const startQuery = initialQuery || restored?.query || "";
  const [query, setQuery] = useState(startQuery);
  const requestAccess = useRequestAccess(providerId);
  const [requested, setRequested] = useState(() => new Set()); // pet ids asked for in this visit
  const [sort, setSort] = useState(restored?.sort ?? "name");
  const [typed, setTyped] = useState(startQuery.trim()); // what the server is asked for, once typing stops
  useEffect(() => {
    const timer = setTimeout(() => setTyped(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const [missing, setMissing] = useState(restored?.missing ?? false); // only the clinic's patients with something to complete
  const [ownPage, setOwnPage] = useState(restored?.ownPage ?? 0);
  const [ownSize, setOwnSize] = useState(savedOwnSize);
  const skipOwnPageReset = useRef(true);
  useEffect(() => {
    if (skipOwnPageReset.current) {
      skipOwnPageReset.current = false;
      return;
    }
    setOwnPage(0);
  }, [typed, sort, missing]);
  const own = useClinicRecordsPage(providerId, typed, sort, missing, ownPage, ownSize);
  const incomplete = own.data?.incomplete ?? 0;
  const ownTotal = own.data?.total ?? 0;
  const onOwnSize = (next) => {
    setOwnSize(next);
    setOwnPage(0);
    try {
      window.localStorage.setItem(OWN_SIZE_KEY, String(next));
    } catch {
      // Private browsing: it is only not remembered.
    }
  };
  const [tab, setTab] = useState("all");
  useEffect(() => {
    writeSessionState(STATE_KEY, { query, sort, missing, ownPage });
  }, [query, sort, missing, ownPage]);
  const searchId = useId();
  const sortId = useId();

  // One entry per pet: booking facts (latest booking for the deep link, count, family name) merged with the
  // family's share, if any.
  const pets = useMemo(() => {
    const byPet = new Map();
    const entry = (petId, petName) => {
      const key = String(petId);
      if (!byPet.has(key)) {
        byPet.set(key, {
          petId,
          petName: petName || null,
          petHandle: null, // @handle: tells apart the many pets called "Mango"
          ownerName: null,
          ownerUserId: null, // the family, for "write to them"
          bookings: [], // every booking with this business, for the "N turnos" list
          bookingId: null,
          lastAt: -Infinity,
          lastValue: null,
          bookingCount: 0,
          nextAt: Infinity, // the soonest booking still ahead (Infinity = none)
          nextValue: null,
          nextBookingId: null,
          pastValue: null, // the latest booking already past
          pastAt: -Infinity,
          shared: false,
          sharedUntil: null,
        });
      }
      const pet = byPet.get(key);
      if (!pet.petName && petName) pet.petName = petName;
      return pet;
    };
    const now = Date.now();
    for (const b of bookings ?? []) {
      if (b.pet_id == null) continue;
      const pet = entry(b.pet_id, b.pet_name);
      pet.bookingCount += 1;
      pet.bookings.push(b);
      if (!pet.ownerName && b.owner_name) pet.ownerName = b.owner_name;
      if (pet.ownerUserId == null && b.owner_user_id != null) pet.ownerUserId = b.owner_user_id;
      if (!pet.petHandle && b.pet_handle) pet.petHandle = b.pet_handle;
      const at = sortTime(b);
      if (pet.bookingId == null || at > pet.lastAt) {
        pet.bookingId = b.id;
        pet.lastAt = at;
        pet.lastValue = b.start_at ?? b.appointment_date ?? null;
      }
      if (isUpcoming(b, now)) {
        if (at < pet.nextAt) {
          pet.nextAt = at;
          pet.nextValue = b.start_at ?? b.appointment_date ?? null;
          pet.nextBookingId = b.id;
        }
      } else if (at <= now && at > pet.pastAt) {
        pet.pastAt = at;
        pet.pastValue = b.start_at ?? b.appointment_date ?? null;
      }
    }
    for (const s of sharedPets) {
      if (s.pet_id == null) continue;
      const pet = entry(s.pet_id, s.pet_name);
      pet.shared = true;
      pet.sharedUntil = s.expires_at ?? null;
      if (!pet.petHandle && s.pet_handle) pet.petHandle = s.pet_handle;
      if (!pet.ownerName && s.owner_name) pet.ownerName = s.owner_name;
      if (pet.ownerUserId == null && s.owner_user_id != null) pet.ownerUserId = s.owner_user_id;
    }
    return [...byPet.values()];
  }, [bookings, sharedPets]);

  // Worded when shown, so it follows the language switch.
  const nameOf = (p) => p.petName || fill(t.unnamedPet, { id: p.petId });

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(lang);
    const list = pets.filter((p) => {
      if (!needle) return true;
      return [nameOf(p), p.ownerName ?? "", p.petHandle ?? ""].some((s) => s.toLocaleLowerCase(lang).includes(needle));
    });
    const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), lang, { sensitivity: "base" });
    return list.sort(sort === "recent" ? (a, b) => b.lastAt - a.lastAt || byName(a, b) : byName);
  }, [pets, query, sort, lang, t]);

  // Three groups, in the order a vet needs them (Tats): the records open right now; pets with a visit coming up but
  // no access, so the vet can ask the family before the visit; and pets whose access ended (past visits only).
  const groups = [
    { key: "active", items: visible.filter((p) => p.shared) },
    { key: "upcoming", items: visible.filter((p) => !p.shared && p.nextValue) },
    { key: "ended", items: visible.filter((p) => !p.shared && !p.nextValue) },
  ].filter((g) => g.items.length > 0);

  // "Familia: …" opens Mensajes with that family (the conversation is created if there is none yet).
  const navigate = useNavigate();
  const openFamily = useOpenFamilyThread(providerId);
  const onWriteFamily = (p) => {
    openFamily.mutate(
      { ownerUserId: p.ownerUserId },
      {
        onSuccess: (thread) => navigate(`/provider/chats?thread=${encodeURIComponent(thread.id)}`),
        onError: (err) => toast.error(serverErrorMessage(err, lang, t.family.failed)),
      },
    );
  };

  const onRequest = (p) => {
    requestAccess.mutate(
      { petId: p.petId, scopes: CLINICAL_SCOPES, bookingId: p.nextBookingId ?? p.bookingId ?? undefined },
      {
        onSuccess: () => {
          setRequested((prev) => new Set(prev).add(String(p.petId)));
          toast.success(fill(t.request.sent, { pet: nameOf(p) }));
        },
        onError: (err) => {
          // 409 = already asked (or already open): not a failure.
          if (err?.status === 409) {
            setRequested((prev) => new Set(prev).add(String(p.petId)));
            toast.success(t.request.already);
            return;
          }
          toast.error(serverErrorMessage(err, lang, t.request.failed));
        },
      },
    );
  };

  const isShared = (petId) => sharedPets.some((s) => String(s.pet_id) === String(petId));
  // "No pets yet" only once both sources answered with nothing.
  const waiting = (isLoading || shared.isLoading) && pets.length === 0;
  const failed = isError && pets.length === 0;
  // In "all", own first (it is what a clinic works from), and only the part that has something to show.
  const all = tab === "all";
  const showShared = tab === "shared" || (all && !missing && (waiting || failed || visible.length > 0));
  const showOwn = tab === "own" || (all && (own.isLoading || own.isError || ownTotal > 0 || !showShared));
  const filtering = query.trim() !== "";

  const recordHref = (p) => {
    const params = new URLSearchParams();
    // Only a real name travels in the address; the record screen words a missing one itself.
    if (p.petName) params.set("petName", p.petName);
    if (p.bookingId != null) params.set("bookingId", String(p.bookingId));
    params.set("from", "clinical"); // the record's "back" link returns here
    return `/provider/pets/${p.petId}/record?${params.toString()}`;
  };

  const sharedHint = (p) =>
    `${t.badges.sharedHint} ${
      p.sharedUntil
        ? fill(t.badges.sharedUntil, { date: formatDate(p.sharedUntil, lang, { timeZone: PANEL_TIME_ZONE }) })
        : t.badges.sharedOpen
    }`;

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      <div className="mb-4 flex items-center gap-3">
        <div
          className="flex h-10 w-10 items-center justify-center rounded-xl"
          style={{ backgroundColor: COLORS.peach }}
        >
          <Stethoscope className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
          <p className="flex items-center gap-1.5 text-sm text-[#7A6254]">
            <ShieldCheck className="h-3.5 w-3.5" style={{ color: "#1F7A4D" }} />
            {t.intro}
          </p>
        </div>
      </div>

      <ClinicalShareOffers providerId={providerId} />

      {(pets.length > 0 || ownTotal > 0 || query !== "" || missing) && (
        <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative md:w-80">
            <label htmlFor={searchId} className="sr-only">
              {t.searchLabel}
            </label>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A6254]" />
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t.searchPlaceholder}
              className="w-full rounded-xl border border-[#FFD9B3] bg-white py-2 pl-9 pr-3 text-sm text-[#3B241B] placeholder:text-[#A08878] focus:border-[#FF6F61] focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-2 md:ml-auto">
            <label htmlFor={sortId} className="text-sm text-[#7A6254]">
              {t.sortLabel}
            </label>
            <select
              id={sortId}
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              className="rounded-xl border border-[#FFD9B3] bg-white px-3 py-2 text-sm text-[#3B241B]"
            >
              <option value="name">{t.sorts.name}</option>
              <option value="recent">{t.sorts.recent}</option>
            </select>
          </div>
        </div>
      )}

      <div role="tablist" aria-label={t.title} className="mb-3 flex flex-col gap-2 md:flex-row">
        {[
          ["all", own.isSuccess && !waiting ? ownTotal + visible.length : null], // i18n-ok: keys of the copy
          ["own", own.isSuccess ? ownTotal : null], // i18n-ok: keys of the copy
          ["shared", waiting ? null : visible.length], // i18n-ok: keys of the copy
        ].map(([key, count]) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`clinical-tab-${key}`}
            aria-selected={tab === key}
            aria-controls="clinical-panel"
            onClick={() => setTab(key)}
            className={`flex-1 rounded-2xl border-2 px-4 py-3 text-left ${
              tab === key ? "border-[#FF6F61] bg-white" : "border-[#FFD9B3] bg-[#FFF7EF] hover:bg-white"
            }`}
          >
            <span className="block font-bold text-[#3B241B]">
              {t.tabs[key].title}
              {count === null ? "" : ` · ${formatNumber(count, lang)}`}
            </span>
            <span className="block text-sm text-[#7A6254]">{t.tabs[key].body}</span>
          </button>
        ))}
      </div>

      <div id="clinical-panel" role="tabpanel" aria-labelledby={`clinical-tab-${tab}`} className="rounded-2xl border border-[#FFD9B3] bg-white">
        {showOwn ? (
          <div className={all && showShared ? "border-b-8 border-[#FFF1E2]" : ""}>
            {all && showShared ? <PartTitle>{t.tabs.own.title}</PartTitle> : null}
            {incomplete > 0 || missing ? (
              <div className="border-b border-[#FFF1E2] px-5 py-3">
                <MissingFilter on={missing} onChange={setMissing}>
                  {fill(t.own.missingOnly, { count: formatNumber(incomplete, lang) })}
                </MissingFilter>
              </div>
            ) : null}
            <ClinicPatients list={own} searching={query.trim() !== "" || missing} isShared={isShared} t={t} lang={lang} />
            {ownTotal > PAGE_SIZES[0] ? (
              <Pager page={ownPage} size={ownSize} total={ownTotal} onPage={setOwnPage} onSize={onOwnSize} />
            ) : null}
          </div>
        ) : null}
        {showShared ? (
        <>
        {all && showOwn ? <PartTitle>{t.tabs.shared.title}</PartTitle> : null}
        {waiting ? (
          <div className="flex items-center justify-center gap-3 px-6 py-16 text-[#7A6254]">
            <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
            {t.loading}
          </div>
        ) : failed ? (
          <div className="px-6 py-16 text-center">
            <p className="font-semibold text-[#B23B30]">{t.loadErrorTitle}</p>
            <p className="mt-1 text-sm text-[#7A6254]">{serverErrorMessage(error, lang, t.tryAgain)}</p>
          </div>
        ) : pets.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-[#3B241B]">{t.emptyTitle}</p>
            <p className="mt-1 text-sm text-[#7A6254]">{t.emptyBody}</p>
          </div>
        ) : visible.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <p className="text-base font-semibold text-[#3B241B]">{t.noMatchTitle}</p>
            <p className="mt-1 text-sm text-[#7A6254]">{t.noMatchBody}</p>
            {filtering && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                }}
                className="mt-3 text-sm font-semibold text-[#B75D32] underline"
              >
                {t.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <div>
            {groups.map((group) => (
              <section key={group.key} aria-labelledby={`clinical-group-${group.key}`} className="border-b border-[#FFE7CE] last:border-0">
                <div className={`px-5 pb-2 pt-4 ${group.key === "ended" ? "bg-[#FBF7F3]" : ""}`}>
                  <h2 id={`clinical-group-${group.key}`} className="text-base font-bold text-[#3B241B]">
                    {t.groups[group.key].title} · {group.items.length}
                  </h2>
                  <p className="text-sm text-[#7A6254]">{t.groups[group.key].body}</p>
                </div>
                <ul aria-label={t.groups[group.key].title}>
                  {group.items.map((p) => (
                    <PetRow
                      key={p.petId}
                      p={p}
                      group={group.key}
                      t={t}
                      lang={lang}
                      nameOf={nameOf}
                      sharedHint={sharedHint}
                      recordHref={recordHref}
                      asked={requested.has(String(p.petId))}
                      requesting={requestAccess.isPending && String(requestAccess.variables?.petId) === String(p.petId)}
                      onRequest={() => onRequest(p)}
                      onWriteFamily={p.ownerUserId != null ? () => onWriteFamily(p) : null}
                      openingFamily={openFamily.isPending && String(openFamily.variables?.ownerUserId) === String(p.ownerUserId)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        </>
        ) : null}
      </div>
    </div>
  );
}

const PartTitle = ({ children }) => (
  <h2 className="bg-[#FFF7EF] px-5 py-2.5 text-xs font-bold uppercase tracking-wide text-[#7A6254]">{children}</h2>
);

// One pet. Active: badges + "Abrir historia". Upcoming visit without access: next visit + "Pedir acceso" (the family
// approves it in the app). Access ended: muted, last visit, "Sin acceso" and a quieter "Pedir acceso".
function PetRow({ p, group, t, lang, nameOf, sharedHint, recordHref, asked, requesting, onRequest, onWriteFamily, openingFamily }) {
  const date = (value) => formatDate(value, lang, { timeZone: PANEL_TIME_ZONE });
  const [showBookings, setShowBookings] = useState(false);
  const listId = useId();
  const facts = [
    p.nextValue && fill(t.nextBooking, { date: date(p.nextValue) }),
    p.pastValue && fill(t.lastBooking, { date: date(p.pastValue) }),
  ].filter(Boolean);
  const ended = group === "ended";
  return (
    <li
      data-testid={`clinical-pet-${p.petId}`}
      data-group={group}
      className={`flex flex-col gap-2 border-t border-[#FFF7EF] px-5 py-4 md:flex-row md:items-center md:justify-between ${ended ? "bg-[#FBF7F3]" : ""}`}
    >
      <div className="min-w-0">
        <p className={`font-semibold ${ended ? "text-[#7A6254]" : "text-[#3B241B]"}`}>
          {nameOf(p)}
          {p.petHandle ? <span className="ml-1.5 text-sm font-normal text-[#A08878]">@{p.petHandle}</span> : null}
        </p>
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-[#7A6254]">
          {p.ownerName && onWriteFamily ? (
            <button
              type="button"
              onClick={onWriteFamily}
              disabled={openingFamily}
              title={t.family.hint}
              className="inline-flex items-center gap-1 font-semibold text-[#B75D32] underline decoration-[#FFD9B3] underline-offset-2 hover:decoration-[#B75D32] disabled:opacity-60"
            >
              {openingFamily ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquare className="h-3.5 w-3.5" />}
              {fill(t.family.label, { owner: p.ownerName })}
              <span className="sr-only"> · {t.family.hint}</span>
            </button>
          ) : p.ownerName ? (
            <span>{fill(t.family.label, { owner: p.ownerName })}</span>
          ) : null}
          {facts.map((f, i) => (
            <span key={f}>
              {p.ownerName || i > 0 ? "· " : ""}
              {f}
            </span>
          ))}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {p.shared ? (
            <Hint text={sharedHint(p)}>
              {(id) => (
                <span
                  tabIndex={0}
                  aria-describedby={id}
                  className="inline-flex cursor-help items-center gap-1 rounded-full bg-[#E7F4EC] px-2.5 py-0.5 text-xs font-semibold text-[#1F7A4D]"
                >
                  <Share2 className="h-3 w-3" />
                  {t.badges.shared}
                  {p.sharedUntil ? ` · ${fill(t.badges.until, { date: date(p.sharedUntil) })}` : ""}
                </span>
              )}
            </Hint>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#EFEAE6] px-2.5 py-0.5 text-xs font-semibold text-[#7A6254]">
              <Lock className="h-3 w-3" />
              {asked ? t.badges.waiting : t.badges.noAccess}
            </span>
          )}
          {p.bookingCount > 0 && (
            <button
              type="button"
              aria-expanded={showBookings}
              aria-controls={listId}
              onClick={() => setShowBookings((v) => !v)}
              className="inline-flex items-center gap-1 rounded-full bg-[#FFF1E2] px-2.5 py-0.5 text-xs font-semibold text-[#B75D32] hover:bg-[#FFE4C7]"
            >
              <CalendarDays className="h-3 w-3" />
              {plural(t.bookings, p.bookingCount, lang)}
              <ChevronDown className={`h-3 w-3 transition-transform ${showBookings ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
        {showBookings && <BookingList id={listId} bookings={p.bookings} t={t} lang={lang} />}
      </div>
      {p.shared ? (
        <Hint text={t.openRecordHint} align="right" className="self-end md:self-auto">
          {(id) => (
            <Link
              to={recordHref(p)}
              aria-describedby={id}
              className="flex shrink-0 items-center gap-1 rounded-xl px-4 py-2.5 text-sm font-bold text-white hover:opacity-90"
              style={{ backgroundColor: COLORS.coral }}
            >
              <span className="sr-only">{nameOf(p)} · </span>
              {t.openRecord}
              <ChevronRight className="h-4 w-4" />
            </Link>
          )}
        </Hint>
      ) : asked ? (
        <span className="flex shrink-0 items-center gap-1 self-end rounded-xl px-4 py-2.5 text-sm font-semibold text-[#1F7A4D] md:self-auto">
          <Check className="h-4 w-4" />
          {t.request.done}
        </span>
      ) : (
        <button
          type="button"
          onClick={onRequest}
          disabled={requesting}
          className={`flex shrink-0 items-center gap-1.5 self-end rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-60 md:self-auto ${
            ended ? "border-2 border-[#FFD9B3] bg-white text-[#B75D32]" : "text-white hover:opacity-90"
          }`}
          style={ended ? undefined : { backgroundColor: COLORS.coral }}
        >
          {requesting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          <span className="sr-only">{nameOf(p)} · </span>
          {t.request.action}
        </button>
      )}
    </li>
  );
}

// The pet's bookings with this business, opened from its "N turnos" badge: coming ones first (soonest first), then past
// ones (latest first), each with day and time, service, status and the booking's notes. A booking opens the calendar
// on its day with it already open, where it can be confirmed, moved or cancelled.
function BookingList({ id, bookings, t, lang }) {
  const now = Date.now();
  const upcoming = bookings.filter((b) => isUpcoming(b, now)).sort((a, b) => sortTime(a) - sortTime(b));
  const past = bookings.filter((b) => !isUpcoming(b, now)).sort((a, b) => sortTime(b) - sortTime(a));
  const item = (b) => {
    const when = b.start_at ?? b.appointment_date;
    const status = b.booking_status ?? b.status;
    const href = `/provider/calendar?booking=${encodeURIComponent(b.id)}${when ? `&at=${encodeURIComponent(when)}` : ""}`;
    return (
      <li key={b.id}>
        <Link
          to={href}
          className="flex flex-col gap-0.5 rounded-xl px-3 py-2 hover:bg-[#FFF7EF] md:flex-row md:items-center md:gap-3"
        >
          <span className="text-sm font-semibold text-[#3B241B] md:w-44">
            {when ? formatDateTime(when, lang, { timeZone: PANEL_TIME_ZONE }) : fill(t.bookingList.number, { id: b.booking_code })}
          </span>
          <span className="min-w-0 flex-1 text-sm text-[#7A6254]">
            {[b.service_name, status && bookingStatusName(status, lang)].filter(Boolean).join(" · ")}
            {b.notes ? <span className="block truncate text-xs italic text-[#A08878]">“{b.notes}”</span> : null}
          </span>
          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#B75D32]">
            {t.bookingList.open}
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </Link>
      </li>
    );
  };
  return (
    <div id={id} className="mt-3 rounded-xl border border-[#FFE7CE] bg-white p-2">
      {upcoming.length > 0 && (
        <>
          <p className="px-3 pt-1 text-xs font-bold uppercase tracking-wide text-[#1F7A4D]">{t.bookingList.upcoming}</p>
          <ul aria-label={t.bookingList.upcoming}>{upcoming.map(item)}</ul>
        </>
      )}
      {past.length > 0 && (
        <>
          <p className="px-3 pt-1 text-xs font-bold uppercase tracking-wide text-[#A08878]">{t.bookingList.past}</p>
          <ul aria-label={t.bookingList.past}>{past.map(item)}</ul>
        </>
      )}
    </div>
  );
}
