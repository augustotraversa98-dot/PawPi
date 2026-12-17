import { useState } from "react";
import { toast } from "sonner";
import { labelFor } from "@/lib/medical/taxonomy";
import { useDoubts, useFailedRows, useFixRows, useSettleRows } from "../hooks/useClinicClients";
import clientsCopy from "../i18n/clients";
import { fill, formatDate, plural } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { FIELD, LINK, PRIMARY } from "../lib/panelStyles";
import { FindPatient } from "./Find";

// The rows of an imported file that need a person: the ones we doubted, to correct before saving, and the ones that
// could not be saved, to answer after. Either way everything is answered first and saved once.

const rowName = (row, t) =>
  fill(row.sheet ? t.importer.failedRows.sheetRow : t.importer.failedRows.row, { sheet: row.sheet, row: row.row });

/** The rows with one kind of doubt, each with the cell to correct. Asked for when the vet opens them. */
export function Doubts({ providerId, importId, code, count, busy, t, lang }) {
  const d = t.importer.doubts;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState({}); // "<first row>|<column>" -> what the vet wrote
  const list = useDoubts(providerId, importId, code, open);
  const fix = useFixRows(providerId, importId);
  const { groups = [], total = 0, suggested = 0 } = list.data ?? {};
  const keyOf = (group, header) => `${group.ids[0]}|${header}`;
  const fixes = groups.flatMap((group) => {
    const cells = group.cells
      .map(({ header, written }) => [header, typed[keyOf(group, header)], written])
      .filter(([, value, written]) => value !== undefined && value !== written);
    return cells.length > 0 ? [{ ids: group.ids, cells: Object.fromEntries(cells) }] : [];
  });
  const send = (body) =>
    fix.mutate(body, {
      onSuccess: () => {
        setTyped({});
        toast.success(d.saved);
      },
      onError: (e) => toast.error(serverErrorMessage(e, lang, d.failed, clientsCopy)),
    });
  const disabled = busy || fix.isPending;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer py-1">{`${t.importer.issues[code]} (${count})`}</summary>
      <div className="my-2 rounded-xl bg-[#FFF1E2] p-3">
        {list.isLoading ? <p role="status">{t.loading}</p> : null}
        {list.isError ? (
          <button type="button" className={LINK} onClick={() => list.refetch()}>
            {`${t.loadError}. ${t.tryAgain}`}
          </button>
        ) : null}
        {suggested > 0 ? (
          <button type="button" className={`${PRIMARY} mb-2`} disabled={disabled} onClick={() => send({ accept: code })}>
            {plural(d.acceptAll, suggested, lang)}
          </button>
        ) : null}
        <ul className="divide-y divide-[#FFD9B3]">
          {groups.map((group) => (
            <li key={group.ids[0]} className="py-2">
              <p className="font-semibold">
                {[rowName(group, t), group.client, group.patient].filter(Boolean).join(" · ")}
                {group.ids.length > 1 ? ` ${plural(d.alsoIn, group.ids.length - 1, lang)}` : ""}
              </p>
              {group.cells.length === 0 && group.written ? <p>{group.written}</p> : null}
              {group.read ? <p>{fill(d.readAs, { date: formatDate(group.read, lang) })}</p> : null}
              {group.cells.map(({ header, written }, n) => {
                const key = keyOf(group, header);
                const write = (value) => setTyped((now) => ({ ...now, [key]: value }));
                return (
                  <div key={header} className="mt-1 flex flex-wrap items-end gap-x-3 gap-y-1">
                    <label className="min-w-[200px] flex-1">
                      {header}
                      <input
                        value={typed[key] ?? written}
                        disabled={disabled}
                        onChange={(event) => write(event.target.value)}
                        className={FIELD}
                      />
                    </label>
                    {n === 0 && group.suggestion && typed[key] !== group.suggestion ? (
                      <button type="button" className={`${LINK} py-2.5`} disabled={disabled} onClick={() => write(group.suggestion)}>
                        {fill(d.use, { word: group.suggestion })}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </li>
          ))}
        </ul>
        {total > groups.length ? <p>{fill(d.more, { count: total - groups.length })}</p> : null}
        {fixes.length > 0 ? (
          <button type="button" className={`${PRIMARY} mt-2`} disabled={disabled} onClick={() => send({ fixes })}>
            {fix.isPending ? d.saving : plural(d.save, fixes.length, lang)}
          </button>
        ) : null}
      </div>
    </details>
  );
}

const ASKED = ["two_patients_match", "two_clients_match", "patient_not_found", "client_not_found"]; // i18n-ok: codes

/** The rows that could not be saved. "Which Coco?" is a question only the clinic can answer, so it is asked here. */
export function FailedRows({ providerId, importId, t, lang }) {
  const f = t.importer.failedRows;
  const list = useFailedRows(providerId, importId);
  const settle = useSettleRows(providerId, importId);
  const [answers, setAnswers] = useState({}); // row id -> { key, patient_id | client_id | is_new }
  const [found, setFound] = useState({}); // row id -> the pet chosen from the whole list
  const [finding, setFinding] = useState(null);
  const rows = list.data?.rows ?? [];
  if (rows.length === 0) return null;
  const dayOf = (day) => formatDate(day, lang);
  // When only one of them was alive that day, it is already marked: the vet confirms it or changes it.
  const answerOf = (row) => answers[row.id] ?? (row.likely ? { key: `p${row.likely}`, patient_id: row.likely } : null);
  const answered = rows.filter((row) => ASKED.includes(row.reason) && answerOf(row));
  const onSave = () =>
    settle.mutate(
      { answers: answered.map((row) => ({ row_id: row.id, ...answerOf(row), key: undefined })) },
      {
        onSuccess: ({ saved, failed }) => {
          setAnswers({});
          if (failed.length > 0) toast.error(plural(f.someFailed, failed.length, lang));
          else toast.success(plural(f.saved, saved, lang));
        },
        onError: () => toast.error(f.failed),
      },
    );
  const option = (row, key, label, choice) => (
    <label key={key} className="flex items-center gap-2 py-1">
      <input
        type="radio"
        name={`row-${row.id}`}
        checked={answerOf(row)?.key === key}
        disabled={settle.isPending}
        onChange={() => setAnswers((now) => ({ ...now, [row.id]: { key, ...choice } }))}
        className="h-5 w-5 accent-[#FF6F61]"
      />
      {label}
    </label>
  );
  return (
    <div className="mt-2 rounded-xl bg-[#FFF1E2] p-3 text-sm text-[#3B241B]">
      <h3 className="font-bold">{f.title}</h3>
      <ul className="divide-y divide-[#FFD9B3]">
        {rows.map((row) => (
          <li key={row.id} className="py-3">
            <p className="font-semibold">
              {[rowName(row, t), row.client, row.patient, row.date && dayOf(row.date), row.what].filter(Boolean).join(" · ")}
            </p>
            <p>{row.likely ? f.likely : f.reasons[row.reason] ?? f.reasons.row_failed}</p>
            {ASKED.includes(row.reason) ? (
              <fieldset className="mt-1">
                <legend>{f.which}</legend>
                {row.patients.map((p) =>
                  option(
                    row,
                    `p${p.id}`,
                    [
                      p.name,
                      p.species_key && labelFor("species", p.species_key, lang),
                      p.birth_date ? fill(f.born, { date: dayOf(p.birth_date) }) : f.noBirth,
                      p.deceased ? f.deceased : null,
                    ]
                      .filter(Boolean)
                      .join(", "),
                    { patient_id: p.id },
                  ),
                )}
                {row.clients.map((c) =>
                  option(row, `c${c.id}`, [c.name, c.doc_number, c.email ?? c.phone].filter(Boolean).join(", "), { client_id: c.id }),
                )}
                {found[row.id] ? option(row, `p${found[row.id].id}`, found[row.id].label, { patient_id: found[row.id].id }) : null}
                {row.patient ? option(row, "new", row.clients.length > 0 ? f.newClient : f.newPet, { is_new: true }) : null}
                {finding === row.id ? (
                  <FindPatient
                    providerId={providerId}
                    label={f.find}
                    first={row.client ?? ""}
                    onClose={() => setFinding(null)}
                    onPick={(one) => {
                      if (!row.patients.some((p) => p.id === one.id)) setFound((now) => ({ ...now, [row.id]: one }));
                      setAnswers((now) => ({ ...now, [row.id]: { key: `p${one.id}`, patient_id: one.id } }));
                      setFinding(null);
                    }}
                  />
                ) : (
                  <button type="button" className={`${LINK} py-1`} onClick={() => setFinding(row.id)}>
                    {f.other}
                  </button>
                )}
              </fieldset>
            ) : null}
          </li>
        ))}
      </ul>
      {list.data.total > rows.length ? <p>{fill(f.more, { count: list.data.total - rows.length })}</p> : null}
      {rows.some((row) => ASKED.includes(row.reason)) ? (
        <button type="button" className={PRIMARY} disabled={answered.length === 0 || settle.isPending} onClick={onSave}>
          {settle.isPending ? t.importer.doubts.saving : answered.length > 0 ? plural(f.save, answered.length, lang) : t.edit.save}
        </button>
      ) : null}
    </div>
  );
}
