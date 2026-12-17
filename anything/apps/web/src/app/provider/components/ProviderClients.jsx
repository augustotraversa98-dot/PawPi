import { useEffect, useState } from "react";
import { Contact, Mail, Search } from "lucide-react";
import { toast } from "sonner";
import { useCancelInvite, useClinicClients, useInviteClient } from "../hooks/useClinicClients";
import ClinicImport from "./ClinicImport";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill, formatDate, PANEL_TIME_ZONE } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { COLORS } from "../lib/colors";
import { CARD, PRIMARY, QUIET } from "../lib/panelStyles";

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
