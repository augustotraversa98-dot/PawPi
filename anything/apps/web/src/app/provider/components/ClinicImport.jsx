import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { FileUp, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  isBusy,
  useCommitImports,
  useDiscardImport,
  useImports,
  useMapImport,
  useUndoImport,
  useUploadFiles,
} from "../hooks/useClinicClients";
import { clearLeft, dropUpload, useImportUploads } from "../store/importUploads";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatNumber, plural, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { CARD, LINK, PRIMARY, QUIET } from "../lib/panelStyles";
import { COLORS } from "../lib/colors";
import { Doubts, FailedRows } from "./ImportRows";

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

/** The pets an undone file left here, by reason. */
function Kept({ kept, t, lang }) {
  const k = t.importer.kept;
  return (
    <div className="mt-2 rounded-xl bg-[#FFF1E2] p-3">
      <h3 className="font-bold">{plural(k.title, kept.total, lang)}</h3>
      {kept.groups.map(({ why, count, files, pets }) => (
        <details key={why} className="mt-1">
          <summary className="cursor-pointer">{plural(k[why], count, lang, { files: files.join(", ") })}</summary>
          <ul className="list-disc pl-5">
            {pets.map((one) => (
              <li key={one.id}>
                <Link to={`/provider/patients/${one.id}`} className={LINK}>
                  {[one.name, one.client].filter(Boolean).join(" · ")}
                </Link>
              </li>
            ))}
            {count > pets.length ? <li>{fill(t.importer.left.more, { count: count - pets.length })}</li> : null}
          </ul>
        </details>
      ))}
    </div>
  );
}

// The files already saved, for as long as they can be undone.
function PastImports({ providerId, imports, onSave, t, lang }) {
  const i = t.importer;
  const undo = useUndoImport(providerId);
  if (imports.length === 0) return null;
  const onUndo = (one) => {
    if (!window.confirm(fill(i.undoSure, { file: one.filename }))) return;
    undo.mutate(one.id, {
      onSuccess: ({ kept }) => toast.success(kept?.total > 0 ? plural(i.undoneKept, kept.total, lang) : i.undone),
      onError: (e) => toast.error(serverErrorMessage(e, lang, i.undoFailed, clientsCopy)),
    });
  };
  return (
    <details className="mt-4 text-sm text-[#3B241B]" open={imports.some((one) => one.left_out > 0 || one.status !== "committed")}>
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
                    one.status !== "undone" && one.counts?.written?.[key] > 0 ? plural(i[key], one.counts.written[key], lang) : null,
                  ),
                  one.status === "undone" ? i.past.undone : null,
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
              {one.status !== "undone" || one.counts.kept.groups.some(({ why }) => why !== "claimed") ? (
                <button type="button" className={QUIET} onClick={() => onUndo(one)} disabled={undo.isPending}>
                  {one.status === "undone" ? i.past.finish : i.undo}
                </button>
              ) : null}
            </div>
            {one.status === "undone" ? <Kept kept={one.counts.kept} t={t} lang={lang} /> : null}
            {one.left_out > 0 && one.status !== "undone" ? (
              <FailedRows providerId={providerId} importId={one.id} t={t} lang={lang} />
            ) : null}
          </li>
        ))}
      </ul>
    </details>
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
            <p className="text-[#7A6254]">{i.doubts.hint}</p>
            {things.map(([code, count]) =>
              code === "row_empty" ? (
                <p key={code}>{`${i.issues[code]} (${count})`}</p>
              ) : (
                <Doubts
                  key={code}
                  providerId={providerId}
                  importId={one.id}
                  code={code}
                  count={count}
                  busy={busy || remap.isPending}
                  t={t}
                  lang={lang}
                />
              ),
            )}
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
  // A file taken back stays only while some of its pets do, and not once it was brought again.
  const unfinished = (one) =>
    one.status === "undone" &&
    one.counts?.kept?.total > 0 &&
    !imports.some((other) => other.id > one.id && other.status !== "undone" && other.filename === one.filename);
  const past = imports.filter((one) => one.status === "committed" || (one.status === "failed" && one.parsed_at) || unfinished(one));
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
