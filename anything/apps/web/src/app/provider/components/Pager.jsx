import { ChevronLeft, ChevronRight } from "lucide-react";
import pagerCopy from "../i18n/pager";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatNumber } from "../i18n/lib/format";

export const PAGE_SIZES = [10, 20, 50, 100];
const ARROW = "rounded-lg border-2 border-[#FFD9B3] bg-white p-1.5 text-[#7A6254] disabled:opacity-40";

/** The foot of a long list: which rows these are, how many to see at a time, and the pages. `page` counts from 0. */
export default function Pager({ page, size, total, onPage, onSize }) {
  const { t, lang } = useProviderCopy(pagerCopy);
  const last = Math.max(0, Math.ceil(total / size) - 1);
  const n = (value) => formatNumber(value, lang);
  return (
    <nav
      aria-label={t.label}
      className="flex flex-wrap items-center justify-between gap-3 border-t border-[#FFF1E2] px-4 py-3 text-sm text-[#7A6254]"
    >
      <label className="flex items-center gap-2 font-semibold">
        {t.size}
        <select
          value={size}
          onChange={(event) => onSize(Number(event.target.value))}
          className="rounded-lg border-2 border-[#FFD9B3] bg-white px-2 py-1 text-[#3B241B]"
        >
          {PAGE_SIZES.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-center gap-2">
        <span role="status">{fill(t.rows, { from: n(page * size + 1), to: n(Math.min(total, (page + 1) * size)), total: n(total) })}</span>
        <button type="button" aria-label={t.previous} disabled={page === 0} onClick={() => onPage(page - 1)} className={ARROW}>
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button type="button" aria-label={t.next} disabled={page >= last} onClick={() => onPage(page + 1)} className={ARROW}>
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </nav>
  );
}
