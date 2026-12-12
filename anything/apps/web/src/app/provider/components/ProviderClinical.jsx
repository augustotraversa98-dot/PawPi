import { useId, useMemo, useState } from "react";
import { Link } from "react-router";
import {
  Stethoscope,
  ShieldCheck,
  ChevronRight,
  Loader2,
  Search,
  CalendarDays,
  Share2,
} from "lucide-react";
import { useProviderBookings, useSharedPets } from "../hooks/useProviders";
import { COLORS } from "../lib/colors";
import clinicalCopy from "../i18n/clinical";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, plural, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import ClinicalShareOffers from "./ClinicalShareOffers";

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

const sortTime = (b) => {
  const value = b.start_at ?? b.appointment_date;
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? -Infinity : time;
};

// Clinical index (c3). Clinical data is pet-specific and consent-gated, so this index lists only the DISTINCT pets
// the provider already sees — through bookings, or because the family shared the record (with or without a
// booking) — one row per pet, saying why each is listed. It surfaces NO medical data; the record itself opens
// under assertCareAccess.
export default function ProviderClinical({ providerId }) {
  const { data: bookings, isLoading, isError, error } = useProviderBookings(providerId);
  const { t, lang } = useProviderCopy(clinicalCopy);
  const shared = useSharedPets(providerId);
  const sharedPets = shared.data ?? [];

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("name");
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
          ownerName: null,
          bookingId: null,
          lastAt: -Infinity,
          lastValue: null,
          bookingCount: 0,
          shared: false,
          sharedUntil: null,
        });
      }
      const pet = byPet.get(key);
      if (!pet.petName && petName) pet.petName = petName;
      return pet;
    };
    for (const b of bookings ?? []) {
      if (b.pet_id == null) continue;
      const pet = entry(b.pet_id, b.pet_name);
      pet.bookingCount += 1;
      if (!pet.ownerName && b.owner_name) pet.ownerName = b.owner_name;
      const at = sortTime(b);
      if (pet.bookingId == null || at > pet.lastAt) {
        pet.bookingId = b.id;
        pet.lastAt = at;
        pet.lastValue = b.start_at ?? b.appointment_date ?? null;
      }
    }
    for (const s of sharedPets) {
      if (s.pet_id == null) continue;
      const pet = entry(s.pet_id, s.pet_name);
      pet.shared = true;
      pet.sharedUntil = s.expires_at ?? null;
    }
    return [...byPet.values()];
  }, [bookings, sharedPets]);

  // Worded when shown, so it follows the language switch.
  const nameOf = (p) => p.petName || fill(t.unnamedPet, { id: p.petId });

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase(lang);
    const list = pets.filter((p) => {
      if (filter === "shared" && !p.shared) return false;
      if (filter === "booked" && p.bookingCount === 0) return false;
      if (!needle) return true;
      return [nameOf(p), p.ownerName ?? ""].some((s) => s.toLocaleLowerCase(lang).includes(needle));
    });
    const byName = (a, b) => nameOf(a).localeCompare(nameOf(b), lang, { sensitivity: "base" });
    return list.sort(sort === "recent" ? (a, b) => b.lastAt - a.lastAt || byName(a, b) : byName);
  }, [pets, query, filter, sort, lang, t]);

  // "No pets yet" only once both sources answered with nothing.
  const waiting = (isLoading || shared.isLoading) && pets.length === 0;
  const failed = isError && pets.length === 0;
  const filtering = query.trim() !== "" || filter !== "all";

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

      {pets.length > 0 && (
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
          <div role="group" aria-label={t.filterLabel} className="flex flex-wrap gap-2">
            {Object.keys(t.filters).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${
                  filter === key
                    ? "border-[#FF6F61] bg-[#FF6F61] text-white"
                    : "border-[#FFD9B3] bg-white text-[#3B241B] hover:bg-[#FFFBF6]"
                }`}
              >
                {t.filters[key]}
              </button>
            ))}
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

      {pets.length > 0 && (
        <p className="mb-2 text-sm text-[#7A6254]" aria-live="polite">
          {plural(t.count, visible.length, lang)}
        </p>
      )}

      <div className="rounded-2xl border border-[#FFD9B3] bg-white">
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
                  setFilter("all");
                }}
                className="mt-3 text-sm font-semibold text-[#B75D32] underline"
              >
                {t.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <ul aria-label={t.listLabel}>
            {visible.map((p) => (
              <li
                key={p.petId}
                data-testid={`clinical-pet-${p.petId}`}
                className="flex flex-col gap-2 border-b border-[#FFF7EF] px-5 py-4 last:border-0 md:flex-row md:items-center md:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-[#3B241B]">{nameOf(p)}</p>
                  {(p.ownerName || p.lastValue) && (
                    <p className="text-sm text-[#7A6254]">
                      {[
                        p.ownerName && fill(t.family, { owner: p.ownerName }),
                        p.lastValue &&
                          fill(t.lastBooking, {
                            date: formatDate(p.lastValue, lang, { timeZone: PANEL_TIME_ZONE }),
                          }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {p.shared && (
                      <Hint text={sharedHint(p)}>
                        {(id) => (
                          <span
                            tabIndex={0}
                            aria-describedby={id}
                            className="inline-flex cursor-help items-center gap-1 rounded-full bg-[#E7F4EC] px-2.5 py-0.5 text-xs font-semibold text-[#1F7A4D]"
                          >
                            <Share2 className="h-3 w-3" />
                            {t.badges.shared}
                          </span>
                        )}
                      </Hint>
                    )}
                    {p.bookingCount > 0 && (
                      <Hint text={t.badges.bookedHint}>
                        {(id) => (
                          <span
                            tabIndex={0}
                            aria-describedby={id}
                            className="inline-flex cursor-help items-center gap-1 rounded-full bg-[#FFF1E2] px-2.5 py-0.5 text-xs font-semibold text-[#B75D32]"
                          >
                            <CalendarDays className="h-3 w-3" />
                            {t.badges.booked} · {plural(t.bookings, p.bookingCount, lang)}
                          </span>
                        )}
                      </Hint>
                    )}
                  </div>
                </div>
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
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
