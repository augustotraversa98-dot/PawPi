import { useEffect, useRef, useState } from "react";
import { Contact, FileUp, Loader2, Mail, Search } from "lucide-react";
import { toast } from "sonner";
import {
  useCancelInvite,
  useClinicClients,
  useCommitImport,
  useFailedRows,
  useImports,
  useInviteClient,
  useMapImport,
  useReadImport,
  useSettleRow,
  useUndoImport,
} from "../hooks/useClinicClients";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, plural, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { COLORS } from "../lib/colors";
import { labelFor } from "@/lib/medical/taxonomy";

const CARD = "rounded-2xl border border-[#FFD9B3] bg-white";
const PRIMARY =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF6F61] px-4 py-2.5 text-sm font-bold text-[#3B241B] disabled:opacity-50";
const QUIET = "rounded-xl px-3 py-2 text-sm font-semibold text-[#7A6254] underline disabled:opacity-50";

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

// The rows that could not be saved. "Which Coco?" is a question only the clinic can answer, so it is asked here.
function FailedRows({ providerId, importId, t, lang }) {
  const f = t.importer.failedRows;
  const list = useFailedRows(providerId, importId);
  const settle = useSettleRow(providerId, importId);
  const rows = list.data?.rows ?? [];
  if (rows.length === 0) return null;
  const dayOf = (day) => formatDate(day, lang);
  const choose = (choice) =>
    settle.mutate(choice, {
      onSuccess: () => toast.success(f.saved),
      onError: () => toast.error(f.failed),
    });
  const option = (key, label, choice) => (
    <button
      key={key}
      type="button"
      disabled={settle.isPending}
      onClick={() => choose(choice)}
      className="rounded-xl border border-[#FFD9B3] bg-white px-3 py-2 font-semibold disabled:opacity-50"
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
                <span>{f.which}</span>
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
                    { row_id: row.id, patient_id: p.id },
                  ),
                )}
                {row.clients.map((c) =>
                  option(c.id, [c.name, c.doc_number, c.email ?? c.phone].filter(Boolean).join(", "), { row_id: row.id, client_id: c.id }),
                )}
                {option("new", f.another, { row_id: row.id, is_new: true })}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {list.data.total > rows.length ? <p>{fill(f.more, { count: list.data.total - rows.length })}</p> : null}
    </div>
  );
}

// The files already brought, for as long as they can be undone: a question left open, or an import cut half way, has to
// still be there after the tab is closed.
function PastImports({ providerId, onContinue, t, lang }) {
  const i = t.importer;
  const imports = (useImports(providerId).data ?? []).filter((one) => ["committed", "committing", "failed"].includes(one.status)); // i18n-ok: stored values
  const undo = useUndoImport(providerId);
  if (imports.length === 0) return null;
  const onUndo = (one) => {
    if (!window.confirm(fill(i.undoSure, { file: one.filename }))) return;
    undo.mutate(one.id, {
      onSuccess: () => toast.success(i.undone),
      onError: (e) => toast.error(serverErrorMessage(e, lang, i.undoFailed, clientsCopy)),
    });
  };
  const open = imports.some((one) => one.left_out > 0 || one.status === "committing");
  return (
    <details className="mt-4 text-sm text-[#3B241B]" open={open}>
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
              {one.status === "committing" ? (
                <button type="button" className={QUIET} onClick={() => onContinue(one)}>
                  {i.past.resume}
                </button>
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

const nothingHappened = ({ visits, treatments, upcoming, past }) => !visits && !treatments && !upcoming && !past;

// Bringing the file of another system: choose it, see what was understood, and only then save it. It can be undone.
function ImportCard({ providerId, t, lang }) {
  const input = useRef(null);
  const [step, setStep] = useState(null); // uploading | reading | saving
  const [remaining, setRemaining] = useState(0);
  const [preview, setPreview] = useState(null); // what the file holds, not saved yet
  const read = useReadImport(providerId);
  const commit = useCommitImport(providerId);
  const remap = useMapImport(providerId);
  const i = t.importer;
  const failed = (error, fallback) => toast.error(serverErrorMessage(error, lang, fallback, clientsCopy));

  const onFile = (file) => {
    setPreview(null);
    read.mutate(
      { file, onStep: setStep },
      { onSuccess: setPreview, onError: (e) => failed(e, i.failed), onSettled: () => setStep(null) },
    );
  };
  const onMap = (mapping) =>
    remap.mutate(
      { importId: preview.import.id, mapping },
      {
        onSuccess: ({ summary }) => setPreview((now) => now && { ...now, mapping, summary }),
        onError: (e) => failed(e, i.columns.failed),
      },
    );
  const onSave = (id, rows) => {
    setRemaining(rows);
    setStep("saving");
    commit.mutate(
      { importId: id, onRemaining: setRemaining },
      {
        onSuccess: () => {
          setPreview(null);
          toast.success(i.done);
        },
        onError: (e) => failed(e, i.failed),
        onSettled: () => setStep(null),
      },
    );
  };

  // The server leaves a column it has no idea about out of the mapping; here every column can be placed.
  const columns = preview && { ...Object.fromEntries((preview.unmapped ?? []).map((header) => [header, null])), ...preview.mapping };
  return (
    <section className={`${CARD} mb-5 p-4`}>
      <input
        ref={input}
        type="file"
        accept=".csv,.xlsx,.xls,text/csv"
        className="hidden"
        data-testid="import-file"
        onChange={(event) => {
          const [file] = event.target.files ?? [];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      {step ? (
        <p role="status" className="flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
          <Loader2 className="h-4 w-4 animate-spin" style={{ color: COLORS.coral }} />
          {step === "saving" ? fill(i.saving, { count: remaining }) : i[step]}
        </p>
      ) : preview ? (
        <div className="text-sm text-[#3B241B]">
          <h2 className="text-base font-bold">{fill(i.found, { file: preview.import.filename })}</h2>
          <ul className="my-2 list-disc pl-5">
            {/* i18n-ok: keys of the copy and of the summary */}
            {["clients", "patients", "visits", "treatments", "upcoming", "past", "alerts"].map((key) =>
              preview.summary[key] > 0 ? <li key={key}>{plural(key === "past" ? i.pastAppointments : i[key], preview.summary[key], lang)}</li> : null,
            )}
          </ul>
          {nothingHappened(preview.summary) ? <p className="font-semibold">{i.noHistory}</p> : null}
          <Columns key={preview.import.id} mapping={columns} busy={remap.isPending} onChange={onMap} t={t} />
          {preview.summary.flagged > 0 ? (
            <div className="mt-3">
              <p className="font-semibold">{plural(i.flagged, preview.summary.flagged, lang)}</p>
              <ul className="list-disc pl-5">
                {Object.entries(preview.summary.issues ?? {}).map(([code, count]) =>
                  i.issues[code] ? <li key={code}>{`${i.issues[code]} (${count})`}</li> : null,
                )}
              </ul>
            </div>
          ) : null}
          {preview.skipped_sheets?.length > 0 ? (
            <p className="mt-3 font-semibold">{fill(i.skippedSheets, { names: preview.skipped_sheets.join(", ") })}</p>
          ) : null}
          <p className="mt-2 text-[#7A6254]">{i.nothing}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={PRIMARY} disabled={remap.isPending} onClick={() => onSave(preview.import.id, preview.summary.rows)}>
              {i.confirm}
            </button>
            <button type="button" className={QUIET} onClick={() => setPreview(null)}>
              {i.discard}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={PRIMARY} onClick={() => input.current?.click()}>
            <FileUp className="h-4 w-4" />
            {i.button}
          </button>
          <span className="text-sm text-[#7A6254]">{i.hint}</span>
        </div>
      )}
      {step || preview ? null : (
        <PastImports providerId={providerId} onContinue={(one) => onSave(one.id, one.counts?.remaining ?? one.row_count)} t={t} lang={lang} />
      )}
    </section>
  );
}

// Before an invitation goes out, a person looks at the pets it covers: it is the one check no rule can make.
function InviteDialog({ client, providerId, onClose, t, lang }) {
  const d = t.dialog;
  const [email, setEmail] = useState(client.email ?? "");
  const invite = useInviteClient(providerId);
  const pets = client.pets.filter((p) => !p.linked && !p.deceased);

  useEffect(() => {
    const onKey = (event) => event.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const onSend = (event) => {
    event.preventDefault();
    invite.mutate(
      { client, email: email.trim() },
      {
        onSuccess: (data) => {
          toast.success(fill(d.sent, { email: data.invite.email }));
          onClose();
        },
        onError: (error) => toast.error(serverErrorMessage(error, lang, d.failed, clientsCopy)),
      },
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3B241B]/40 p-4">
      <form
        role="dialog"
        aria-modal="true"
        aria-label={fill(d.title, { name: client.name })}
        onSubmit={onSend}
        className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 text-sm text-[#3B241B]"
      >
        <h2 className="text-lg font-bold">{fill(d.title, { name: client.name })}</h2>
        <label className="mt-3 block font-semibold">
          {d.emailLabel}
          <input
            type="email"
            required
            autoFocus={!client.email}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1 w-full rounded-xl border border-[#FFD9B3] px-3 py-2.5 text-base font-normal"
          />
        </label>
        <p className="mt-3">{d.intro}</p>
        <ul className="my-2 list-disc pl-5 font-semibold">
          {pets.map((pet) => (
            <li key={pet.id}>{pet.name}</li>
          ))}
        </ul>
        <p className={client.check_pets ? "rounded-xl bg-[#FFF1E2] p-3 font-semibold" : ""}>
          {client.check_pets ? `${d.nameOnly} ` : ""}
          {fill(d.check, { name: client.name })}
        </p>
        <p className="mt-2 text-[#7A6254]">{d.internal}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className={QUIET} onClick={onClose}>
            {d.close}
          </button>
          <button type="submit" className={PRIMARY} disabled={invite.isPending}>
            {invite.isPending ? d.sending : d.send}
          </button>
        </div>
      </form>
    </div>
  );
}

function ClientRow({ client, onInvite, onCancel, busy, t, lang }) {
  const invitable = client.pets.some((p) => !p.linked && !p.deceased);
  const state =
    client.state === "sent"
      ? fill(t.state.sent, { date: formatDate(client.sent_at, lang, { timeZone: PANEL_TIME_ZONE }) })
      : t.state[client.state];
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <div className="min-w-[200px] flex-1">
        <div className="font-semibold text-[#3B241B]">{client.name}</div>
        <div className="text-sm text-[#3B241B]">
          {client.pets.length === 0
            ? t.noPets
            : client.pets.map((p) => (p.linked ? `${p.name} (${t.inApp})` : p.name)).join(", ")}
        </div>
        <div className="text-xs text-[#7A6254]">{client.email || t.noEmail}</div>
      </div>
      {state ? <span className="text-xs font-semibold text-[#7A6254]">{state}</span> : null}
      {client.state === "sent" ? (
        <button type="button" className={QUIET} disabled={busy} onClick={onCancel}>
          {t.cancel}
        </button>
      ) : null}
      {invitable ? (
        <button type="button" className={PRIMARY} onClick={onInvite}>
          <Mail className="h-4 w-4" />
          {client.state === "none" || client.state === "joined" ? t.invite : t.inviteAgain}
        </button>
      ) : null}
    </li>
  );
}

export default function ProviderClients({ providerId, initialQuery = "" }) {
  const { t, lang } = useProviderCopy(clientsCopy);
  const [typed, setTyped] = useState(initialQuery);
  const [q, setQ] = useState(initialQuery.trim());
  const [inviting, setInviting] = useState(null);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  const list = useClinicClients(providerId, q);
  const cancel = useCancelInvite(providerId);
  const clients = list.data?.pages.flatMap((page) => page.clients) ?? [];
  const unavailable = list.error?.status === 503;

  const onCancel = (client) => {
    if (!window.confirm(fill(t.cancelSure, { name: client.name }))) return;
    cancel.mutate(client.id, {
      onSuccess: () => toast.success(t.cancelled),
      onError: (error) => toast.error(serverErrorMessage(error, lang, t.cancelFailed, clientsCopy)),
    });
  };

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      <div className="mb-5 flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ backgroundColor: COLORS.peach }}>
          <Contact className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
          <p className="text-sm text-[#7A6254]">{t.subtitle}</p>
        </div>
      </div>

      {unavailable ? (
        <p className={`${CARD} p-6 text-center text-[#3B241B]`}>{t.unavailable}</p>
      ) : (
        <>
          <ImportCard providerId={providerId} t={t} lang={lang} />
          <label className={`${CARD} mb-4 flex items-center gap-2 px-3`}>
            <Search className="h-4 w-4 text-[#7A6254]" />
            <input
              type="search"
              aria-label={t.search}
              placeholder={t.search}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className="w-full bg-transparent py-3 text-base outline-none"
            />
          </label>
          <div className={CARD}>
            {list.isLoading ? (
              <p className="p-8 text-center text-[#7A6254]">{t.loading}</p>
            ) : list.isError ? (
              <p className="p-8 text-center text-[#3B241B]">
                <strong>{t.loadError}</strong>
                <button type="button" className={QUIET} onClick={() => list.refetch()}>
                  {t.tryAgain}
                </button>
              </p>
            ) : clients.length === 0 ? (
              <div className="p-8 text-center text-[#3B241B]">
                {q ? (
                  t.noMatch
                ) : (
                  <>
                    <p className="font-semibold">{t.emptyTitle}</p>
                    <p className="text-sm text-[#7A6254]">{t.emptyBody}</p>
                  </>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-[#FFF1E2]">
                {clients.map((client) => (
                  <ClientRow
                    key={client.id}
                    client={client}
                    t={t}
                    lang={lang}
                    busy={cancel.isPending}
                    onInvite={() => setInviting(client)}
                    onCancel={() => onCancel(client)}
                  />
                ))}
              </ul>
            )}
          </div>
          {list.hasNextPage ? (
            <button type="button" className={`${QUIET} mt-3`} disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
              {t.more}
            </button>
          ) : null}
        </>
      )}
      {inviting ? (
        <InviteDialog client={inviting} providerId={providerId} onClose={() => setInviting(null)} t={t} lang={lang} />
      ) : null}
    </div>
  );
}
