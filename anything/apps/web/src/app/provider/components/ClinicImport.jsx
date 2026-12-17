import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  isBusy,
  useCommitImports,
  useDiscardImport,
  useDoubtedRows,
  useFailedRows,
  useFixCell,
  useImports,
  useMapImport,
  useSettleRow,
  useUndoImport,
  useUploadFiles,
} from "../hooks/useClinicClients";
import { clearLeft, dropUpload, useImportUploads } from "../store/importUploads";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatNumber, plural, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { CARD, PRIMARY, QUIET } from "../lib/panelStyles";
import { COLORS } from "../lib/colors";
import { labelFor } from "@/lib/medical/taxonomy";

// Bringing the files of another system (/provider/clients): drop them, see what was understood, and only then save it. The
// server reads and saves them on its own, so this screen only shows where each file is.

// Which column is which. The ones we could not place are in view; the rest are one tap away.
function Columns({ mapping, busy, onChange, t }) {
  const c = t.importer.columns;
  const headers = Object.keys(mapping);
  const [missing] = useState(() => headers.filter((header) => !mapping[header]));
  const row = (header) => (
    <label key={header} className="mt-2 flex flex-wrap items-center gap-2">
      <span className="min-w-[160px] font-semibold">{header}</span>
      <select
        value={mapping[header] ?? ""}
        disabled={busy}
        onChange={(event) => {
          const field = event.target.value || null;
          // One column per field: the column that had it goes back to "don't import".
          const freed = headers.filter((other) => field && other !== header && mapping[other] === field);
          onChange({ ...mapping, ...Object.fromEntries(freed.map((other) => [other, null])), [header]: field });
        }}
        className="rounded-xl border border-[#FFD9B3] bg-white px-2 py-2 text-base"
      >
        <option value="">{c.ignore}</option>
        {Object.entries(c.groups).map(([group, { label, ...fields }]) => (
          <optgroup key={group} label={label}>
            {Object.entries(fields).map(([field, name]) => (
              <option key={field} value={`${group}.${field}`}>
                {name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
  return (
    <>
      {missing.length > 0 ? (
        <div className="mt-3 rounded-xl bg-[#FFF1E2] p-3">
          <p className="font-semibold">{c.title}</p>
          {missing.map(row)}
        </div>
      ) : null}
      <details className="mt-3">
        <summary className="cursor-pointer font-semibold">{c.all}</summary>
        {headers.filter((header) => !missing.includes(header)).map(row)}
      </details>
    </>
  );
}

// The rows that could not be saved. "Which Coco?" is a question only the clinic can answer, so it is asked here —
// once for the whole screen, not once per row: the vet marks every answer and presses save a single time, and nothing
// is written until they do, so an answer can be changed as often as they like before that.
function FailedRows({ providerId, importId, t, lang }) {
  const f = t.importer.failedRows;
  const list = useFailedRows(providerId, importId);
  const settle = useSettleRow(providerId, importId);
  const [picked, setPicked] = useState({}); // row id -> the answer, until it is saved
  const rows = list.data?.rows ?? [];
  if (rows.length === 0) return null;
  const dayOf = (day) => formatDate(day, lang);
  const answers = Object.entries(picked).map(([row_id, choice]) => ({ row_id: Number(row_id), ...choice }));
  const sameAs = (row, choice) => JSON.stringify(picked[row.id] ?? null) === JSON.stringify(choice);
  const onSave = () =>
    settle.mutate(
      { answers },
      {
        onSuccess: ({ saved, left }) => {
          setPicked({});
          toast.success(left > 0 ? fill(f.savedSome, { saved, left }) : plural(f.savedAll, saved, lang));
        },
        onError: () => toast.error(f.failed),
      },
    );
  const option = (key, label, row, choice) => (
    <button
      key={key}
      type="button"
      aria-pressed={sameAs(row, choice)}
      disabled={settle.isPending}
      // The answer marked is the one that saves: it has to look chosen, not merely pressed a moment ago.
      onClick={() => setPicked((now) => ({ ...now, [row.id]: choice }))}
      className={`rounded-xl border px-3 py-2 font-semibold disabled:opacity-50 ${
        sameAs(row, choice) ? "border-[#FF6F61] bg-[#FFE3DE]" : "border-[#FFD9B3] bg-white"
      }`}
    >
      {label}
    </button>
  );
  return (
    <div className="mt-2 rounded-xl bg-[#FFF1E2] p-3 text-sm text-[#3B241B]">
      <h3 className="font-bold">{f.title}</h3>
      <ul className="divide-y divide-[#FFD9B3]">
        {rows.map((row) => (
          <li key={row.id} className="py-3">
            <p className="font-semibold">
              {[
                fill(row.sheet ? f.sheetRow : f.row, { sheet: row.sheet, row: row.row }),
                row.client,
                row.patient,
                row.date && dayOf(row.date),
                row.what,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <p>{f.reasons[row.reason] ?? f.reasons.row_failed}</p>
            {row.patients.length + row.clients.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span>
                  {/* The question names the pet and the day, because that is what tells two namesakes apart. */}
                  {row.clients.length > 0
                    ? f.whichClient
                    : row.patient && row.date
                      ? fill(f.whichPatient, { patient: row.patient, date: dayOf(row.date) })
                      : f.which}
                </span>
                {row.patients.map((p) =>
                  option(
                    p.id,
                    [
                      p.name,
                      p.species_key && labelFor("species", p.species_key, lang),
                      p.birth_date ? fill(f.born, { date: dayOf(p.birth_date) }) : f.noBirth,
                      p.deceased ? f.deceased : null,
                    ]
                      .filter(Boolean)
                      .join(", "),
                    row,
                    { patient_id: p.id },
                  ),
                )}
                {row.clients.map((c) =>
                  option(c.id, [c.name, c.doc_number, c.email ?? c.phone].filter(Boolean).join(", "), row, { client_id: c.id }),
                )}
                {option("new", row.clients.length > 0 ? f.newClient : f.newPatient, row, { is_new: true })}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {answers.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" className={PRIMARY} disabled={settle.isPending} onClick={onSave}>
            {plural(f.saveAnswers, answers.length, lang)}
          </button>
          <button type="button" className={QUIET} disabled={settle.isPending} onClick={() => setPicked({})}>
            {f.clearAnswers}
          </button>
        </div>
      ) : null}
      {list.data.total > rows.length ? <p className="mt-2">{fill(f.more, { count: list.data.total - rows.length })}</p> : null}
    </div>
  );
}

const Working = ({ children }) => (
  <p role="status" className="flex items-center gap-2 py-1 text-sm text-[#3B241B]">
    <Loader2 className="h-4 w-4 shrink-0 animate-spin" style={{ color: COLORS.coral }} />
    <span>{children}</span>
  </p>
);

/** How far a file is, in one line. The same words on every page of the panel. */
function progressOf(one, i, lang) {
  if (one.status === "parsing") return fill(i.reading, { file: one.filename });
  const number = (n) => formatNumber(n, lang);
  const done = one.row_count - (one.counts?.remaining ?? one.row_count);
  return fill(i.saving, { file: one.filename, done: number(done), total: number(one.row_count) });
}

// The files already saved, for as long as they can be undone.
function PastImports({ providerId, imports, onSave, t, lang }) {
  const i = t.importer;
  const undo = useUndoImport(providerId);
  if (imports.length === 0) return null;
  const onUndo = (one) => {
    if (!window.confirm(fill(i.undoSure, { file: one.filename }))) return;
    undo.mutate(one.id, {
      onSuccess: () => toast.success(i.undone),
      onError: (e) => toast.error(serverErrorMessage(e, lang, i.undoFailed, clientsCopy)),
    });
  };
  return (
    <details className="mt-4 text-sm text-[#3B241B]" open={imports.some((one) => one.left_out > 0 || one.status === "failed")}>
      <summary className="cursor-pointer font-semibold">{`${i.past.title} (${imports.length})`}</summary>
      <ul className="divide-y divide-[#FFF1E2]">
        {imports.map((one) => (
          <li key={one.id} className="py-3">
            <div className="flex flex-wrap items-center gap-x-3">
              <span className="font-semibold">{one.filename}</span>
              <span className="text-[#7A6254]">
                {[
                  formatDate(one.created_at, lang, { timeZone: PANEL_TIME_ZONE }),
                  // i18n-ok: keys of the copy and of the totals
                  ...["clients", "patients", "visits", "treatments", "appointments"].map((key) =>
                    one.counts?.written?.[key] > 0 ? plural(i[key], one.counts.written[key], lang) : null,
                  ),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {one.error === "save_stopped" ? (
                <>
                  <span className="font-semibold">{i.past.stopped}</span>
                  <button type="button" className={QUIET} onClick={() => onSave([one])}>
                    {i.past.resume}
                  </button>
                </>
              ) : null}
              <button type="button" className={QUIET} onClick={() => onUndo(one)} disabled={undo.isPending}>
                {i.undo}
              </button>
            </div>
            {one.left_out > 0 ? <FailedRows providerId={providerId} importId={one.id} t={t} lang={lang} /> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

// The rows behind "6 cosas para revisar en 4 filas". A number alone leaves a vet looking for the rows in their own
// file, so the rows are here, with the cells the file wrote, and a cell can be corrected where it is being read.
function DoubtedRows({ providerId, importId, busy, t, lang }) {
  const d = t.importer.doubts;
  const i = t.importer;
  const [open, setOpen] = useState(false);
  const list = useDoubtedRows(providerId, importId, open);
  const fix = useFixCell(providerId, importId);
  const [editing, setEditing] = useState(null); // { rowId, header, value }
  const rows = list.data?.rows ?? [];
  const onSave = () =>
    fix.mutate(
      { rowId: editing.rowId, raw: { [editing.header]: editing.value } },
      {
        onSuccess: () => {
          setEditing(null);
          toast.success(d.fixed);
        },
        onError: (e) => toast.error(serverErrorMessage(e, lang, d.fixFailed, clientsCopy)),
      },
    );
  return (
    <div className="mt-2">
      <button type="button" className={`${QUIET} -ml-3`} onClick={() => setOpen((now) => !now)}>
        {open ? d.hide : d.show}
      </button>
      {open && list.isPending ? <Working>{d.loading}</Working> : null}
      {open && rows.length > 0 ? (
        <ul className="divide-y divide-[#FFD9B3] rounded-xl bg-white/60 px-3">
          {rows.map((row) => (
            <li key={row.id} className="py-3">
              <p className="font-semibold">
                {fill(row.sheet ? t.importer.failedRows.sheetRow : t.importer.failedRows.row, { sheet: row.sheet, row: row.row })}
              </p>
              <ul className="list-disc pl-5">
                {row.issues.map((issue, n) => (
                  <li key={`${issue.code}-${n}`}>{i.issues[issue.code] ?? d.somethingElse}</li>
                ))}
                {row.empty ? <li>{d.empty}</li> : null}
              </ul>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {Object.entries(row.cells).map(([header, value]) =>
                  editing && editing.rowId === row.id && editing.header === header ? (
                    <span key={header} className="flex items-center gap-2">
                      <label className="font-semibold">{`${header}: `}</label>
                      <input
                        autoFocus
                        value={editing.value}
                        disabled={fix.isPending}
                        onChange={(event) => setEditing({ ...editing, value: event.target.value })}
                        onKeyDown={(event) => event.key === "Enter" && onSave()}
                        className="rounded-xl border border-[#FFD9B3] px-2 py-1 text-base"
                      />
                      <button type="button" className={QUIET} disabled={fix.isPending} onClick={onSave}>
                        {d.saveCell}
                      </button>
                      <button type="button" className={QUIET} disabled={fix.isPending} onClick={() => setEditing(null)}>
                        {d.cancel}
                      </button>
                    </span>
                  ) : (
                    <button
                      key={header}
                      type="button"
                      disabled={busy || fix.isPending}
                      aria-label={fill(d.editCell, { header })}
                      onClick={() => setEditing({ rowId: row.id, header, value })}
                      className="text-left underline decoration-dotted underline-offset-4"
                    >
                      <span className="font-semibold">{`${header}: `}</span>
                      <span>{value || d.blank}</span>
                    </button>
                  ),
                )}
              </div>
            </li>
          ))}
          {list.data.total > rows.length ? <li className="py-2">{fill(d.more, { count: list.data.total - rows.length })}</li> : null}
        </ul>
      ) : null}
      {open && !list.isPending && rows.length === 0 ? <p>{d.none}</p> : null}
    </div>
  );
}

const nothingHappened = ({ visits, treatments, upcoming, past }) => !visits && !treatments && !upcoming && !past;

// One file that was read and waits for a yes: what is in it, and what we doubted. Nothing of it is saved.
function Preview({ providerId, one, open, onDiscard, busy, t, lang }) {
  const i = t.importer;
  const remap = useMapImport(providerId);
  const found = one.counts ?? {};
  const things = Object.entries(found.issues ?? {}).filter(([code]) => i.issues[code]);
  // The server leaves a column it has no idea about out of the mapping; here every column can be placed.
  const columns = { ...Object.fromEntries((one.unmapped ?? []).map((header) => [header, null])), ...one.mapping };
  const onMap = (mapping) =>
    remap.mutate(
      { importId: one.id, mapping },
      { onError: (e) => toast.error(serverErrorMessage(e, lang, i.columns.failed, clientsCopy)) },
    );
  // i18n-ok: keys of the copy and of the summary
  const parts = ["clients", "patients", "visits", "treatments", "upcoming", "past", "alerts"]
    .filter((key) => found[key] > 0)
    .map((key) => [key, plural(key === "past" ? i.pastAppointments : i[key], found[key], lang)]);
  return (
    <li className="py-3">
      <details open={open}>
        <summary className="cursor-pointer">
          <span className="font-bold">{one.filename}</span>
          <span className="text-[#7A6254]">{` · ${plural(i.rows, found.rows ?? one.row_count, lang)}`}</span>
        </summary>
        <ul className="my-2 list-disc pl-5">
          {parts.map(([key, words]) => (
            <li key={key}>{words}</li>
          ))}
        </ul>
        {nothingHappened(found) ? <p className="font-semibold">{i.noHistory}</p> : null}
        <Columns mapping={columns} busy={remap.isPending || busy} onChange={onMap} t={t} />
        {things.length > 0 ? (
          <div className="mt-3">
            <p className="font-semibold">
              {fill(i.toCheck, {
                things: plural(i.things, things.reduce((n, [, count]) => n + count, 0), lang),
                rows: plural(i.rows, found.flagged + (found.empty ?? 0), lang),
              })}
            </p>
            <ul className="list-disc pl-5">
              {things.map(([code, count]) => (
                <li key={code}>{`${i.issues[code]} (${count})`}</li>
              ))}
            </ul>
            <DoubtedRows providerId={providerId} importId={one.id} busy={busy} t={t} lang={lang} />
          </div>
        ) : null}
        {found.skipped_sheets?.length > 0 ? (
          <p className="mt-3 font-semibold">{fill(i.skippedSheets, { names: found.skipped_sheets.join(", ") })}</p>
        ) : null}
        <button type="button" className={`${QUIET} -ml-3 mt-1`} disabled={busy} onClick={() => onDiscard(one)}>
          {i.discard}
        </button>
      </details>
    </li>
  );
}

/** Files we could not read, or had already: what happened with each, until the vet puts them away. */
function Notices({ list, onClose, t, lang }) {
  const i = t.importer;
  if (list.length === 0) return null;
  const number = (n = 0) => formatNumber(n, lang);
  return (
    <div className="mt-3 rounded-xl bg-[#FFF1E2] p-3 text-sm text-[#3B241B]">
      <ul className="space-y-1">
        {list.map(({ id, filename, error, counts }) => (
          <li key={id}>
            <strong>{filename}</strong>
            {`: ${fill(i.unread[error] ?? i.unread.file_unreadable, {
              name: counts?.same_as && counts.same_as !== filename ? ` (${counts.same_as})` : "",
              saved: number(counts?.saved),
              rows: number(counts?.rows),
            })}`}
          </li>
        ))}
      </ul>
      <button type="button" className={`${QUIET} -ml-3`} onClick={() => list.forEach(onClose)}>
        {i.gotIt}
      </button>
    </div>
  );
}

function Uploads({ uploads, onRetry, t, lang }) {
  const i = t.importer;
  if (uploads.length === 0) return null;
  const waiting = uploads.filter(({ error }) => !error);
  return (
    <div className="mt-3 text-sm text-[#3B241B]">
      {waiting.map(({ id, file }) => (
        <Working key={id}>{fill(i.uploading, { file: file.name })}</Working>
      ))}
      {waiting.length > 0 ? <p className="font-semibold">{i.keepOpen}</p> : null}
      {uploads
        .filter(({ error }) => error)
        .map(({ id, file, error }) => (
          <p key={id} className="flex flex-wrap items-center gap-x-3">
            <span>
              <strong>{file.name}</strong>
              {`: ${serverErrorMessage(error, lang, i.uploadFailed, clientsCopy)}`}
            </span>
            <button type="button" className={QUIET} onClick={() => onRetry(id)}>
              {i.retry}
            </button>
            <button type="button" className={QUIET} onClick={() => dropUpload(id)}>
              {i.discard}
            </button>
          </p>
        ))}
    </div>
  );
}

function LeftOut({ files, t, lang }) {
  const i = t.importer;
  const shown = files.slice(0, 20);
  return (
    <div className="mt-3 rounded-xl bg-[#FFF1E2] p-3 text-sm text-[#3B241B]">
      <p className="font-semibold">{plural(i.left.title, files.length, lang)}</p>
      <ul className="list-disc pl-5">
        {shown.map(({ name, why }, n) => (
          <li key={`${name}-${n}`}>{`${name}: ${i.left[why]}`}</li>
        ))}
      </ul>
      {files.length > shown.length ? <p>{fill(i.left.more, { count: files.length - shown.length })}</p> : null}
      <button type="button" className={`${QUIET} -ml-3`} onClick={clearLeft}>
        {i.gotIt}
      </button>
    </div>
  );
}

export default function ClinicImport({ providerId }) {
  const { t, lang } = useProviderCopy(clientsCopy);
  const i = t.importer;
  const input = useRef(null);
  const [over, setOver] = useState(false);
  const files = useUploadFiles(providerId);
  const uploads = useImportUploads((state) => state.uploads).filter((one) => one.providerId === providerId);
  const left = useImportUploads((state) => state.left);
  const imports = useImports(providerId).data ?? [];
  const commit = useCommitImports(providerId);
  const discard = useDiscardImport(providerId);

  // Dropped anywhere on the page. Without this, a file dropped beside the box opens in the tab and the page is gone.
  const add = useRef(null);
  add.current = files.add;
  useEffect(() => {
    const hasFiles = (event) => event.dataTransfer?.types?.includes("Files"); // i18n-ok: DataTransfer type
    const onOver = (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(true);
    };
    const onLeave = (event) => !event.relatedTarget && setOver(false);
    const onDrop = (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(false);
      add.current([...event.dataTransfer.files]);
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  const failed = (e) => toast.error(serverErrorMessage(e, lang, i.failed, clientsCopy));
  const onSave = (list) => commit.mutate(list, { onError: failed });
  const onDiscard = (one) => discard.mutate(one.id, { onError: failed });
  const working = imports.filter(isBusy);
  const waiting = imports.filter((one) => one.status === "review").sort((x, y) => x.rank - y.rank || x.id - y.id);
  const notices = imports.filter((one) => one.status === "failed" && !one.parsed_at);
  const past = imports.filter((one) => one.status === "committed" || (one.status === "failed" && one.parsed_at));
  return (
    <section className={`${CARD} mb-5 p-4 [overflow-wrap:anywhere]`}>
      <input
        ref={input}
        type="file"
        multiple
        accept=".csv,.xlsx,.xls,.zip,text/csv"
        className="hidden"
        data-testid="import-file"
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          event.target.value = "";
          if (chosen.length > 0) files.add(chosen);
        }}
      />
      <div
        className={`flex flex-wrap items-center gap-3 rounded-xl border-2 border-dashed p-4 ${
          over ? "border-[#FF6F61] bg-[#FFF1E2]" : "border-[#FFD9B3]"
        }`}
      >
        <button type="button" className={PRIMARY} onClick={() => input.current?.click()}>
          <FileUp className="h-4 w-4" />
          {i.button}
        </button>
        <span className="text-sm text-[#7A6254]">{i.hint}</span>
      </div>
      {left?.providerId === providerId ? <LeftOut files={left.files} t={t} lang={lang} /> : null}
      <Uploads uploads={uploads} onRetry={files.retry} t={t} lang={lang} />
      {working.length > 0 ? (
        <div className="mt-3">
          {working.map((one) => (
            <Working key={one.id}>{progressOf(one, i, lang)}</Working>
          ))}
          <p className="text-sm font-semibold text-[#3B241B]">{i.goOn}</p>
        </div>
      ) : null}
      <Notices list={notices} onClose={onDiscard} t={t} lang={lang} />
      {waiting.length > 0 ? (
        <div className="mt-4 text-sm text-[#3B241B]">
          <h2 className="text-base font-bold">{plural(i.found, waiting.length, lang)}</h2>
          <p className="text-[#7A6254]">{i.nothing}</p>
          <ul className="divide-y divide-[#FFF1E2]">
            {waiting.map((one) => (
              <Preview
                key={one.id}
                providerId={providerId}
                one={one}
                open={waiting.length === 1}
                busy={commit.isPending || discard.isPending}
                onDiscard={onDiscard}
                t={t}
                lang={lang}
              />
            ))}
          </ul>
          <button type="button" className={`${PRIMARY} mt-2`} disabled={commit.isPending} onClick={() => onSave(waiting)}>
            {plural(i.confirm, waiting.length, lang)}
          </button>
        </div>
      ) : null}
      <PastImports providerId={providerId} imports={past} onSave={onSave} t={t} lang={lang} />
    </section>
  );
}
