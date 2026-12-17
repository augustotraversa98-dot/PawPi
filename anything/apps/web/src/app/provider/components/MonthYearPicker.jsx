import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { COLORS } from "../lib/colors";

const YEARS_PER_PAGE = 24;

function monthShort(lang) {
  const format = new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", { month: "short" });
  return Array.from({ length: 12 }, (_, month) => {
    const name = format.format(new Date(2026, month, 1)).replace(/\.$/, "");
    return name[0].toUpperCase() + name.slice(1);
  });
}

// Monday-first, to match weekdayIndex() used elsewhere in the calendar.
function weekdayShort(lang) {
  const format = new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", { weekday: "short" });
  return Array.from({ length: 7 }, (_, i) => format.format(new Date(2026, 0, 5 + i)).replace(/\.$/, ""));
}

const CELL = "rounded-lg px-2 py-2 text-sm font-semibold hover:bg-[#FFF1E2]";

/** Tap "Dec 2026" to jump straight to a year, then a month, then a day — instead of paging week by week. */
export default function MonthYearPicker({ anchor, lang, t, onJump }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("year"); // "year" | "month" | "day"
  const [rangeStart, setRangeStart] = useState(anchor.getFullYear() - 11);
  const [pickYear, setPickYear] = useState(anchor.getFullYear());
  const [pickMonth, setPickMonth] = useState(anchor.getMonth());
  const boxRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const openPicker = () => {
    setStep("year");
    setRangeStart(anchor.getFullYear() - 11);
    setPickYear(anchor.getFullYear());
    setPickMonth(anchor.getMonth());
    setOpen(true);
  };

  const label = new Intl.DateTimeFormat(lang === "es" ? "es-AR" : "en-US", { month: "short", year: "numeric" }).format(anchor);
  const years = Array.from({ length: YEARS_PER_PAGE }, (_, i) => rangeStart + i);
  const daysInMonth = new Date(pickYear, pickMonth + 1, 0).getDate();
  const leadingBlanks = (new Date(pickYear, pickMonth, 1).getDay() + 6) % 7;

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        aria-label={t.jumpTo}
        onClick={() => (open ? setOpen(false) : openPicker())}
        className="flex items-center gap-1 rounded-lg border-2 border-[#FFD9B3] bg-white px-2 py-1.5 text-sm font-semibold capitalize text-[#7A6254]"
      >
        {label}
        <ChevronDown className="h-4 w-4" />
      </button>
      {open ? (
        <div className="absolute left-0 top-full z-20 mt-1 w-64 rounded-xl border-2 border-[#FFD9B3] bg-white p-3 shadow-lg">
          {step === "year" ? (
            <>
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={t.previous}
                  onClick={() => setRangeStart((y) => y - YEARS_PER_PAGE)}
                  className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF1E2]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-sm font-semibold text-[#3B241B]">
                  {years[0]} – {years[years.length - 1]}
                </span>
                <button
                  type="button"
                  aria-label={t.next}
                  onClick={() => setRangeStart((y) => y + YEARS_PER_PAGE)}
                  className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF1E2]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {years.map((year) => (
                  <button
                    key={year}
                    type="button"
                    onClick={() => {
                      setPickYear(year);
                      setStep("month");
                    }}
                    className={CELL}
                    style={year === anchor.getFullYear() ? { backgroundColor: COLORS.coral, color: "#fff" } : { color: "#3B241B" }}
                  >
                    {year}
                  </button>
                ))}
              </div>
            </>
          ) : step === "month" ? (
            <>
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={t.previous}
                  onClick={() => setPickYear((y) => y - 1)}
                  className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF1E2]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => setStep("year")} className="text-sm font-semibold text-[#3B241B] underline">
                  {pickYear}
                </button>
                <button
                  type="button"
                  aria-label={t.next}
                  onClick={() => setPickYear((y) => y + 1)}
                  className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF1E2]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {monthShort(lang).map((name, month) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => {
                      setPickMonth(month);
                      setStep("day");
                    }}
                    className={CELL}
                    style={
                      month === anchor.getMonth() && pickYear === anchor.getFullYear()
                        ? { backgroundColor: COLORS.coral, color: "#fff" }
                        : { color: "#3B241B" }
                    }
                  >
                    {name}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between">
                <button
                  type="button"
                  aria-label={t.previous}
                  onClick={() => {
                    if (pickMonth === 0) {
                      setPickYear((y) => y - 1);
                      setPickMonth(11);
                    } else {
                      setPickMonth((m) => m - 1);
                    }
                  }}
                  className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF1E2]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button type="button" onClick={() => setStep("month")} className="text-sm font-semibold capitalize text-[#3B241B] underline">
                  {monthShort(lang)[pickMonth]} {pickYear}
                </button>
                <button
                  type="button"
                  aria-label={t.next}
                  onClick={() => {
                    if (pickMonth === 11) {
                      setPickYear((y) => y + 1);
                      setPickMonth(0);
                    } else {
                      setPickMonth((m) => m + 1);
                    }
                  }}
                  className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF1E2]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
              <div className="mb-1 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-[#B6A89C]">
                {weekdayShort(lang).map((name, i) => (
                  <span key={i}>{name}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: leadingBlanks }, (_, i) => (
                  <span key={`blank-${i}`} />
                ))}
                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => (
                  <button
                    key={day}
                    type="button"
                    onClick={() => {
                      onJump(pickYear, pickMonth, day);
                      setOpen(false);
                    }}
                    className={CELL.replace("px-2", "px-1")}
                    style={
                      day === anchor.getDate() && pickMonth === anchor.getMonth() && pickYear === anchor.getFullYear()
                        ? { backgroundColor: COLORS.coral, color: "#fff" }
                        : { color: "#3B241B" }
                    }
                  >
                    {day}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
