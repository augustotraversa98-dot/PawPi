import { useEffect, useId, useState } from "react";
import { labelFor } from "@/lib/medical/taxonomy";
import { useClinicClients } from "../hooks/useClinicClients";
import { useClinicPatients } from "../hooks/useClinicRecords";
import findCopy from "../i18n/find";
import { fill, formatDate } from "../i18n/lib/format";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { FIELD, QUIET } from "../lib/panelStyles";

// Find one of the clinic's pets or clients and choose it: the same box wherever the answer is "this one".

const SHOWN = 8;

function useTyped(first) {
  const [text, setText] = useState(first);
  const [q, setQ] = useState(first.trim());
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  return [text, setText, q];
}

function Find({ label, text, onText, list, options, onPick, onClose, t }) {
  const id = useId();
  return (
    <div className="rounded-xl border border-[#FFD9B3] bg-white p-3 text-sm text-[#3B241B]">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input id={id} type="search" autoFocus value={text} onChange={(event) => onText(event.target.value)} placeholder={t.hint} className={FIELD} />
      {list.isSuccess && options.length === 0 ? <p className="mt-2 text-[#7A6254]">{t.none}</p> : null}
      <ul className="mt-2">
        {options.slice(0, SHOWN).map((one) => (
          <li key={one.id}>
            <button type="button" onClick={() => onPick(one)} className="w-full rounded-lg px-2 py-2 text-left hover:bg-[#FFF1E2]">
              {one.label}
            </button>
          </li>
        ))}
      </ul>
      {options.length > SHOWN || list.hasNextPage ? <p className="text-[#7A6254]">{t.more}</p> : null}
      <button type="button" className={`${QUIET} -ml-3`} onClick={onClose}>
        {t.close}
      </button>
    </div>
  );
}

/** `first` is what it looks for before anything is typed; `not` a pet that cannot be the answer. */
export function FindPatient({ providerId, label, first = "", not, onPick, onClose }) {
  const { t, lang } = useProviderCopy(findCopy);
  const [text, setText, q] = useTyped(first);
  const list = useClinicPatients(providerId, q, "name");
  const options = (list.data?.pages ?? [])
    .flatMap((page) => page.patients)
    .filter((p) => p.id !== not)
    .map((p) => ({
      id: p.id,
      label: [
        p.name,
        p.species_key && labelFor("species", p.species_key, lang),
        p.breed,
        p.birth_date && fill(t.born, { date: formatDate(p.birth_date, lang) }),
        p.deceased_on && t.died,
        p.client_name ?? t.noOwner,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  return <Find label={label} text={text} onText={setText} list={list} options={options} onPick={onPick} onClose={onClose} t={t} />;
}

export function FindClient({ providerId, label, onPick, onClose }) {
  const { t } = useProviderCopy(findCopy);
  const [text, setText, q] = useTyped("");
  const list = useClinicClients(providerId, q);
  const options = (list.data?.pages ?? [])
    .flatMap((page) => page.clients)
    .map((c) => ({ id: c.id, name: c.name, label: [c.name, c.doc_number, c.email ?? c.phone].filter(Boolean).join(" · ") }));
  return <Find label={label} text={text} onText={setText} list={list} options={options} onPick={onPick} onClose={onClose} t={t} />;
}
