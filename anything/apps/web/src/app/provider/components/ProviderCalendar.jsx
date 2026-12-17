import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  X,
  Check,
  Ban,
  UserPlus,
  List,
  CheckCheck,
} from "lucide-react";
import { toast } from "sonner";
import {
  useProviderBookingsCalendar,
  useBookingAction,
  useProviderStaff,
  useProvider,
  useProviderCalendarEntries,
  useAvailabilityWindows,
} from "../hooks/useProviders";
import {
  openRangesByWeekday,
  weekdayIndex,
  closedBands,
  isOutsideHours,
} from "../lib/businessHours";
import { useCalendarDrag } from "../hooks/useCalendarDrag";
import { useAppointmentsOffCalendar } from "../hooks/useClinicRecords";
import AppointmentDialog from "./AppointmentDialog";
import { EntryForm, EntryDetail, MoveConfirm } from "./CalendarEditors";
import AdvancedSection from "./AdvancedSection";
import ProviderCalendarFeeds from "./ProviderCalendarFeeds";
import { COLORS } from "../lib/colors";
import { bookingActions } from "../lib/bookingActions";
import { formatBookingWhen } from "../lib/bookingTime";
import {
  rangeForView,
  viewDays,
  ymd,
  hourLabel,
  dayHeader,
  addDays,
  gridHours,
  layoutDay,
  zonedMinutes,
  entryPieces,
  minutesAtY,
  hhmm,
  HOUR_PX,
  PX_PER_MIN,
  DEFAULT_ENTRY_MIN,
} from "../lib/calendar";
import calendarCopy from "../i18n/calendar";
import bookingsCopy from "../i18n/bookings";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatMoney, monthNames } from "../i18n/lib/format";
import { bookingStatusName, providerTypeName } from "../i18n/lib/labels";
import { serverErrorMessage } from "../i18n/lib/serverError";

// /provider/calendar — a week/day grid of this provider's bookings (ticket 2.24; Phase 3
// proportional layout). Dates are columns, time runs top-to-bottom; each booking is a
// duration-sized block positioned by its start (provider zone), overlaps tiled into lanes.
// Click a booking → a detail popover with the full booking-context info + the existing
// confirm/decline/cancel/assign actions (reused from the inbox hook). Scoped to the
// ACTIVE provider only. NO medical data is read on this path.
function money(cents, currency = "ARS", lang = "en") {
  if (cents == null) return null;
  return formatMoney(cents, currency, lang);
}

// A species the app stores, named in Spanish; anything else as stored.
function speciesName(value, t, lang) {
  const key = String(value ?? "").toLowerCase();
  return lang === "es" && Object.hasOwn(t.species, key) ? t.species[key] : value;
}

const VIEWS = ["week", "day"];
const JUMP = "rounded-lg border-2 border-[#FFD9B3] bg-white px-2 py-1.5 text-sm font-semibold text-[#7A6254] first-letter:uppercase";

function isPhoneWidth() {
  return typeof window !== "undefined" && typeof window.matchMedia === "function"
    ? window.matchMedia("(max-width: 767px)").matches
    : false;
}

const STATUS_COLOR = {
  requested: "#B75D32",
  confirmed: "#1F7A4D",
  declined: "#B23B30",
  cancelled: "#7A6254",
};

export default function ProviderCalendar({ providerId, initialAnchor, openBookingId }) {
  const { t, lang } = useProviderCopy(calendarCopy);
  // On a phone seven columns do not fit (only three show and the rest scroll sideways), so it opens on Day.
  const [view, setView] = useState(() => (isPhoneWidth() ? "day" : "week"));
  const [anchor, setAnchor] = useState(() => initialAnchor ?? new Date());
  const [selected, setSelected] = useState(null);
  // Editing state: a new/edited hand-added entry (form), one opened for detail, and a drag to confirm.
  const [form, setForm] = useState(null); // { initial } | { entry }
  const [openEntry, setOpenEntry] = useState(null);
  const [pendingMove, setPendingMove] = useState(null);
  const [editing, setEditing] = useState(null); // an imported appointment with no entry of its own here
  const columnsRef = useRef([]);

  const { from, to } = useMemo(() => rangeForView(view, anchor), [view, anchor]);
  const { data: bookings, isLoading, isError, error } =
    useProviderBookingsCalendar(providerId, from, to);
  // Opened from a link to one booking: show its detail (with its actions) once the week has loaded. Only once, so
  // closing it does not bring it back.
  const openedLinked = useRef(false);
  useEffect(() => {
    if (openedLinked.current || openBookingId == null || !bookings) return;
    const hit = bookings.find((b) => String(b.id) === String(openBookingId));
    if (hit) {
      openedLinked.current = true;
      setSelected(hit);
    }
  }, [bookings, openBookingId]);
  // What the business added by hand (0174). `available` is false until the migration is applied.
  const entriesQuery = useProviderCalendarEntries(providerId, from, to);
  const entries = entriesQuery.data?.entries ?? [];
  const entriesAvailable = entriesQuery.data?.available === true;

  // The provider's IANA zone (providers.time_zone) so the popover renders in the
  // provider's own wall-clock — same source the inbox / ProviderAvailability use.
  const { data: providerData } = useProvider(providerId);
  const timeZone = providerData?.provider?.time_zone;
  // Business hours (Horario de atención): what's outside them is greyed, and anything placed there is flagged.
  const { data: windowsData } = useAvailabilityWindows(providerId);
  const openRanges = useMemo(
    () => openRangesByWeekday(windowsData?.windows),
    [windowsData],
  );

  // Hide declined + cancelled from the grid (they only clutter it and dead-end the
  // popover). Requested + confirmed stay actionable; completed stays as a muted,
  // read-only record. Filtered client-side over the already-fetched window — no API
  // change. (Only-requested+confirmed would just drop "completed" from this list.)
  const visibleBookings = useMemo(
    () =>
      (bookings ?? []).filter(
        (b) =>
          b.booking_status !== "declined" && b.booking_status !== "cancelled",
      ),
    [bookings],
  );
  // Hand-added entries, one piece per provider-zone day (a day-off block can span several).
  const pieces = useMemo(
    () => entries.flatMap((e) => entryPieces(e, timeZone)),
    [entries, timeZone],
  );

  const days = useMemo(() => viewDays(view, anchor), [view, anchor]);
  // What came from the clinic's previous system and is not an entry: the past ones, in their place on the grid, and the
  // ones whose file had no time, listed over their day.
  const offCalendar = useAppointmentsOffCalendar(providerId, ymd(days[0]), ymd(addDays(days[days.length - 1], 1)));
  const brought = useMemo(
    () => (offCalendar.data ?? []).map((b) => ({ ...b, kind: "appointment", client_name: b.owner_name })), // i18n-ok: stored value
    [offCalendar.data],
  );
  const placed = useMemo(() => brought.filter((b) => b.start_at), [brought]);
  const untimed = useMemo(() => brought.filter((b) => !b.start_at), [brought]);
  // Visible hour band (provider zone), the axis rows, and the grid's pixel height. Blocks don't widen it
  // (an all-day block would stretch the grid to midnight); they are clipped to the band instead.
  const { startHour, endHour } = useMemo(
    () =>
      gridHours(
        [...visibleBookings, ...placed, ...pieces.filter((p) => p.kind !== "block")],
        timeZone,
      ),
    [visibleBookings, placed, pieces, timeZone],
  );
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    [startHour, endHour],
  );
  const gridStartMin = startHour * 60;
  const gridEndMin = endHour * 60;
  const gridHeightPx = (endHour - startHour) * HOUR_PX;
  // Group bookings + entry pieces into day columns by their PROVIDER-zone calendar date (so a
  // late/early booking lands in the right column); each column is laid out proportionally below.
  const byDay = useMemo(() => {
    const m = new Map();
    for (const b of [...visibleBookings, ...placed, ...pieces]) {
      const z = zonedMinutes(b.start_at, timeZone);
      if (!z) continue;
      if (!m.has(z.date)) m.set(z.date, []);
      m.get(z.date).push(b);
    }
    return m;
  }, [visibleBookings, placed, pieces, timeZone]);

  const onDrop = useCallback(
    (d) =>
      setPendingMove({
        item: d.item,
        fromDate: ymd(days[d.fromDay]),
        toDate: ymd(days[d.toDay]),
        fromDay: d.fromDay,
        toDay: d.toDay,
        fromStart: d.fromStart,
        fromEnd: d.fromEnd,
        toStart: d.toStart,
        toEnd: d.toEnd,
      }),
    [days],
  );
  const { drag, start: startDrag, consumeClick } = useCalendarDrag({
    getColumns: () => columnsRef.current,
    bounds: { min: gridStartMin, max: gridEndMin },
    onDrop,
  });

  // A tap / click on an empty part of a day column: add something at that time.
  const onColumnClick = (event, dayIndex) => {
    if (consumeClick()) return;
    if (event.target.closest?.("[data-calendar-item]")) return;
    if (!entriesAvailable) {
      if (entriesQuery.data) toast.error(t.quickAdd.unavailable);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const startMin = Math.min(
      minutesAtY(event.clientY - rect.top, gridStartMin, 30),
      gridEndMin - 30,
    );
    setForm({
      initial: {
        kind: "appointment",
        date: ymd(days[dayIndex]),
        startMin,
        endMin: startMin + DEFAULT_ENTRY_MIN,
      },
    });
  };

  const thisYear = new Date().getFullYear();
  const years = [...new Set([anchor.getFullYear(), ...Array.from({ length: 14 }, (_, i) => thisYear + 3 - i)])].sort((a, b) => b - a);
  const jump = (year, month) => {
    const now = new Date();
    // This month opens on today, any other one on its first day.
    setAnchor(year === now.getFullYear() && month === now.getMonth() ? now : new Date(year, month, 1));
  };

  const shift = (dir) =>
    setAnchor((a) => addDays(a, dir * (view === "day" ? 1 : 7)));

  const shortDay = { month: "short", day: "numeric" };
  const rangeLabel =
    view === "day"
      ? formatDate(days[0], lang, { weekday: "long", ...shortDay })
      : `${formatDate(days[0], lang, shortDay)} – ${formatDate(
          days[days.length - 1],
          lang,
          shortDay,
        )}`;

  // The block being dragged (live) or waiting for confirmation: drawn as a ghost at its new place.
  const ghost = drag
    ? { key: drag.key, item: drag.item, day: drag.toDay, start: drag.toStart, end: drag.toEnd }
    : pendingMove
      ? {
          key: keyOf(pendingMove.item),
          item: pendingMove.item,
          day: pendingMove.toDay,
          start: pendingMove.toStart,
          end: pendingMove.toEnd,
        }
      : null;

  // /provider/calendar#conectar (and the old /provider/calendar-import address) opens the "connect a calendar" box.
  const connectLinked = typeof window !== "undefined" && window.location.hash === "#conectar";
  useEffect(() => {
    if (connectLinked) document.getElementById("conectar")?.scrollIntoView?.({ block: "start" });
  }, [connectLinked]);

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
          <p className="text-sm text-[#7A6254] first-letter:uppercase">{rangeLabel}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/provider/bookings"
            className="inline-flex items-center gap-1.5 rounded-lg border-2 border-[#FFD9B3] bg-white px-3 py-1.5 text-sm font-semibold text-[#7A6254]"
          >
            <List className="h-4 w-4 flex-shrink-0" />
            <span className="whitespace-nowrap">{t.listView}</span>
          </Link>
          <div className="flex overflow-hidden rounded-xl border-2 border-[#FFD9B3]">
            {VIEWS.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`px-3 py-1.5 text-sm font-semibold${
                  lang === "en" ? " capitalize" : ""
                }`}
                style={
                  view === v
                    ? { backgroundColor: COLORS.coral, color: "#fff" }
                    : { backgroundColor: "#fff", color: "#7A6254" }
                }
              >
                {t.views[v]}
              </button>
            ))}
          </div>
          {/* Straight to a month, without going week by week. */}
          <div className="flex items-center gap-1">
            <select
              aria-label={t.month}
              value={anchor.getMonth()}
              onChange={(e) => jump(anchor.getFullYear(), Number(e.target.value))}
              className={JUMP}
            >
              {monthNames(lang).map((name, month) => (
                <option key={name} value={month}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label={t.year}
              value={anchor.getFullYear()}
              onChange={(e) => jump(Number(e.target.value), anchor.getMonth())}
              className={JUMP}
            >
              {years.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </div>
          {/* Previous / Today / Next stay together when the toolbar wraps on a phone. */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={t.previous}
              onClick={() => shift(-1)}
              className="rounded-lg border-2 border-[#FFD9B3] bg-white p-1.5 text-[#7A6254]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchor(new Date())}
              className="rounded-lg border-2 border-[#FFD9B3] bg-white px-3 py-1.5 text-sm font-semibold text-[#7A6254]"
            >
              {t.today}
            </button>
            <button
              type="button"
              aria-label={t.next}
              onClick={() => shift(1)}
              className="rounded-lg border-2 border-[#FFD9B3] bg-white p-1.5 text-[#7A6254]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center gap-3 rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-[#7A6254]">
          <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
          {t.loading}
        </div>
      ) : isError ? (
        <div className="rounded-2xl border border-[#FFD9B3] bg-white px-6 py-16 text-center">
          <p className="font-semibold text-[#B23B30]">{t.loadError}</p>
          <p className="mt-1 text-sm text-[#7A6254]">
            {serverErrorMessage(error, lang, t.tryAgain, calendarCopy)}
          </p>
        </div>
      ) : (
        <>
          {entriesAvailable && (
            <p className="mb-2 text-xs text-[#7A6254]">{t.hint}</p>
          )}
          <div className="overflow-x-auto rounded-2xl border border-[#FFD9B3] bg-white">
            <div className={view === "week" ? "min-w-[640px]" : undefined}>
              {/* Day headers, aligned over the columns (left gutter = the time axis). */}
              <div className="flex border-b border-[#FFF1E2] bg-[#FFFBF6]">
                <div className="w-14 flex-shrink-0" />
                {days.map((d) => (
                  <div
                    key={ymd(d)}
                    className="flex-1 px-2 py-2 text-center text-xs font-bold uppercase tracking-wide text-[#7A6254]"
                  >
                    {dayHeader(d, lang)}
                    {openRanges && openRanges[weekdayIndex(d)].length === 0 && (
                      <span className="block text-[10px] font-semibold normal-case tracking-normal text-[#B8A99D]">
                        {t.closedDay}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {untimed.length > 0 && (
                <div className="flex border-b border-[#FFF1E2]" data-testid="calendar-untimed">
                  <div className="w-14 flex-shrink-0 px-1 py-1.5 text-right text-[10px] font-semibold leading-tight text-[#7A6254]">
                    {t.noTime}
                  </div>
                  {days.map((d) => (
                    <ul
                      key={ymd(d)}
                      className="max-h-28 min-w-0 flex-1 space-y-1 overflow-y-auto border-l border-[#FFF7EF] p-1"
                    >
                      {untimed
                        .filter((b) => b.appointment_date === ymd(d))
                        .map((b) => (
                          <li key={b.id}>
                            <button
                              type="button"
                              title={[b.pet_name, b.owner_name, b.service_name].filter(Boolean).join(" · ")}
                              onClick={() => setEditing(b)}
                              className="block w-full truncate rounded-md border-l-4 border-[#FF6F61] bg-[#FFE9E6] px-1.5 py-1 text-left text-xs font-semibold text-[#3B241B]"
                            >
                              {b.pet_name || b.owner_name || t.entryFallback}
                            </button>
                          </li>
                        ))}
                    </ul>
                  ))}
                </div>
              )}

              {/* Proportional grid: a time axis + one relative-positioned column per day. */}
              <div className="flex">
                {/* Time axis — one labeled row per hour. */}
                <div className="w-14 flex-shrink-0" style={{ height: gridHeightPx }}>
                  {hours.map((h) => (
                    <div
                      key={h}
                      className="relative border-t border-[#FFF1E2]"
                      style={{ height: HOUR_PX }}
                    >
                      <span className="absolute right-1.5 top-0.5 text-[10px] text-[#B8A99D]">
                        {hourLabel(h, lang)}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Day columns — each booking / entry is a duration-sized, absolutely-placed block. */}
                {days.map((d, dayIndex) => {
                  const items = layoutDay(
                    byDay.get(ymd(d)) ?? [],
                    gridStartMin,
                    timeZone,
                  );
                  return (
                    <div
                      key={ymd(d)}
                      ref={(el) => {
                        columnsRef.current[dayIndex] = el;
                      }}
                      data-testid="calendar-day"
                      onClick={(e) => onColumnClick(e, dayIndex)}
                      className={`relative flex-1 overflow-hidden border-l border-[#FFF7EF]${
                        entriesAvailable ? " cursor-cell" : ""
                      }`}
                      style={{ height: gridHeightPx }}
                    >
                      {/* Hour gridlines (+ a faint half-hour line). */}
                      {hours.map((h, i) => (
                        <div key={h}>
                          <div
                            className="pointer-events-none absolute inset-x-0 border-t border-[#FFF7EF]"
                            style={{ top: i * HOUR_PX }}
                          />
                          <div
                            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#FFFBF6]"
                            style={{ top: i * HOUR_PX + HOUR_PX / 2 }}
                          />
                        </div>
                      ))}
                      {/* Outside business hours: greyed (still clickable to add something there). */}
                      {openRanges &&
                        closedBands(openRanges[weekdayIndex(d)], gridStartMin, gridEndMin).map((band) => (
                          <div
                            key={`closed-${band.start}`}
                            data-testid="calendar-closed"
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0"
                            style={{
                              top: (band.start - gridStartMin) * PX_PER_MIN,
                              height: (band.end - band.start) * PX_PER_MIN,
                              background:
                                "repeating-linear-gradient(135deg, #EFE9E4, #EFE9E4 5px, #F6F2EE 5px, #F6F2EE 10px)",
                            }}
                          />
                        ))}
                      {/* Duration-sized blocks. */}
                      {items.map((it) => {
                        const key = keyOf(it.booking);
                        const imported = it.booking.imported;
                        const movable = !imported && canMove(it.booking);
                        const dragging = ghost?.key === key;
                        const grab = (mode) => (e) =>
                          movable &&
                          startDrag(e, {
                            item: it.booking,
                            key,
                            dayIndex,
                            startMin: it.startMin,
                            endMin: it.endMin,
                            mode,
                          });
                        const open = () => {
                          if (consumeClick()) return;
                          if (imported) {
                            setEditing(it.booking);
                          } else if (it.booking._entry) {
                            setOpenEntry(entries.find((e) => e.id === it.booking.id) ?? it.booking);
                          } else {
                            setSelected(it.booking);
                          }
                        };
                        const Block = it.booking._entry || imported ? EntryBlock : BookingBlock;
                        const outside =
                          it.booking.kind !== "block" &&
                          isOutsideHours(openRanges, d, it.startMin, it.endMin);
                        return (
                          <Block
                            key={key}
                            item={clipToBand(it, gridHeightPx)}
                            movable={movable}
                            outside={outside}
                            dimmed={dragging}
                            onPointerDown={grab("move")}
                            onResizeStart={grab("resize")}
                            onClick={open}
                          />
                        );
                      })}
                      {ghost && ghost.day === dayIndex && (
                        <div
                          data-testid="calendar-ghost"
                          className="pointer-events-none absolute inset-x-0.5 z-20 rounded-md border-2 border-dashed px-1.5 py-0.5 text-[10px] font-bold shadow-md"
                          style={{
                            top: (ghost.start - gridStartMin) * PX_PER_MIN,
                            height: Math.max(22, (ghost.end - ghost.start) * PX_PER_MIN),
                            borderColor: COLORS.coral,
                            backgroundColor: "rgba(255,111,97,0.12)",
                            color: "#3B241B",
                          }}
                        >
                          {`${hhmm(ghost.start)}–${hhmm(ghost.end)}`}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {visibleBookings.length === 0 && pieces.length === 0 && brought.length === 0 && (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-semibold text-[#3B241B]">
                  {t.empty[view]}
                </p>
                <p className="mt-1 text-sm text-[#7A6254]">{t.emptyBody}</p>
              </div>
            )}
          </div>
        </>
      )}

      {selected && (
        <BookingDetail
          providerId={providerId}
          booking={selected}
          timeZone={timeZone}
          onClose={() => setSelected(null)}
        />
      )}
      {openEntry && (
        <EntryDetail
          providerId={providerId}
          entry={openEntry}
          timeZone={timeZone}
          onClose={() => setOpenEntry(null)}
          onEdit={() => {
            setForm({ entry: openEntry });
            setOpenEntry(null);
          }}
        />
      )}
      {editing && <AppointmentDialog providerId={providerId} booking={editing} onClose={() => setEditing(null)} />}
      {form && (
        <EntryForm
          providerId={providerId}
          timeZone={timeZone}
          initial={form.initial}
          entry={form.entry}
          openRanges={openRanges}
          onClose={() => setForm(null)}
        />
      )}
      {pendingMove && (
        <MoveConfirm
          providerId={providerId}
          timeZone={timeZone}
          move={pendingMove}
          openRanges={openRanges}
          onDone={() => setPendingMove(null)}
          onCancel={() => setPendingMove(null)}
        />
      )}

      {/* Connecting Google Calendar / Outlook used to be its own sidebar item ("Importar calendario"). It belongs to
          the calendar: a closed box under the grid, opened by /provider/calendar#conectar (the old page's address). */}
      <div id="conectar" className="mt-6 scroll-mt-20 rounded-2xl border border-[#FFD9B3] bg-white p-4">
        <AdvancedSection label={t.connectCalendar} defaultOpen={connectLinked}>
          <ProviderCalendarFeeds providerId={providerId} embedded />
        </AdvancedSection>
      </div>
    </div>
  );
}

// Stable grid key: bookings and hand-added entries share one grid but not one id space.
function keyOf(item) {
  return item._entry ? item._key : `booking-${item.id}`;
}

// What can be dragged: a live PawPi booking (requested / confirmed) or a hand-added entry that sits within
// one day (a multi-day block is edited from its detail instead).
function canMove(item) {
  if (item._entry) return !item._clippedStart && !item._clippedEnd;
  return item.booking_status === "requested" || item.booking_status === "confirmed";
}

// Keep a block inside the visible band (an all-day block starts before and ends after it).
function clipToBand(it, gridHeightPx) {
  if (it.top >= 0 && it.top + it.height <= gridHeightPx) return it;
  const top = Math.max(0, it.top);
  const bottom = Math.min(gridHeightPx, it.top + it.height);
  return { ...it, top, height: Math.max(22, bottom - top) };
}

// The bottom-edge handle that resizes a block (changes its end time).
function ResizeHandle({ onPointerDown }) {
  return (
    <span
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onClick={(e) => e.stopPropagation()}
      className="absolute inset-x-0 bottom-0 h-2 cursor-ns-resize"
    />
  );
}

const dragStyle = { touchAction: "manipulation", WebkitTouchCallout: "none", WebkitUserSelect: "none" };

// A block too short for a second line (20 minutes, the usual vet appointment) says who it is beside the start time.
const shortLabel = (item, label) => (item.height >= 24 ? item.timeLabel : `${item.timeLabel.split("–")[0]} ${label}`);

// A block the business added by hand: an appointment (coral) or blocked time (grey, striped).
function EntryBlock({ item, movable, outside, dimmed, onPointerDown, onResizeStart, onClick }) {
  const { t } = useProviderCopy(calendarCopy);
  const e = item.booking;
  const isBlock = e.kind === "block";
  const label = isBlock
    ? e.title || t.blockFallback
    : e.pet_name || e.client_name || t.entryFallback;
  const sub = isBlock ? null : e.pet_name && e.client_name ? e.client_name : e.service_name;
  const widthPct = 100 / item.laneCount;
  return (
    <div
      role="button"
      tabIndex={0}
      data-calendar-item=""
      data-testid={isBlock ? "calendar-block" : "calendar-entry"}
      onPointerDown={onPointerDown}
      onContextMenu={(ev) => ev.preventDefault()}
      onClick={(ev) => {
        ev.stopPropagation();
        onClick();
      }}
      onKeyDown={(ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          onClick();
        }
      }}
      title={`${item.timeLabel} · ${label}`}
      className={`absolute select-none overflow-hidden rounded-md border-l-4 px-1.5 py-0.5 text-left leading-tight${
        movable ? " cursor-grab active:cursor-grabbing" : " cursor-pointer"
      }${dimmed ? " opacity-40" : ""}`}
      style={{
        ...dragStyle,
        top: item.top,
        height: item.height,
        left: `${item.lane * widthPct}%`,
        width: `calc(${widthPct}% - 3px)`,
        borderColor: isBlock ? "#7A6254" : COLORS.coral,
        background: isBlock
          ? "repeating-linear-gradient(135deg, #F3ECE6, #F3ECE6 6px, #FBF7F3 6px, #FBF7F3 12px)"
          : "#FFE9E6",
      }}
    >
      <span className="block truncate text-[10px] font-semibold text-[#7A6254]">
        {shortLabel(item, label)}
      </span>
      {item.height >= 24 && (
        <span className="block truncate text-xs font-semibold text-[#3B241B]">{label}</span>
      )}
      {item.height >= 46 && sub && (
        <span className="block truncate text-[11px] text-[#7A6254]">{sub}</span>
      )}
      {outside && <OutsideBadge />}
      {movable && <ResizeHandle onPointerDown={onResizeStart} />}
    </div>
  );
}

// One proportional booking block: absolutely positioned by wall-clock start, sized by
// duration, placed into an overlap lane (left/width from lane/laneCount). Content scales
// to the block — the time range always; the pet on a normal block; the service on a
// taller one. A completed booking is muted; full detail is in the popover on click.
function BookingBlock({ item, movable, outside, dimmed, onPointerDown, onResizeStart, onClick }) {
  const { t, lang } = useProviderCopy(calendarCopy);
  const b = item.booking;
  const color = STATUS_COLOR[b.booking_status] || "#7A6254";
  const isMuted = b.booking_status === "completed";
  const showPet = item.height >= 24;
  const showService = item.height >= 46;
  const widthPct = 100 / item.laneCount;
  const leftPct = item.lane * widthPct;
  return (
    <button
      type="button"
      data-testid="calendar-booking"
      data-calendar-item=""
      onPointerDown={onPointerDown}
      onContextMenu={(ev) => ev.preventDefault()}
      onClick={(ev) => {
        ev.stopPropagation();
        onClick();
      }}
      title={`${item.timeLabel} · ${b.pet_name || t.bookingFallback}`}
      className={`absolute select-none overflow-hidden rounded-md border-l-4 bg-[#FFF7EF] px-1.5 py-0.5 text-left leading-tight${
        isMuted ? " opacity-70" : ""
      }${movable ? " cursor-grab active:cursor-grabbing" : ""}${dimmed ? " opacity-40" : ""}`}
      style={{
        ...dragStyle,
        top: item.top,
        height: item.height,
        left: `${leftPct}%`,
        width: `calc(${widthPct}% - 3px)`,
        borderColor: color,
      }}
    >
      <span className="flex items-center gap-1 truncate text-[10px] font-semibold text-[#7A6254]">
        <span
          className="inline-block h-1.5 w-1.5 flex-shrink-0 rounded-full"
          style={{ backgroundColor: b.paid ? "#1F7A4D" : "#D9A441" }}
          title={b.paid ? t.paid : t.unpaid}
        />
        {shortLabel(item, b.pet_name || t.bookingFallback)}
      </span>
      {showPet && (
        <span className="block truncate text-xs font-semibold text-[#3B241B]">
          {b.pet_name || t.bookingFallback}
        </span>
      )}
      {showService && (
        <span className="block truncate text-[11px] text-[#7A6254]">
          {b.service_name || providerTypeName(b.capability, lang) || "—"}
        </span>
      )}
      {outside && <OutsideBadge />}
      {movable && <ResizeHandle onPointerDown={onResizeStart} />}
    </button>
  );
}

// On a booking or entry placed outside the business hours.
function OutsideBadge() {
  const { t } = useProviderCopy(calendarCopy);
  return (
    <span
      data-testid="calendar-outside-hours"
      className="mt-0.5 inline-block max-w-full truncate rounded bg-[#3B241B] px-1 text-[9px] font-bold uppercase tracking-wide text-[#FFF7EF]"
    >
      {t.outsideHours}
    </span>
  );
}

function BookingDetail({ providerId, booking: b, timeZone, onClose }) {
  const { t, lang } = useProviderCopy(calendarCopy);
  const { t: bookingText } = useProviderCopy(bookingsCopy);
  const { mutate, isPending } = useBookingAction(providerId);
  const { data: staff } = useProviderStaff(providerId);
  const activeStaff = (staff ?? []).filter((m) => m.status === "active");
  const [assignOpen, setAssignOpen] = useState(false);

  const run = (action, staffUserId) =>
    mutate(
      { appointmentId: b.id, action, staffUserId },
      {
        onSuccess: () => {
          toast.success(bookingText.done[action]);
          onClose();
        },
        onError: (err) =>
          toast.error(
            serverErrorMessage(err, lang, bookingText.actionFailed, bookingsCopy),
          ),
      },
    );

  const status = b.booking_status;
  // Shared per-status gating (same rules as the bookings inbox). The calendar
  // popover only wires confirm/decline/cancel/assign — telehealth Join/End consult
  // live in the inbox — so it reads just those flags. A completed booking yields
  // none, leaving a graceful read-only view (the details below).
  const { canConfirm, canDecline, canCancel, canComplete, canAssign } = bookingActions(b);
  const value = money(b.value_cents, b.value_currency, lang);
  // Provider-zone wall-clock (not the browser zone).
  const when = formatBookingWhen(b, timeZone, lang);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.details.aria}
    >
      <div className="w-full max-w-md rounded-3xl bg-white p-6 shadow-xl">
        <div className="mb-3 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-[#3B241B]">
              {b.pet_name || t.bookingFallback}
            </h2>
            <p className="text-sm text-[#7A6254]">{when}</p>
            <p className="text-xs font-semibold text-[#B8A99D]">{`#${b.id}`}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.details.close}
            className="rounded-lg p-1.5 text-[#7A6254] hover:bg-[#FFF7EF]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <dl className="space-y-1.5 text-sm">
          <Row label={t.details.owner} value={b.owner_name} />
          <Row
            label={t.details.service}
            value={b.service_name || providerTypeName(b.capability, lang)}
          />
          <Row
            label={t.details.pet}
            value={[speciesName(b.pet_species, t, lang), b.pet_breed]
              .filter(Boolean)
              .join(" · ")}
          />
          <Row
            label={t.details.location}
            value={
              b.location_name
                ? `${b.location_name}${b.location_address ? ` — ${b.location_address}` : ""}`
                : t.details.houseVisit
            }
          />
          <Row label={t.details.status} value={bookingStatusName(status, lang)} />
          <Row
            label={t.details.payment}
            value={value ? `${value} · ${b.paid ? t.paid : t.unpaid}` : "—"}
          />
          {b.notes ? <Row label={t.details.notes} value={b.notes} /> : null}
        </dl>

        {assignOpen ? (
          <div className="mt-4 rounded-xl border-2 border-[#FFD9B3] p-3">
            <p className="mb-2 text-sm font-semibold text-[#3B241B]">
              {t.details.assignTo}
            </p>
            {activeStaff.length === 0 ? (
              <p className="text-sm text-[#7A6254]">{t.details.noActiveStaff}</p>
            ) : (
              <ul className="space-y-1.5">
                {activeStaff.map((m) => (
                  <li key={m.user_profile_id}>
                    <button
                      type="button"
                      onClick={() => run("assign", m.user_profile_id)}
                      className="w-full rounded-lg border border-[#FFD9B3] bg-[#FFF7EF] px-3 py-2 text-left text-sm font-semibold text-[#3B241B]"
                    >
                      {m.full_name ||
                        m.username ||
                        fill(bookingText.staffFallback, { id: m.user_profile_id })}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="mt-5 flex flex-wrap gap-2">
            {canConfirm && (
              <Action label={bookingText.actions.confirm} Icon={Check} variant="primary" disabled={isPending} onClick={() => run("confirm")} />
            )}
            {canDecline && (
              <Action label={bookingText.actions.decline} Icon={X} variant="danger" disabled={isPending} onClick={() => run("decline")} />
            )}
            {canComplete && (
              <Action label={bookingText.actions.complete} Icon={CheckCheck} variant="primary" disabled={isPending} onClick={() => run("complete")} />
            )}
            {canCancel && (
              <Action label={bookingText.actions.cancel} Icon={Ban} variant="muted" disabled={isPending} onClick={() => run("cancel")} />
            )}
            {canAssign && (
              <Action label={bookingText.actions.assign} Icon={UserPlus} variant="muted" disabled={isPending} onClick={() => setAssignOpen(true)} />
            )}
            {/* Declined/cancelled never reach the grid; a completed booking is a
                read-only record (the details above ARE the view), so it shows a
                muted note rather than the old "No actions available" dead-end. */}
            {!canConfirm && !canDecline && !canCancel && !canComplete && !canAssign && (
              <span className="text-xs text-[#B8A99D]">{t.details.readOnly}</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-[#7A6254]">{label}</dt>
      <dd className="text-right font-medium text-[#3B241B]">{value}</dd>
    </div>
  );
}

function Action({ label, Icon, variant, onClick, disabled }) {
  const styles = {
    primary: { backgroundColor: COLORS.coral, color: "#fff", border: "transparent" },
    danger: { backgroundColor: "#FBE6E4", color: "#B23B30", border: "#F3C9C4" },
    muted: { backgroundColor: "#FFF7EF", color: "#7A6254", border: "#FFD9B3" },
  }[variant];
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
      style={{
        backgroundColor: styles.backgroundColor,
        color: styles.color,
        borderColor: styles.border,
      }}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}
