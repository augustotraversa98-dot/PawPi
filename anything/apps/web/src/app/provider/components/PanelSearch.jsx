import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Search, X, Loader2, LayoutGrid, Dog, CalendarCheck, MessageSquare, Tag } from "lucide-react";
import {
  useProviderBookings,
  useSharedPets,
  useProviderThreads,
  useProviderServices,
} from "../hooks/useProviders";
import { useClinicPatients } from "../hooks/useClinicRecords";
import searchCopy from "../i18n/panelSearch";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDateTime, PANEL_TIME_ZONE } from "../i18n/lib/format";

// One search box at the top of the business panel (Tats: "write there, click, and open the right place"). It finds
// a section of the panel, a pet, a booking, a conversation or a service, and opens it:
//   section → its page; pet → its medical record list (vets) or its bookings; booking → Reservas filtered to it;
//   conversation → that chat; service → Servicios.
// Everything but the clinic's own patients (thousands after an import: the server looks them up) is searched in the
// browser over the same lists those pages already load, so the data a member sees here
// is exactly what the pages show them. The lists only load once something is typed.

const MIN_CHARS = 2;
const PER_GROUP = 5;

// Lower case and without accents, so "clinica" finds "Clínica" and "nino" finds "Niño".
export const normalize = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase();

const matches = (needle, ...fields) => fields.some((f) => normalize(f).includes(needle));

const bookingTime = (b) => {
  const v = b.start_at ?? b.appointment_date;
  const t = v ? new Date(v).getTime() : NaN;
  return Number.isNaN(t) ? null : t;
};

// pages: [{ key, label, href }] — the sections this business has (the shell passes what its sidebar shows).
export default function PanelSearch({ providerId, pages, hasClinical, className = "" }) {
  const { t } = useProviderCopy(searchCopy);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const navigate = useNavigate();
  const inputId = useId();
  const listId = useId();
  const boxRef = useRef(null);

  const needle = normalize(query.trim());
  const searching = open && needle.length >= MIN_CHARS;

  // Close on a click outside.
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const go = (item) => {
    setOpen(false);
    setQuery("");
    navigate(item.href);
  };

  return (
    <div ref={boxRef} className={`relative ${className}`}>
      <label htmlFor={inputId} className="sr-only">
        {t.label}
      </label>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7A6254]" />
      <input
        id={inputId}
        type="search"
        role="combobox"
        aria-expanded={searching}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        value={query}
        placeholder={t.placeholder}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setCursor(0);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
            return;
          }
          if (!searching) return;
          const flat = boxRef.current?.querySelectorAll('[role="option"]') ?? [];
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setCursor((c) => Math.min(c + 1, Math.max(flat.length - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setCursor((c) => Math.max(c - 1, 0));
          } else if (e.key === "Enter" && flat[cursor]) {
            e.preventDefault();
            flat[cursor].click();
          }
        }}
        className="w-full rounded-xl border-2 border-[#FFD9B3] bg-white py-2 pl-9 pr-9 text-sm text-[#3B241B] placeholder:text-[#A08878] focus:border-[#FF6F61] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {query && (
        <button
          type="button"
          aria-label={t.clear}
          onClick={() => {
            setQuery("");
            setOpen(false);
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF7EF]"
        >
          <X className="h-4 w-4" />
        </button>
      )}
      {open && needle.length > 0 && needle.length < MIN_CHARS && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-xl border border-[#FFD9B3] bg-white px-4 py-3 text-sm text-[#7A6254] shadow-lg">
          {t.hint}
        </div>
      )}
      {searching && (
        <Results
          providerId={providerId}
          needle={needle}
          query={query.trim()}
          pages={pages}
          hasClinical={hasClinical}
          listId={listId}
          cursor={cursor}
          onPick={go}
        />
      )}
    </div>
  );
}

// Mounted only while there is something to search, so the lists (and the messages' polling) load only then.
function Results({ providerId, needle, query, pages, hasClinical, listId, cursor, onPick }) {
  const { t, lang } = useProviderCopy(searchCopy);
  const bookings = useProviderBookings(providerId);
  const shared = useSharedPets(providerId);
  const threads = useProviderThreads(providerId);
  const services = useProviderServices(providerId);
  const [typed, setTyped] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setTyped(query), 250);
    return () => clearTimeout(timer);
  }, [query]);
  const own = useClinicPatients(hasClinical ? providerId : null, typed, "name");

  const groups = useMemo(() => {
    const out = [];

    // Sections of the panel, by name or by a few everyday words ("horarios", "Mercado Pago").
    const pageHits = pages.filter((p) => matches(needle, p.label, t.aliases[p.key]));
    out.push({ key: "pages", Icon: LayoutGrid, items: pageHits.map((p) => ({ id: p.key, title: p.label, href: p.href })) });

    // Pets: the clinic's own patients, then the ones from bookings and from families who shared a record.
    const pets = new Map();
    for (const b of bookings.data ?? []) {
      if (b.pet_id == null) continue;
      const k = String(b.pet_id);
      const pet = pets.get(k) ?? { id: b.pet_id, name: b.pet_name, owner: b.owner_name, handle: b.pet_handle };
      pet.name ||= b.pet_name;
      pet.owner ||= b.owner_name;
      pet.handle ||= b.pet_handle;
      pets.set(k, pet);
    }
    for (const s of shared.data ?? []) {
      if (s.pet_id == null) continue;
      const k = String(s.pet_id);
      const pet = pets.get(k) ?? { id: s.pet_id, name: s.pet_name, owner: s.owner_name, handle: s.pet_handle };
      pet.name ||= s.pet_name;
      pet.handle ||= s.pet_handle;
      pets.set(k, pet);
    }
    const petHits = [...pets.values()].filter((p) => matches(needle, p.name, p.owner, p.handle));
    out.push({
      key: "pets",
      Icon: Dog,
      items: [
        ...(own.data?.pages[0]?.patients ?? []).map((p) => ({
          id: `own-${p.id}`,
          title: p.name,
          detail: [p.client_name && fill(t.family, { owner: p.client_name }), t.pet.record].filter(Boolean).join(" · "),
          href: `/provider/patients/${p.id}`,
        })),
        ...petHits.map((p) => {
        const name = p.name || fill(t.unnamedPet, { id: p.id });
        const q = encodeURIComponent(p.name || p.owner || "");
        return {
          id: p.id,
          title: p.handle ? `${name} @${p.handle}` : name,
          detail: [p.owner && fill(t.family, { owner: p.owner }), hasClinical ? t.pet.record : t.pet.bookings]
            .filter(Boolean)
            .join(" · "),
          href: hasClinical ? `/provider/clinical?q=${q}` : `/provider/bookings?q=${q}`,
        };
        }),
      ],
    });

    // Bookings: coming ones first (soonest first), then past ones (latest first).
    const now = Date.now();
    const bookingHits = (bookings.data ?? [])
      .filter((b) => matches(needle, b.pet_name, b.owner_name, b.service_name, b.notes, `#${b.id}`))
      .sort((a, b) => {
        const ta = bookingTime(a) ?? -Infinity;
        const tb = bookingTime(b) ?? -Infinity;
        const fa = ta >= now;
        const fb = tb >= now;
        if (fa !== fb) return fa ? -1 : 1;
        return fa ? ta - tb : tb - ta;
      });
    out.push({
      key: "bookings",
      Icon: CalendarCheck,
      items: bookingHits.map((b) => {
        const when = b.start_at ?? b.appointment_date;
        return {
          id: b.id,
          title: [b.pet_name || fill(t.bookingNumber, { id: b.id }), b.service_name].filter(Boolean).join(" · "),
          detail: [when && formatDateTime(when, lang, { timeZone: PANEL_TIME_ZONE }), b.owner_name && fill(t.family, { owner: b.owner_name })]
            .filter(Boolean)
            .join(" · "),
          href: `/provider/bookings?q=${encodeURIComponent(b.pet_name || b.owner_name || `#${b.id}`)}`,
        };
      }),
    });

    // Conversations: by the family's name or the last message.
    const chatHits = (threads.data ?? []).filter((th) => matches(needle, th.owner_name, th.last_message_body));
    out.push({
      key: "chats",
      Icon: MessageSquare,
      items: chatHits.map((th) => ({
        id: th.id,
        title: th.owner_name || t.unnamedOwner,
        detail: th.last_message_body || "",
        href: `/provider/chats?thread=${encodeURIComponent(th.id)}`,
      })),
    });

    const serviceHits = (services.data ?? []).filter((s) => matches(needle, s.name, s.description));
    out.push({
      key: "services",
      Icon: Tag,
      items: serviceHits.map((s) => ({ id: s.id, title: s.name, detail: s.description || "", href: "/provider/services" })),
    });

    return out
      .map((g) => ({ ...g, items: g.items.slice(0, PER_GROUP) }))
      .filter((g) => g.items.length > 0);
  }, [needle, pages, hasClinical, own.data, bookings.data, shared.data, threads.data, services.data, t, lang]);

  const loading = own.isLoading || bookings.isLoading || shared.isLoading || threads.isLoading || services.isLoading;
  let index = -1;

  return (
    <div
      id={listId}
      role="listbox"
      aria-label={t.label}
      className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[70vh] overflow-y-auto rounded-xl border border-[#FFD9B3] bg-white py-1 shadow-lg md:min-w-[28rem]"
    >
      {groups.map((g) => (
        <div key={g.key} role="group" aria-label={t.groups[g.key]}>
          <p className="px-4 pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-[#A08878]">{t.groups[g.key]}</p>
          {g.items.map((item) => {
            index += 1;
            const selected = index === cursor;
            return (
              <div
                key={`${g.key}-${item.id}`}
                role="option"
                aria-selected={selected}
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onPick(item)}
                className={`flex cursor-pointer items-start gap-3 px-4 py-2 ${selected ? "bg-[#FFF1E2]" : "hover:bg-[#FFF7EF]"}`}
              >
                <g.Icon className="mt-0.5 h-4 w-4 flex-shrink-0 text-[#B75D32]" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-[#3B241B]">{item.title}</span>
                  {item.detail ? <span className="block truncate text-xs text-[#7A6254]">{item.detail}</span> : null}
                </span>
              </div>
            );
          })}
        </div>
      ))}
      {groups.length === 0 &&
        (loading ? (
          <p className="flex items-center gap-2 px-4 py-3 text-sm text-[#7A6254]">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t.loading}
          </p>
        ) : (
          <p className="px-4 py-3 text-sm text-[#7A6254]">{fill(t.none, { q: query })}</p>
        ))}
    </div>
  );
}
