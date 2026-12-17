import { useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, ChevronRight, Loader2 } from "lucide-react";
import { useClinicClient } from "../hooks/useClinicClients";
import { EditDialog } from "./ProviderClients";
import clientsCopy from "../i18n/clients";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { COLORS } from "../lib/colors";
import { CARD, QUIET } from "../lib/panelStyles";

// /provider/clients/:clientId — the owner's own profile: their details and their pets, opened as a step from
// Clientes or from Reservas, never from a pre-filled search (Tats: "it should not be a text that I write in the
// search. It's just like a step.").
export default function ClientProfile({ providerId, clientId }) {
  const { t, lang } = useProviderCopy(clientsCopy);
  const { data, isLoading, error, refetch } = useClinicClient(providerId, clientId);
  const [editing, setEditing] = useState(false);

  const back = (
    <Link to="/provider/clients" className="mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[#7A6254]">
      <ArrowLeft className="h-4 w-4" />
      {t.profile.back}
    </Link>
  );

  if (!data) {
    return (
      <div className="px-4 py-5 md:px-8 md:py-7">
        {back}
        <div className={`${CARD} px-6 py-16 text-center text-[#3B241B]`}>
          {isLoading ? (
            <Loader2 role="status" aria-label={t.loading} className="mx-auto h-5 w-5 animate-spin" style={{ color: COLORS.coral }} />
          ) : error?.status === 404 ? (
            t.profile.notFound
          ) : (
            <>
              <strong>{t.loadError}</strong>
              <button type="button" className={QUIET} onClick={() => refetch()}>
                {t.tryAgain}
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const { client, patients } = data;

  return (
    <div className="px-4 py-5 md:px-8 md:py-7">
      {back}
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#3B241B]">{client.name}</h1>
          <p className="text-sm text-[#7A6254]">{[client.email, client.phone, client.doc_number].filter(Boolean).join(" · ")}</p>
        </div>
        <button type="button" onClick={() => setEditing(true)} className={QUIET}>
          {t.edit.button}
        </button>
      </div>

      <section className={CARD}>
        <h2 className="border-b border-[#FFF1E2] px-5 py-3 text-lg font-bold text-[#3B241B]">{t.profile.pets}</h2>
        {patients.length === 0 ? (
          <p className="px-5 py-8 text-center text-[#7A6254]">{t.noPets}</p>
        ) : (
          <ul className="divide-y divide-[#FFF1E2]">
            {patients.map((p) => (
              <li key={p.id}>
                <Link to={`/provider/patients/${p.id}`} className="flex items-center gap-3 px-5 py-4 hover:bg-[#FFFBF6]">
                  <span className="min-w-0 flex-1">
                    <span className="font-semibold text-[#3B241B]">{p.name}</span>
                    <span className="block text-sm text-[#7A6254]">{[p.species, p.breed].filter(Boolean).join(" · ")}</span>
                  </span>
                  <ChevronRight className="h-4 w-4 flex-shrink-0 text-[#B75D32]" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing ? <EditDialog client={client} providerId={providerId} onClose={() => setEditing(false)} t={t} lang={lang} /> : null}
    </div>
  );
}
