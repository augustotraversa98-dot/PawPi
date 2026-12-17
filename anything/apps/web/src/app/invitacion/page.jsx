import { useCallback, useEffect, useRef, useState } from "react";
import { PetPageHeader, PET_PAGE_BUTTON, PET_PAGE_WRAP } from "@/components/publicPet/PetPageParts";
import { BRAND, appStoreUrl } from "@/lib/brand/tokens";
import { useDocumentHead } from "@/lib/legal/head";
import { useVisitorLang } from "@/lib/publicPet/useVisitorLang";
import { CLINIC_INVITE_COPY } from "@/lib/clinicInvite/copy";
import useAuth from "@/utils/useAuth";
import useUser from "@/utils/useUser";

// /invitacion#<token> — the page a clinic's invitation email opens (migration 0215). The whole invitation works here,
// in any browser: see who invites and for which pet, sign in or sign up, accept, and choose whether to keep sharing.
//
// The secret stays after the '#' and is moved into this tab's sessionStorage, like /vet-invite: it survives the trip
// to sign-in and is only ever sent in a request body. Never put it in a URL, a log or an analytics event.

export const INVITE_STORAGE_KEY = "pawpi.clinicInvite";
const CALLBACK = "callbackUrl=%2Finvitacion";
const SHARE_SECTIONS = ["profile", "vet_notes", "vaccines", "files", "lab_results"];

const storage = {
  read() {
    try {
      return window.sessionStorage.getItem(INVITE_STORAGE_KEY);
    } catch {
      return null;
    }
  },
  write(value) {
    try {
      if (value) window.sessionStorage.setItem(INVITE_STORAGE_KEY, value);
      else window.sessionStorage.removeItem(INVITE_STORAGE_KEY);
    } catch {
      /* unavailable: the page works until it is left */
    }
  },
};

function takeSecret() {
  const { hash, pathname, search } = window.location;
  const fromLink = hash.replace(/^#/, "");
  if (!fromLink) return storage.read();
  storage.write(fromLink);
  window.history.replaceState(window.history.state, "", `${pathname}${search}`);
  return fromLink;
}

// The link's secret is 43 characters; anything else is the typed code.
const keyOf = (secret) => (secret.length === 43 ? { token: secret } : { code: secret });

async function send(path, body) {
  const response = await fetch(path, {
    method: "POST",
    // The page's language, so the email with the digits and the copied records come in it.
    headers: { "Content-Type": "application/json", "Accept-Language": document.documentElement.lang || "es" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (response.ok) return { data };
  const code = response.status === 429 ? "too_many" : String(data?.code ?? "").replace(/^clinic_invite_/, "");
  return { error: code || "generic", data };
}

const fill = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => String(values[key] ?? ""));
const joinNames = (names, lang) => {
  if (names.length < 2) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${lang === "es" ? "y" : "and"} ${names.at(-1)}`;
};

const card = {
  background: BRAND.card,
  border: `1px solid ${BRAND.border}`,
  borderRadius: 16,
  padding: 20,
  marginBottom: 14,
  color: BRAND.brown,
};
const primary = {
  ...PET_PAGE_BUTTON,
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  border: "none",
  cursor: "pointer",
  fontSize: 16,
  fontFamily: "inherit",
  marginTop: 14,
};
const quiet = {
  display: "block",
  width: "100%",
  padding: 12,
  marginTop: 6,
  background: "none",
  border: "none",
  color: BRAND.brown,
  textAlign: "center",
  textDecoration: "underline",
  fontSize: 15,
  fontFamily: "inherit",
  cursor: "pointer",
};
const input = {
  display: "block",
  width: "100%",
  boxSizing: "border-box",
  marginTop: 6,
  padding: 12,
  borderRadius: 12,
  border: `1px solid ${BRAND.peach}`,
  fontSize: 18,
  letterSpacing: 2,
  fontFamily: "inherit",
};
const small = { color: BRAND.muted, fontSize: 14, lineHeight: 1.5 };

function Card({ title, body, children }) {
  return (
    <section style={card}>
      {title ? <h2 style={{ fontSize: 18, margin: "0 0 8px" }}>{title}</h2> : null}
      {body ? <p style={{ margin: 0, lineHeight: 1.5 }}>{body}</p> : null}
      {children}
    </section>
  );
}

// "Is this the same Mango?" One answer per pet whose name the person already has.
function SamePet({ pet, value, onChange, t }) {
  const options = [
    ...pet.same_name.map((own) => [String(own.pet_id), fill(t.samePet, { pet: own.name })]),
    ["new", t.newPet],
    ["skip", t.skipPet],
  ];
  return (
    <fieldset style={{ border: 0, padding: 0, margin: "16px 0 0" }}>
      <legend style={{ fontWeight: 700, padding: 0 }}>{fill(t.sameName, { pet: pet.name })}</legend>
      {options.map(([key, label]) => (
        <label key={key} style={{ display: "flex", gap: 10, alignItems: "center", padding: "10px 0" }}>
          <input
            type="radio"
            name={`pet-${pet.patient_id}`}
            checked={value === key}
            onChange={() => onChange(key)}
            style={{ width: 20, height: 20, accentColor: BRAND.coral }}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

// "Keep sharing with the clinic?" Nothing is shared unless the person says yes here.
// Asked once, for every pet of the invitation.
function KeepSharing({ pets, providerId, clinic, t, lang }) {
  const [state, setState] = useState("ask");
  const share = async () => {
    setState("busy");
    let failed = false;
    for (const { pet_id: petId } of pets) {
      const grant = { petId, providerId, sections: SHARE_SECTIONS, expiry: "until_revoked" };
      const { error } = await send("/api/care-access/grants", grant).catch(() => ({ error: "generic" }));
      failed = failed || Boolean(error);
    }
    setState(failed ? "failed" : "shared");
  };
  const s = t.share;
  if (state !== "ask" && state !== "busy") return <p role="status" style={small}>{fill(s[state], { clinic })}</p>;
  return (
    <Card title={fill(s.title, { clinic })} body={fill(s.body, { pet: joinNames(pets.map((p) => p.name), lang) })}>
      <button type="button" onClick={share} disabled={state === "busy"} style={primary}>
        {s.yes}
      </button>
      <button type="button" onClick={() => setState("notShared")} style={quiet}>
        {s.no}
      </button>
    </Card>
  );
}

export default function ClinicInvitePage() {
  const { user, loading: authLoading } = useUser();
  const { signOut } = useAuth();
  const { lang, setLang } = useVisitorLang();
  const t = CLINIC_INVITE_COPY[lang];
  useDocumentHead([{ title: t.documentTitle }, { name: "referrer", content: "no-referrer" }]);

  const [secret, setSecret] = useState(undefined); // undefined = not read yet, null = none
  const [typed, setTyped] = useState("");
  const [view, setView] = useState({ phase: "loading" });
  const [choices, setChoices] = useState({});
  const [digits, setDigits] = useState("");
  const [digitsSent, setDigitsSent] = useState(false);
  const [problem, setProblem] = useState(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const working = useRef(false);
  const finished = useRef(false); // accepted or declined: opening it again would read as a used link

  useEffect(() => {
    const read = () => setSecret((previous) => takeSecret() ?? previous ?? null);
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const userId = user?.id ?? null;
  useEffect(() => {
    if (!secret || authLoading || finished.current) return undefined;
    let alive = true;
    setView({ phase: "loading" });
    setProblem(null);
    send("/api/clinic-invites/preview", keyOf(secret))
      .catch(() => ({ error: "generic" }))
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) {
          // Only a dead invitation is forgotten; a busy or failing server must not lose the link.
          if (Array.isArray(CLINIC_INVITE_COPY.es.errors[error])) storage.write(null);
          setView({ phase: "failed", error });
        } else {
          setView({ phase: "invite", invite: data.invite });
        }
      });
    return () => {
      alive = false;
    };
  }, [secret, userId, authLoading, attempt]);

  // One request at a time, and never an unhandled failure.
  const run = useCallback(async (task) => {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await task();
    } catch {
      setProblem("generic");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }, []);

  const sendDigits = () =>
    run(async () => {
      const { error } = await send("/api/clinic-invites/confirm", keyOf(secret));
      if (error) setProblem(error);
      else setDigitsSent(true);
    });

  const accept = () =>
    run(async () => {
      const { data, error } = await send("/api/clinic-invites/accept", {
        ...keyOf(secret),
        choices,
        ...(digits ? { confirm: digits } : {}),
      });
      if (!error) {
        finished.current = true;
        storage.write(null);
        setView({ phase: "done", result: data });
      } else if (Array.isArray(CLINIC_INVITE_COPY.es.errors[error])) {
        storage.write(null);
        setView({ phase: "failed", error });
      } else if (["choose_pet", "confirm_email", "confirm_phone"].includes(error)) {
        setAttempt((n) => n + 1); // something changed since this page opened: read the invitation again
      } else {
        setProblem(error);
      }
    });

  const decline = () => {
    if (!window.confirm(fill(t.notMineSure, { clinic: view.invite.clinic_name }))) return;
    run(async () => {
      const { error } = await send("/api/clinic-invites/decline", keyOf(secret));
      if (error) return setProblem(error);
      finished.current = true;
      storage.write(null);
      return setView({ phase: "declined" });
    });
  };

  const said = problem && (typeof t.errors[problem] === "string" ? t.errors[problem] : t.errors.generic);
  const problemLine = said ? (
    <p role="alert" style={{ color: BRAND.brown, fontWeight: 700, margin: "14px 0 0" }}>
      {said}
    </p>
  ) : null;

  let content;
  if (secret === null) {
    content = (
      <Card title={t.noLink.title} body={t.noLink.body}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const code = typed.trim();
            if (!code) return;
            storage.write(code);
            setSecret(code);
          }}
        >
          <input
            aria-label={t.noLink.title}
            value={typed}
            onChange={(event) => setTyped(event.target.value.toUpperCase())}
            placeholder="ABCD-EFGH-JKMN"
            autoComplete="off"
            maxLength={20}
            style={input}
          />
          <button type="submit" style={primary}>
            {t.noLink.open}
          </button>
        </form>
      </Card>
    );
  } else if (secret === undefined || authLoading || view.phase === "loading") {
    content = <p style={{ textAlign: "center", color: BRAND.brown }}>{t.loading}</p>;
  } else if (view.phase === "failed") {
    const words = t.errors[view.error];
    const dead = Array.isArray(words);
    content = (
      <Card title={dead ? words[0] : t.title} body={dead ? words[1] : words || t.errors.generic}>
        {dead ? (
          view.error === "already_yours" ? (
            <a href={appStoreUrl(lang)} style={primary}>{t.getApp}</a>
          ) : (
            <button type="button" onClick={() => setSecret(null)} style={quiet}>{t.noLink.title}</button>
          )
        ) : (
          <button type="button" onClick={() => setAttempt((n) => n + 1)} style={primary}>{t.errors.retry}</button>
        )}
      </Card>
    );
  } else if (view.phase === "declined") {
    content = <Card {...t.notMineDone} />;
  } else if (view.phase === "done") {
    const { pets, provider_id: providerId, clinic_name: clinic } = view.result;
    content = (
      <>
        <Card
          title={fill(pets.length > 1 ? t.doneMany : t.done, { pets: joinNames(pets.map((p) => p.name), lang) })}
          body={t.doneBody}
        >
          <a href={appStoreUrl(lang)} style={primary}>{t.getApp}</a>
          <p style={{ ...small, textAlign: "center", marginBottom: 0 }}>{t.getAndroid}</p>
        </Card>
        <KeepSharing pets={pets} providerId={providerId} clinic={clinic} t={t} lang={lang} />
      </>
    );
  } else {
    const { invite } = view;
    const clinic = invite.clinic_name;
    const unanswered = invite.pets.some((p) => p.same_name.length > 0 && !choices[p.patient_id]);
    const needsDigits = userId && invite.needs_email_code;
    const needsPhone = userId && invite.needs_phone_digits;
    const typedDigits = digits.replace(/\s/g, "").length;
    const ready = !busy && !unanswered && (!needsDigits || typedDigits === 6) && (!needsPhone || typedDigits === 4);
    content = (
      <Card
        title={fill(t.heading, { clinic, pets: joinNames(invite.pets.map((p) => p.name), lang) })}
        body={t.explain}
      >
        <p style={small}>
          {invite.sender_name ? `${fill(t.sentBy, { name: invite.sender_name })} ` : ""}
          {fill(t.expires, {
            date: new Date(invite.expires_at).toLocaleDateString(lang === "es" ? "es-AR" : "en-GB", {
              day: "numeric",
              month: "long",
              year: "numeric",
            }),
          })}
        </p>
        {userId ? (
          <>
            <p style={{ ...small, marginBottom: 0 }}>
              {fill(t.joiningAs, { email: user.email ?? user.name ?? "" })}{" "}
              <button
                type="button"
                onClick={() => signOut({ callbackUrl: "/invitacion", redirect: true })}
                style={{ ...quiet, display: "inline", width: "auto", padding: 0, margin: 0, fontSize: 14 }}
              >
                {t.otherAccount}
              </button>
            </p>
            {invite.pets
              .filter((pet) => pet.same_name.length > 0)
              .map((pet) => (
                <SamePet
                  key={pet.patient_id}
                  pet={pet}
                  t={t}
                  value={choices[pet.patient_id]}
                  onChange={(choice) => setChoices((all) => ({ ...all, [pet.patient_id]: choice }))}
                />
              ))}
            {needsPhone ? (
              <label style={{ display: "block", marginTop: 16 }}>
                <strong>{t.confirmTitle}</strong>
                <span style={{ display: "block", marginTop: 4, lineHeight: 1.5 }}>{t.phoneBody}</span>
                <input
                  value={digits}
                  onChange={(event) => setDigits(event.target.value.replace(/\D/g, ""))}
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={4}
                  style={input}
                />
              </label>
            ) : null}
            {needsDigits ? (
              <div style={{ marginTop: 16 }}>
                <strong>{t.confirmTitle}</strong>
                <p style={{ margin: "4px 0 0", lineHeight: 1.5 }}>{fill(t.confirmBody, { hint: invite.email_hint })}</p>
                {digitsSent ? (
                  <label style={{ display: "block", marginTop: 12 }}>
                    {t.confirmLabel}
                    <input
                      value={digits}
                      onChange={(event) => setDigits(event.target.value)}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      style={input}
                    />
                  </label>
                ) : null}
                <button type="button" onClick={sendDigits} disabled={busy} style={digitsSent ? quiet : primary}>
                  {digitsSent ? t.confirmAgain : t.confirmSend}
                </button>
              </div>
            ) : null}
            {problemLine}
            {!needsDigits || digitsSent ? (
              <button type="button" onClick={accept} disabled={!ready} style={{ ...primary, opacity: ready ? 1 : 0.6 }}>
                {busy ? t.accepting : t.accept}
              </button>
            ) : null}
            <p style={{ ...small, textAlign: "center" }}>{t.private}</p>
          </>
        ) : (
          <>
            {problemLine}
            <a href={`/account/signup?${CALLBACK}`} style={primary}>{t.signUp}</a>
            <a href={`/account/signin?${CALLBACK}`} style={quiet}>{t.signIn}</a>
          </>
        )}
        <button type="button" onClick={decline} disabled={busy} style={quiet}>{t.notMine}</button>
      </Card>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: BRAND.cream }}>
      <main style={PET_PAGE_WRAP}>
        <PetPageHeader lang={lang} setLang={setLang} copy={t} heading={t.title} />
        {content}
      </main>
    </div>
  );
}
