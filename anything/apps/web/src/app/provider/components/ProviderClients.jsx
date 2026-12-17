import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Contact, Mail, MessageCircle, Search } from "lucide-react";
import { toast } from "sonner";
import { useCancelInvite, useClinicClientsPage, useInviteClient, useSaveClient } from "../hooks/useClinicClients";
import Pager, { PAGE_SIZES } from "./Pager";
import { ClinicDialog, Missing, MissingFilter } from "./ClinicDialog";
import ClinicImport from "./ClinicImport";
import WhatsappDialog from "./WhatsappDialog";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, formatNumber, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { COLORS } from "../lib/colors";
import { CARD, FIELD, PRIMARY, QUIET } from "../lib/panelStyles";
import { readSessionState, writeSessionState } from "../lib/sessionState";

// Before an invitation goes out, a person looks at the pets it covers: it is the one check no rule can make.
function InviteDialog({ client, providerId, onClose, t, lang }) {
  const d = t.dialog;
  const [email, setEmail] = useState(client.email ?? "");
  const invite = useInviteClient(providerId);
  const pets = client.pets.filter((p) => !p.linked && !p.deceased);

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
    <ClinicDialog title={fill(d.title, { name: client.name })} onSubmit={onSend} onClose={onClose}>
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
    </ClinicDialog>
  );
}

const CONTACT = ["email", "phone", "doc_number"]; // i18n-ok: columns

/** The client's own details. What is missing is asked first. */
export function EditDialog({ client, providerId, onClose, t, lang }) {
  const e = t.edit;
  const save = useSaveClient(providerId);
  const fields = [...CONTACT.filter((field) => !client[field]), "name", ...CONTACT.filter((field) => client[field])];
  const onSave = (event) => {
    event.preventDefault();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([field, value]) => [field, value.trim()]));
    const changed = Object.entries(values).filter(([field, value]) => value !== (client[field] ?? ""));
    if (changed.length === 0) return onClose();
    save.mutate(
      { id: client.id, ...Object.fromEntries(changed) },
      {
        onSuccess: () => {
          toast.success(e.saved);
          onClose();
        },
        onError: (error) => toast.error(serverErrorMessage(error, lang, e.failed, clientsCopy)),
      },
    );
  };
  return (
    <ClinicDialog title={client.name} onSubmit={onSave} onClose={onClose}>
      {fields.map((field, n) => (
        <label key={field} className="mt-3 block font-semibold">
          {e.fields[field]}
          <input
            name={field}
            type={field === "email" ? "email" : "text"}
            required={field === "name"}
            autoFocus={n === 0}
            maxLength={field === "doc_number" || field === "phone" ? 40 : 200}
            defaultValue={client[field] ?? ""}
            className={FIELD}
          />
        </label>
      ))}
      <div className="mt-4 flex justify-end gap-2">
        <button type="button" className={QUIET} onClick={onClose}>
          {t.dialog.close}
        </button>
        <button type="submit" className={PRIMARY} disabled={save.isPending}>
          {e.save}
        </button>
      </div>
    </ClinicDialog>
  );
}

function ClientRow({ client, onInvite, onWhatsapp, onCancel, onEdit, busy, t, lang }) {
  const missing = CONTACT.filter((field) => client[field] === null);
  const invitable = client.pets.some((p) => !p.linked && !p.deceased);
  const state =
    client.state === "sent"
      ? fill(t.state.sent, { date: formatDate(client.sent_at, lang, { timeZone: PANEL_TIME_ZONE }) })
      : t.state[client.state];
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3.5">
      <div className="min-w-[200px] flex-1">
        {/* The name opens the owner's own profile, as a step — never a search already typed for them. Each pet
            opens its own record too. */}
        <div className="font-semibold text-[#3B241B]">
          <Link
            to={`/provider/clients/${client.id}`}
            className="underline decoration-[#FFD9B3] underline-offset-2 hover:decoration-[#B75D32]"
          >
            {client.name}
          </Link>
        </div>
        <div className="text-sm text-[#3B241B]">
          {client.pets.length === 0
            ? t.noPets
            : client.pets.map((p, i) => (
                <span key={p.id}>
                  {i > 0 ? ", " : ""}
                  <Link to={`/provider/patients/${p.id}`} className="underline decoration-[#FFD9B3] underline-offset-2 hover:decoration-[#B75D32]">
                    {p.name}
                  </Link>
                  {p.linked ? ` (${t.inApp})` : ""}
                </span>
              ))}
        </div>
        <div className="text-xs text-[#7A6254]">{[client.email, client.phone, client.doc_number].filter(Boolean).join(" · ")}</div>
        {missing.length > 0 ? (
          <Missing>{fill(t.missing, { what: missing.map((field) => t.missingWhat[field]).join(", ") })}</Missing>
        ) : null}
      </div>
      <button type="button" className={QUIET} aria-label={`${t.edit.button} ${client.name}`} onClick={onEdit}>
        {t.edit.button}
      </button>
      {state ? <span className="text-xs font-semibold text-[#7A6254]">{state}</span> : null}
      {client.state === "sent" ? (
        <button type="button" className={QUIET} disabled={busy} onClick={onCancel}>
          {t.cancel}
        </button>
      ) : null}
      {client.phone ? (
        <button type="button" className={QUIET} aria-label={`${t.whatsapp.button} ${client.name}`} onClick={onWhatsapp}>
          <MessageCircle className="h-4 w-4" />
          {t.whatsapp.button}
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

// How many rows to see is remembered on this computer, like Reservas.
const SIZE_KEY = "pawpi.clients.pageSize";
const savedSize = () => {
  try {
    const size = Number(window.localStorage.getItem(SIZE_KEY));
    return PAGE_SIZES.includes(size) ? size : PAGE_SIZES[0];
  } catch {
    return PAGE_SIZES[0];
  }
};

const STATE_KEY = "pawpi.clients.state";

export default function ProviderClients({ providerId, initialQuery = "" }) {
  const { t, lang } = useProviderCopy(clientsCopy);
  const restored = useRef(readSessionState(STATE_KEY)).current;
  const startQuery = initialQuery || restored?.typed || "";
  const [typed, setTyped] = useState(startQuery);
  const [q, setQ] = useState(startQuery.trim());
  const [inviting, setInviting] = useState(null);
  const [editing, setEditing] = useState(null);
  const [writing, setWriting] = useState(null);
  const [missing, setMissing] = useState(restored?.missing ?? false);
  const [page, setPage] = useState(restored?.page ?? 0);
  const [size, setSize] = useState(savedSize);
  const skipPageReset = useRef(true);
  useEffect(() => {
    const timer = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  useEffect(() => {
    if (skipPageReset.current) {
      skipPageReset.current = false;
      return;
    }
    setPage(0);
  }, [q, missing]);
  useEffect(() => writeSessionState(STATE_KEY, { typed, missing, page }), [typed, missing, page]);

  const list = useClinicClientsPage(providerId, q, missing, page, size);
  const cancel = useCancelInvite(providerId);
  const clients = list.data?.clients ?? [];
  const total = list.data?.total ?? 0;
  const incomplete = list.data?.incomplete ?? 0;
  const unavailable = list.error?.status === 503;
  const onSize = (next) => {
    setSize(next);
    setPage(0);
    try {
      window.localStorage.setItem(SIZE_KEY, String(next));
    } catch {
      // Private browsing: it is only not remembered.
    }
  };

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
          <ClinicImport providerId={providerId} />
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
          {incomplete > 0 || missing ? (
            <div className="mb-3">
              <MissingFilter on={missing} onChange={setMissing}>
                {fill(t.missingOnly, { count: formatNumber(incomplete, lang) })}
              </MissingFilter>
            </div>
          ) : null}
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
                {q || missing ? (
                  q ? t.noMatch : t.missingNone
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
                    onWhatsapp={() => setWriting(client)}
                    onEdit={() => setEditing(client)}
                    onCancel={() => onCancel(client)}
                  />
                ))}
              </ul>
            )}
            {total > PAGE_SIZES[0] ? <Pager page={page} size={size} total={total} onPage={setPage} onSize={onSize} /> : null}
          </div>
        </>
      )}
      {editing ? <EditDialog client={editing} providerId={providerId} onClose={() => setEditing(null)} t={t} lang={lang} /> : null}
      {writing ? (
        <WhatsappDialog
          client={writing}
          clinic={list.data?.clinic_name ?? ""}
          providerId={providerId}
          onClose={() => setWriting(null)}
          t={t}
          lang={lang}
        />
      ) : null}
      {inviting ? (
        <InviteDialog client={inviting} providerId={providerId} onClose={() => setInviting(null)} t={t} lang={lang} />
      ) : null}
    </div>
  );
}
