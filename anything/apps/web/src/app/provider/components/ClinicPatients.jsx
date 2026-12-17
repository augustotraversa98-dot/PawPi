import { Link } from "react-router";
import { ChevronRight, FileUp, Loader2 } from "lucide-react";
import { labelFor } from "@/lib/medical/taxonomy";
import { COLORS } from "../lib/colors";
import { fill, formatDate, formatDateTime, PANEL_TIME_ZONE } from "../i18n/lib/format";

const CHIP = "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold";

// The clinic's own patients: what it imported from its previous system and what it wrote here. One row each, opening
// the patient's whole history. `list` is useClinicPatients; the search box and the order live on the screen above.
export default function ClinicPatients({ list, searching, onlyGaps = false, isShared, t, lang }) {
  const o = t.own;
  const patients = list.data?.pages.flatMap((page) => page.patients) ?? [];

  if (list.isLoading) {
    return (
      <p role="status" className="flex items-center justify-center gap-3 px-6 py-16 text-[#7A6254]">
        <Loader2 className="h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
        {o.loading}
      </p>
    );
  }
  if (list.isError && patients.length === 0) {
    return (
      <p className="px-6 py-16 text-center text-[#3B241B]">
        <strong>{o.loadError}</strong>
        <button type="button" onClick={() => list.refetch()} className="ml-2 font-semibold text-[#B75D32] underline">
          {t.tryAgain}
        </button>
      </p>
    );
  }
  if (patients.length === 0) {
    return (
      <div className="px-6 py-16 text-center">
        <p className="text-base font-semibold text-[#3B241B]">{searching ? t.noMatchTitle : o.emptyTitle}</p>
        <p className="mt-1 text-sm text-[#7A6254]">{onlyGaps ? o.noGapsBody : searching ? o.noMatchBody : o.emptyBody}</p>
        {searching ? null : (
          <Link
            to="/provider/clients"
            className="mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-[#3B241B]"
            style={{ backgroundColor: COLORS.coral }}
          >
            <FileUp className="h-4 w-4" />
            {o.import}
          </Link>
        )}
      </div>
    );
  }
  return (
    <>
      <ul aria-label={t.tabs.own.title} className="divide-y divide-[#FFF1E2]">
        {patients.map((p) => (
          <li key={p.id}>
            <Link
              to={`/provider/patients/${p.id}`}
              className="flex items-center gap-3 px-5 py-4 hover:bg-[#FFFBF6]"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 font-semibold text-[#3B241B]">
                  {p.name}
                  {p.deceased_on ? <span className={`${CHIP} bg-[#EFEAE6] text-[#7A6254]`}>{o.deceased}</span> : null}
                  {p.pet_id ? <span className={`${CHIP} bg-[#E7F4EC] text-[#1F7A4D]`}>{o.inApp}</span> : null}
                  {p.pet_id && isShared(p.pet_id) ? (
                    <span className={`${CHIP} bg-[#E7F4EC] text-[#1F7A4D]`}>{o.alsoShared}</span>
                  ) : null}
                  {/* What the old system never said. The record opens on the form that fills it in. */}
                  {p.missing?.length > 0 ? (
                    <span className={`${CHIP} bg-[#FFE3DE] text-[#B75D32]`}>
                      {`! ${fill(o.missing, { what: p.missing.map((key) => o.missingFields[key] ?? key).join(", ") })}`}
                    </span>
                  ) : null}
                </span>
                <span className="block text-sm text-[#7A6254]">
                  {[p.species_key ? labelFor("species", p.species_key, lang) : p.species, p.breed, p.client_name ?? o.noOwner]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="block text-sm text-[#7A6254]">
                  {p.last_visit ? fill(o.lastVisit, { date: formatDate(p.last_visit, lang) }) : o.noVisits}
                  {p.next_due && !p.deceased_on ? ` · ${fill(o.nextDue, { date: formatDate(p.next_due, lang) })}` : ""}
                </span>
                {p.next_visit ? (
                  <span className="block text-sm font-semibold text-[#1F7A4D]">
                    {fill(t.nextBooking, { date: formatDateTime(p.next_visit, lang, { timeZone: PANEL_TIME_ZONE }) })}
                  </span>
                ) : null}
              </span>
              <span className="flex flex-shrink-0 items-center gap-1 text-sm font-bold text-[#B75D32]">
                <span className="hidden md:inline">{t.openRecord}</span>
                <ChevronRight className="h-4 w-4" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {list.hasNextPage ? (
        <button
          type="button"
          disabled={list.isFetchingNextPage}
          onClick={() => list.fetchNextPage()}
          className="w-full border-t border-[#FFF1E2] px-4 py-3 text-sm font-semibold text-[#B75D32] underline disabled:opacity-50"
        >
          {o.more}
        </button>
      ) : null}
    </>
  );
}
