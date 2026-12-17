import { useCallback, useEffect, useState } from "react";
import { PetPageHeader, PET_PAGE_BUTTON, PET_PAGE_WRAP } from "@/components/publicPet/PetPageParts";
import { BRAND, appStoreUrl } from "@/lib/brand/tokens";
import { useDocumentHead } from "@/lib/legal/head";
import { useVisitorLang } from "@/lib/publicPet/useVisitorLang";
import { CLINIC_LINK_COPY } from "@/lib/clinicLink/copy";
import useUser from "@/utils/useUser";

// /vincular — where a family answers a clinic that asks to link a patient it already treats to a pet they already have
// in PawPi (migration 0222). The clinic can never link a pet by itself, so this page is the only way it happens.
//
// Nothing secret travels here: the request is already in this account. The family names which of their pets it is,
// because two animals of one name is the normal case — the same question the invitation asks.

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
const SPECIES = {
  en: { dog: "dog", cat: "cat", rabbit: "rabbit", bird: "bird" },
  es: { dog: "perro", cat: "gato", rabbit: "conejo", bird: "ave" },
};
const REASONS = {
  clinic_link_pet_taken: "taken",
  clinic_link_species_differs: "species",
  clinic_link_cancelled: "gone",
  clinic_link_accepted: "answered",
  clinic_link_declined: "answered",
};

function Request({ request, copy, lang, onAnswered }) {
  const sameName = request.same_name ?? [];
  const pets = request.pets ?? [];
  const [petId, setPetId] = useState(sameName.length === 1 ? sameName[0].pet_id : pets.length === 1 ? pets[0].pet_id : null);
  const [busy, setBusy] = useState(null); // accept | decline
  const [error, setError] = useState(null);

  const species = SPECIES[lang]?.[request.species] ?? null;
  const heading = species
    ? fill(copy.heading, { clinic: request.clinic_name, species, patient: request.patient_name })
    : fill(copy.headingPlain, { clinic: request.clinic_name, patient: request.patient_name });

  const answer = async (accept) => {
    setBusy(accept ? "accept" : "decline");
    setError(null);
    try {
      const response = await fetch("/api/clinic-link-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: request.request_id, accept, ...(accept ? { pet_id: petId } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(copy[REASONS[data.code]] ?? copy.failed);
        setBusy(null);
        return;
      }
      onAnswered(
        request.request_id,
        accept
          ? fill(copy.done, {
              patient: request.patient_name,
              pet: pets.find((p) => p.pet_id === petId)?.name ?? request.patient_name,
            })
          : copy.declined,
      );
    } catch {
      setError(copy.failed);
      setBusy(null);
    }
  };

  return (
    <section style={{ border: `2px solid ${BRAND.border}`, borderRadius: 16, padding: 16, marginBottom: 14, background: "#fff" }}>
      <h2 style={{ color: BRAND.brown, fontWeight: 800, fontSize: 17, margin: "0 0 8px" }}>{heading}</h2>
      <p style={{ color: BRAND.brown, fontSize: 14, margin: "0 0 12px" }}>{copy.explain}</p>

      <fieldset style={{ border: 0, padding: 0, margin: "0 0 12px" }}>
        <legend style={{ color: BRAND.brown, fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
          {sameName.length === 1 && pets.length === 1
            ? fill(copy.whichSame, { pet: sameName[0].name })
            : copy.which}
        </legend>
        {pets.map((pet) => (
          <label key={pet.pet_id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 0", color: BRAND.brown }}>
            <input
              type="radio"
              name={`pet-${request.request_id}`}
              value={pet.pet_id}
              checked={petId === pet.pet_id}
              onChange={() => setPetId(pet.pet_id)}
            />
            {pet.name}
          </label>
        ))}
      </fieldset>

      {error ? <p style={{ color: "#B23B30", fontSize: 14, margin: "0 0 10px" }}>{error}</p> : null}

      <button
        type="button"
        style={{ ...PET_PAGE_BUTTON, width: "100%", border: 0, opacity: petId && !busy ? 1 : 0.6 }}
        disabled={!petId || Boolean(busy)}
        onClick={() => answer(true)}
      >
        {busy === "accept" ? copy.accepting : copy.accept}
      </button>
      <button
        type="button"
        style={{
          display: "block",
          width: "100%",
          marginTop: 10,
          padding: 12,
          borderRadius: 12,
          border: `2px solid ${BRAND.border}`,
          background: "#fff",
          color: BRAND.brown,
          fontWeight: 700,
        }}
        disabled={Boolean(busy)}
        onClick={() => answer(false)}
      >
        {busy === "decline" ? copy.declining : copy.decline}
      </button>
    </section>
  );
}

export default function ClinicLinkPage() {
  const { lang, setLang } = useVisitorLang();
  const copy = CLINIC_LINK_COPY[lang] ?? CLINIC_LINK_COPY.es;
  const { user, loading: userLoading } = useUser();
  const [requests, setRequests] = useState(null);
  const [said, setSaid] = useState(null);

  useDocumentHead([{ title: copy.documentTitle }, { name: "robots", content: "noindex" }]);

  const load = useCallback(async () => {
    const response = await fetch("/api/clinic-link-requests", { headers: { Accept: "application/json" } });
    if (!response.ok) {
      setRequests([]);
      return;
    }
    const data = await response.json().catch(() => ({}));
    setRequests(Array.isArray(data.requests) ? data.requests : []);
  }, []);

  useEffect(() => {
    if (!userLoading && user) load();
  }, [user, userLoading, load]);

  const onAnswered = (requestId, message) => {
    setSaid(message);
    setRequests((current) => (current ?? []).filter((r) => r.request_id !== requestId));
  };

  const body = () => {
    if (userLoading || (user && requests === null)) return <p style={{ color: BRAND.brown }}>{copy.loading}</p>;
    if (!user) {
      return (
        <>
          <h2 style={{ color: BRAND.brown, fontWeight: 800 }}>{copy.signedOut.title}</h2>
          <p style={{ color: BRAND.brown }}>{copy.signedOut.body}</p>
          <a href="/account/signin?callbackUrl=%2Fvincular" style={{ ...PET_PAGE_BUTTON, marginTop: 10 }}>
            {copy.signedOut.signIn}
          </a>
        </>
      );
    }
    return (
      <>
        {said ? (
          <p style={{ color: BRAND.brown, fontWeight: 700, marginBottom: 14 }} role="status">
            {said}
          </p>
        ) : null}
        {requests.length === 0 ? (
          said ? (
            <a href={appStoreUrl(lang)} style={PET_PAGE_BUTTON}>
              {copy.getApp}
            </a>
          ) : (
            <>
              <h2 style={{ color: BRAND.brown, fontWeight: 800 }}>{copy.none.title}</h2>
              <p style={{ color: BRAND.brown }}>{copy.none.body}</p>
            </>
          )
        ) : (
          requests.map((request) => (
            <Request key={request.request_id} request={request} copy={copy} lang={lang} onAnswered={onAnswered} />
          ))
        )}
      </>
    );
  };

  return (
    <main style={PET_PAGE_WRAP}>
      <PetPageHeader lang={lang} setLang={setLang} copy={copy} heading={copy.title} />
      {body()}
    </main>
  );
}
