import { useCallback, useEffect, useState } from "react";
import AdminConsoleNav, { SIGN_IN_HREF } from "@/components/admin/AdminConsoleNav";

// /overview — numbers only, from the admin-only GET /api/admin/overview (0167 app_admin_overview, SECURITY DEFINER with an
// app_is_admin() check). No list of people, no content. Empty states only: a zero is shown as 0, never as a sample value.

export const STRINGS = {
  en: {
    title: "Overview",
    subtitle: "Counts only. Updated each time the page loads.",
    newUsers: "New accounts",
    seenUsers: "Seen in the app",
    seenNote: "Opened the app with notifications on. PawPi records no other activity time.",
    posts: "Posts",
    openReports: "Open reports",
    pendingRequests: "Pending business requests",
    oldestOpen: "Oldest open report",
    h24: "24 h",
    d7: "7 days",
    d30: "30 days",
    total: "visible",
    today: "last 24 h",
    none: "none",
    ago: (text) => `${text} ago`,
    units: { m: "min", h: "h", d: "d" },
    refresh: "Refresh",
    loading: "Loading…",
    signInPrompt: "Please sign in to continue.",
    goToSignIn: "Go to sign in",
    noAccess: "You don't have access to the overview.",
    loadError: "Couldn't load the overview.",
    retry: "Retry",
    unavailable: "The overview is not set up on this server yet.",
    totalsTitle: "PawPi in numbers",
    totalsNote: "All time. Real accounts and businesses only: demo and test data and the directory account are left out.",
    totals: {
      accounts: "Accounts",
      pets: "Pets",
      posts: "Posts",
      businesses: "Businesses on PawPi",
      bookings: "Bookings",
      directory: "Directory listings",
    },
    bannedNote: (n) => `${n} banned`,
    businessesNote: (published, verified) => `${published} published · ${verified} with an owner`,
    bookingsNote: (n) => `${n} in the last 30 days`,
    directoryNote: "Listings from the PawPi directory, without an owner yet",
    dailyTitle: "Last 30 days, per day",
    dailyNote: "Buenos Aires days. Hover or tap a bar for the number.",
    dailySeries: { new_accounts: "New accounts", new_pets: "New pets", new_posts: "New posts", new_bookings: "New bookings" },
    dailyTotal: (n) => `${n} in 30 days`,
    byType: "Pets by type",
    byTypeNote: "Real accounts only (demo accounts left out). Posts are the last 30 days.",
    byTypeCols: { type: "Type", pets: "Pets", owners: "Owners", newPets: "New (30 days)", posts: "Posts (30 days)", routines: "Active routines" },
    byTypeEmpty: "No pets yet.",
    species: { dog: "Dogs", cat: "Cats", bird: "Birds", horse: "Horses", reptile: "Reptiles", small_mammal: "Small pets", fish: "Fish", other: "Other" },
    voiceTitle: "Voice & privacy",
    voiceNote: "Counts only, from an anonymous daily meter: no account, audio or transcript is kept for anyone. Voice works for everyone, whatever their sharing choice.",
    voiceUnavailable: "The voice meter is not set up on this server yet (migration 0190).",
    voiceProvider: "Voice provider",
    voiceProviderNone: "none set: phones use their own dictation",
    takesToday: "Voice takes today",
    takesMonth: "Voice takes this month",
    minutesMonth: "Audio minutes this month",
    failedNote: (n) => `${n} failed`,
    d7Takes: (n) => `7 days: ${n}`,
    d30Takes: (n) => `30 days: ${n}`,
    creditTitle: "AssemblyAI credit this month",
    creditUsed: (used, total) => `$${used} of $${total}`,
    creditDetail: (pct, hours) => `${pct}% used · about ${hours} hours of audio left this month`,
    creditUntil: (d) => `Credits until ${d}`,
    creditEstimate: "PawPi's own estimate from the meter. The AssemblyAI dashboard is the bill.",
    byProvider: "This month by provider",
    byProviderCols: { provider: "Provider", takes: "Takes", failed: "Failed", minutes: "Minutes" },
    sharingTitle: "Anonymous insights sharing",
    sharingOn: "Sharing on",
    sharingOff: "Turned it off",
    sharingChanged: (n) => `${n} changed their choice in the last 30 days`,
    sharingUnavailable: "Sharing counts are not set up on this server yet (migration 0190).",
    providers: { assemblyai: "AssemblyAI", deepgram: "Deepgram", elevenlabs: "ElevenLabs" },
    behaviourTitle: "Behaviour & patterns",
    behaviourNote: (d) =>
      `Last ${d} days. Anonymous daily counts only: no account, pet, words or place is kept. Owners who turned anonymous insights off are not counted (they keep every feature, voice included).`,
    behaviourUnavailable: "Behaviour counts are not set up on this server yet (migration 0194).",
    behaviourEmpty: "Nothing counted yet. Counts appear as people use Quick add, search, reminders and booking.",
    qaProposed: "Quick add: items understood",
    qaKept: (pct, n) => `${n} kept (${pct}%)`,
    qaVoice: (pct) => `${pct}% said by voice`,
    qaMissed: (nothing, failed) => `Nothing understood: ${nothing} · failed: ${failed}`,
    searches: "Service searches",
    searchesDetail: (zero, voice) => `${zero}% found nothing · ${voice}% by voice`,
    bookingsTile: "Bookings",
    bookingsDetail: (n) => `${n} tried a slot that was gone`,
    topLogged: "What people log (kept)",
    topLoggedCols: { kind: "Kind", count: "Kept", voice: "By voice" },
    tried: (n) => `${n} times people asked Quick add for something PawPi can't save yet.`,
    searchByCat: "What people look for",
    searchCols: { kind: "Service", count: "Searches", zero: "Found nothing" },
    remindersTitle: "Reminders created",
    bookingsByCat: "Bookings by service",
    bookingCols: { kind: "Service", count: "Booked", refused: "Slot gone" },
    historyEdit: (c, e, f) => `Voice edits of the history: ${c} changed · ${e} found nothing · ${f} failed`,
    whenTitle: "When (person's local time)",
    parts: { night: "Night (0-6)", morning: "Morning (6-12)", afternoon: "Afternoon (12-18)", evening: "Evening (18-24)", unknown: "Unknown" },
    platformsTitle: "Platforms",
    kinds: {
      food: "Food", walk: "Walks", poo: "Poo", pee: "Pee", vomit: "Vomit", wellness: "Wellness", weight: "Weight",
      medication: "Medication", vaccination: "Vaccines", preventive_treatment: "Preventive treatment",
      vet_appointment: "Vet appointments", reminder: "Reminders", routine: "Routines", allergy: "Allergies",
      condition: "Conditions", vet_note: "Vet notes", feeding: "Feeding", flea_tick: "Flea & tick", deworming: "Deworming",
      heartworm: "Heartworm", medical_care: "Medical care", vet: "Vet", grooming: "Grooming", walker: "Walker",
      sitter: "Sitter", daycare: "Daycare", telehealth: "Video vet", training: "Training", groomer: "Grooming", trainer: "Training",
      shop: "Shop", adoption: "Adoption", transport: "Pet transport", pharmacy: "Pharmacy", insurance: "Insurance",
      photo_check: "Photo check", wellness_check: "Wellness check", all: "All services", other: "Other",
    },
    langToggle: "ES",
  },
  es: {
    title: "Resumen",
    subtitle: "Solo números. Se actualiza cada vez que se carga la página.",
    newUsers: "Cuentas nuevas",
    seenUsers: "Vistos en la app",
    seenNote: "Abrieron la app con las notificaciones activadas. PawPi no registra otra hora de actividad.",
    posts: "Publicaciones",
    openReports: "Reportes abiertos",
    pendingRequests: "Solicitudes de negocios pendientes",
    oldestOpen: "Reporte abierto más antiguo",
    h24: "24 h",
    d7: "7 días",
    d30: "30 días",
    total: "visibles",
    today: "últimas 24 h",
    none: "ninguno",
    ago: (text) => `hace ${text}`,
    units: { m: "min", h: "h", d: "d" },
    refresh: "Actualizar",
    loading: "Cargando…",
    signInPrompt: "Iniciá sesión para continuar.",
    goToSignIn: "Ir a iniciar sesión",
    noAccess: "No tenés acceso al resumen.",
    loadError: "No se pudo cargar el resumen.",
    retry: "Reintentar",
    unavailable: "El resumen todavía no está configurado en este servidor.",
    totalsTitle: "PawPi en números",
    totalsNote: "Desde el inicio. Solo cuentas y negocios reales: quedan afuera los datos demo y de prueba y la cuenta del directorio.",
    totals: {
      accounts: "Cuentas",
      pets: "Mascotas",
      posts: "Posts",
      businesses: "Negocios en PawPi",
      bookings: "Reservas",
      directory: "Fichas del directorio",
    },
    bannedNote: (n) => `${n} baneadas`,
    businessesNote: (published, verified) => `${published} publicados · ${verified} con dueño/a`,
    bookingsNote: (n) => `${n} en los últimos 30 días`,
    directoryNote: "Fichas del directorio de PawPi, todavía sin dueño/a",
    dailyTitle: "Últimos 30 días, por día",
    dailyNote: "Días de Buenos Aires. Pasá el mouse o tocá una barra para ver el número.",
    dailySeries: { new_accounts: "Cuentas nuevas", new_pets: "Mascotas nuevas", new_posts: "Posts nuevos", new_bookings: "Reservas nuevas" },
    dailyTotal: (n) => `${n} en 30 días`,
    byType: "Mascotas por tipo",
    byTypeNote: "Solo cuentas reales (sin cuentas demo). Las publicaciones son de los últimos 30 días.",
    byTypeCols: { type: "Tipo", pets: "Mascotas", owners: "Dueños", newPets: "Nuevas (30 días)", posts: "Publicaciones (30 días)", routines: "Rutinas activas" },
    byTypeEmpty: "Todavía no hay mascotas.",
    species: { dog: "Perros", cat: "Gatos", bird: "Aves", horse: "Caballos", reptile: "Reptiles", small_mammal: "Mascotas pequeñas", fish: "Peces", other: "Otras" },
    voiceTitle: "Voz y privacidad",
    voiceNote: "Solo números, de un contador diario anónimo: no se guarda ninguna cuenta, audio ni transcripción de nadie. La voz funciona para todos, compartan o no.",
    voiceUnavailable: "El contador de voz todavía no está configurado en este servidor (migración 0190).",
    voiceProvider: "Proveedor de voz",
    voiceProviderNone: "ninguno: los teléfonos usan su propio dictado",
    takesToday: "Grabaciones de voz hoy",
    takesMonth: "Grabaciones de voz este mes",
    minutesMonth: "Minutos de audio este mes",
    failedNote: (n) => `${n} fallidas`,
    d7Takes: (n) => `7 días: ${n}`,
    d30Takes: (n) => `30 días: ${n}`,
    creditTitle: "Crédito de AssemblyAI este mes",
    creditUsed: (used, total) => `US$${used} de US$${total}`,
    creditDetail: (pct, hours) => `${pct}% usado · quedan unas ${hours} horas de audio este mes`,
    creditUntil: (d) => `Créditos hasta el ${d}`,
    creditEstimate: "Estimación propia de PawPi según el contador. La factura es la del panel de AssemblyAI.",
    byProvider: "Este mes por proveedor",
    byProviderCols: { provider: "Proveedor", takes: "Grabaciones", failed: "Fallidas", minutes: "Minutos" },
    sharingTitle: "Estadísticas anónimas",
    sharingOn: "Comparten",
    sharingOff: "Lo desactivaron",
    sharingChanged: (n) => `${n} cambiaron su elección en los últimos 30 días`,
    sharingUnavailable: "Los números de esta opción todavía no están configurados en este servidor (migración 0190).",
    providers: { assemblyai: "AssemblyAI", deepgram: "Deepgram", elevenlabs: "ElevenLabs" },
    behaviourTitle: "Comportamiento y patrones",
    behaviourNote: (d) =>
      `Últimos ${d} días. Solo contadores diarios anónimos: no se guarda ninguna cuenta, mascota, texto ni lugar. No se cuenta a quienes desactivaron las estadísticas anónimas (siguen usando todo, voz incluida).`,
    behaviourUnavailable: "Los contadores de comportamiento todavía no están configurados en este servidor (migración 0194).",
    behaviourEmpty: "Todavía no hay nada contado. Aparece a medida que la gente usa Registro rápido, la búsqueda, los recordatorios y las reservas.",
    qaProposed: "Registro rápido: cosas entendidas",
    qaKept: (pct, n) => `${n} guardadas (${pct}%)`,
    qaVoice: (pct) => `${pct}% dichas por voz`,
    qaMissed: (nothing, failed) => `No entendió nada: ${nothing} · fallaron: ${failed}`,
    searches: "Búsquedas de servicios",
    searchesDetail: (zero, voice) => `${zero}% sin resultados · ${voice}% por voz`,
    bookingsTile: "Reservas",
    bookingsDetail: (n) => `${n} eligieron un turno que ya no estaba`,
    topLogged: "Qué registra la gente (guardado)",
    topLoggedCols: { kind: "Tipo", count: "Guardadas", voice: "Por voz" },
    tried: (n) => `${n} veces pidieron al Registro rápido algo que PawPi todavía no puede guardar.`,
    searchByCat: "Qué busca la gente",
    searchCols: { kind: "Servicio", count: "Búsquedas", zero: "Sin resultados" },
    remindersTitle: "Recordatorios creados",
    bookingsByCat: "Reservas por servicio",
    bookingCols: { kind: "Servicio", count: "Reservadas", refused: "Turno ocupado" },
    historyEdit: (c, e, f) => `Cambios por voz en el historial: ${c} cambiados · ${e} sin coincidencias · ${f} fallidos`,
    whenTitle: "Cuándo (hora local de la persona)",
    parts: { night: "Noche (0-6)", morning: "Mañana (6-12)", afternoon: "Tarde (12-18)", evening: "Noche temprana (18-24)", unknown: "Sin dato" },
    platformsTitle: "Plataformas",
    kinds: {
      food: "Comida", walk: "Paseos", poo: "Caca", pee: "Pis", vomit: "Vómito", wellness: "Bienestar", weight: "Peso",
      medication: "Medicación", vaccination: "Vacunas", preventive_treatment: "Tratamiento preventivo",
      vet_appointment: "Turnos con el vete", reminder: "Recordatorios", routine: "Rutinas", allergy: "Alergias",
      condition: "Condiciones", vet_note: "Notas del vete", feeding: "Alimentación", flea_tick: "Pulgas y garrapatas",
      deworming: "Desparasitación", heartworm: "Filaria", medical_care: "Cuidado médico", vet: "Veterinaria",
      grooming: "Peluquería", walker: "Paseador", sitter: "Cuidador", daycare: "Guardería", telehealth: "Vete por video",
      training: "Adiestramiento", groomer: "Peluquería", trainer: "Adiestramiento", shop: "Tienda", adoption: "Adopción",
      transport: "Traslado de mascotas", pharmacy: "Farmacia", insurance: "Seguro", photo_check: "Control con foto",
      wellness_check: "Control de bienestar", all: "Todos los servicios", other: "Otro",
    },
    langToggle: "EN",
  },
};

function detectLang() {
  if (typeof navigator === "undefined") return "es";
  return (navigator.language || "es").toLowerCase().startsWith("en") ? "en" : "es";
}

// "3 h", "2 d", "15 min" since `iso`, or null.
export function ageText(iso, t, now = Date.now()) {
  if (!iso) return null;
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return null;
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 60) return `${minutes} ${t.units.m}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} ${t.units.h}`;
  return `${Math.floor(hours / 24)} ${t.units.d}`;
}

function Tile({ label, value, detail }) {
  return (
    <div className="rounded-2xl bg-white p-5 shadow">
      <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{label}</p>
      <p className="mt-1 text-3xl font-bold text-[#3B241B]">{value}</p>
      {detail && <p className="mt-1 text-sm text-[#7A6254]">{detail}</p>}
    </div>
  );
}

// All-time totals (0195 app_admin_totals). Loads on its own, like Pets by type.
export function TotalsPanel({ totals: x, t }) {
  return (
    <section className="mb-6" aria-label={t.totalsTitle}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.totalsTitle}</h2>
      <p className="mb-3 text-sm text-[#7A6254]">{t.totalsNote}</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Tile label={t.totals.accounts} value={x.accounts_total} detail={t.bannedNote(x.accounts_banned)} />
        <Tile label={t.totals.pets} value={x.pets_total} />
        <Tile label={t.totals.posts} value={x.posts_total} />
        <Tile
          label={t.totals.businesses}
          value={x.businesses_total}
          detail={t.businessesNote(x.businesses_published, x.businesses_verified)}
        />
        <Tile label={t.totals.bookings} value={x.bookings_total} detail={t.bookingsNote(x.bookings_30d)} />
        <Tile label={t.totals.directory} value={x.directory_listings} detail={t.directoryNote} />
      </div>
    </section>
  );
}

const DAILY_SERIES = ["new_accounts", "new_pets", "new_posts", "new_bookings"];

// One small bar chart per series, one bar per day (0195 app_admin_daily). Plain SVG, one flat brand colour; each bar
// carries its day and number as a <title> (hover / long-press) and the whole chart has a text label.
export function DailyChart({ daily, t }) {
  // Day/month in both languages (en-GB and es-AR both read 10/12 as 10 December).
  const fmt = (day) => {
    const [, m, d] = String(day).split("-").map(Number);
    return `${d}/${m}`;
  };
  return (
    <section className="mb-6 rounded-2xl bg-white p-5 shadow" aria-label={t.dailyTitle}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.dailyTitle}</h2>
      <p className="mb-3 text-sm text-[#7A6254]">{t.dailyNote}</p>
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        {DAILY_SERIES.map((key) => {
          const values = daily.map((d) => Number(d[key]) || 0);
          const max = Math.max(1, ...values);
          const sum = values.reduce((a, b) => a + b, 0);
          const w = 300;
          const h = 72;
          const bw = daily.length ? w / daily.length : w;
          return (
            <figure key={key}>
              <figcaption className="mb-1 flex items-baseline justify-between text-sm">
                <span className="font-bold text-[#3B241B]">{t.dailySeries[key]}</span>
                <span className="text-[#7A6254]">{t.dailyTotal(sum)}</span>
              </figcaption>
              <svg
                viewBox={`0 0 ${w} ${h}`}
                className="h-20 w-full"
                role="img"
                aria-label={`${t.dailySeries[key]}: ${t.dailyTotal(sum)}`}
                preserveAspectRatio="none"
              >
                <line x1="0" y1={h - 0.5} x2={w} y2={h - 0.5} stroke="#F5EDE4" />
                {daily.map((d, i) => {
                  const v = values[i];
                  const bh = v === 0 ? 0 : Math.max(2, (v / max) * (h - 4));
                  return (
                    <rect key={d.day} x={i * bw + 1} y={h - bh} width={Math.max(1, bw - 2)} height={bh} rx="1.5" fill="#FF6F61">
                      <title>{`${fmt(d.day)}: ${v}`}</title>
                    </rect>
                  );
                })}
              </svg>
              {daily.length > 0 && (
                <div className="flex justify-between text-[10px] text-[#7A6254]">
                  <span>{fmt(daily[0].day)}</span>
                  <span>{fmt(daily[daily.length - 1].day)}</span>
                </div>
              )}
            </figure>
          );
        })}
      </div>
    </section>
  );
}

// Pets by type (0178 app_admin_pets_by_species). Loads on its own, so it shows even while the main overview is not set up.
export function SpeciesTable({ rows, t }) {
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={t.byType}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.byType}</h2>
      <p className="mb-3 text-sm text-[#7A6254]">{t.byTypeNote}</p>
      {rows.length === 0 ? (
        <p className="text-[#7A6254]">{t.byTypeEmpty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                <th className="py-2 pr-4">{t.byTypeCols.type}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.pets}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.owners}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.newPets}</th>
                <th className="py-2 pr-4 text-right">{t.byTypeCols.posts}</th>
                <th className="py-2 text-right">{t.byTypeCols.routines}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.species} className="border-t border-[#F5EDE4] text-[#3B241B]">
                  <td className="py-2 pr-4 font-bold">{t.species[r.species] ?? r.species}</td>
                  <td className="py-2 pr-4 text-right">{r.pets}</td>
                  <td className="py-2 pr-4 text-right">{r.owners}</td>
                  <td className="py-2 pr-4 text-right">{r.new_pets_30d}</td>
                  <td className="py-2 pr-4 text-right">{r.posts_30d}</td>
                  <td className="py-2 text-right">{r.active_routines}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// Voice & privacy (0190: anonymous voice meter + insights sharing counts). Loads on its own, like Pets by type.
export function VoicePanel({ data, t }) {
  const v = data.voice;
  const c = data.credits;
  const ins = data.insights;
  const providerName = (p) => t.providers[p] ?? p;
  const currentProvider = v?.provider ?? data.provider ?? null;
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={t.voiceTitle}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.voiceTitle}</h2>
      <p className="mb-4 text-sm text-[#7A6254]">{t.voiceNote}</p>
      <p className="mb-4 text-sm text-[#3B241B]">
        <span className="font-bold">{t.voiceProvider}: </span>
        {currentProvider ? providerName(currentProvider) : t.voiceProviderNone}
      </p>
      {data.voiceUnavailable || !v ? (
        <p className="text-[#7A6254]">{t.voiceUnavailable}</p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Tile label={t.takesToday} value={v.today.takes} detail={`${t.failedNote(v.today.failed)} · ${t.d7Takes(v.d7.takes)}`} />
            <Tile label={t.takesMonth} value={v.month.takes} detail={`${t.failedNote(v.month.failed)} · ${t.d30Takes(v.d30.takes)}`} />
            <Tile label={t.minutesMonth} value={v.month.minutes} />
          </div>
          {c && (
            <div className="mt-4 rounded-2xl bg-[#FFF7EF] p-5" data-testid="voice-credit">
              <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{t.creditTitle}</p>
              <p className="mt-1 text-2xl font-bold text-[#3B241B]">{t.creditUsed(c.usedUsd, c.monthlyUsd)}</p>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E7D3C2]"
                role="progressbar"
                aria-label={t.creditTitle}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, c.percent)}
              >
                <div className="h-full rounded-full bg-[#FF6F61]" style={{ width: `${Math.min(100, c.percent)}%` }} />
              </div>
              <p className="mt-2 text-sm text-[#7A6254]">{t.creditDetail(c.percent, c.hoursLeft ?? "—")}</p>
              {c.until && <p className="text-sm text-[#7A6254]">{t.creditUntil(c.until)}</p>}
              <p className="mt-1 text-xs text-[#7A6254]">{t.creditEstimate}</p>
            </div>
          )}
          {v.byProvider.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <p className="mb-2 text-sm font-bold text-[#3B241B]">{t.byProvider}</p>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
                    <th className="py-2 pr-4">{t.byProviderCols.provider}</th>
                    <th className="py-2 pr-4 text-right">{t.byProviderCols.takes}</th>
                    <th className="py-2 pr-4 text-right">{t.byProviderCols.failed}</th>
                    <th className="py-2 text-right">{t.byProviderCols.minutes}</th>
                  </tr>
                </thead>
                <tbody>
                  {v.byProvider.map((p) => (
                    <tr key={p.provider} className="border-t border-[#F5EDE4] text-[#3B241B]">
                      <td className="py-2 pr-4 font-bold">{providerName(p.provider)}</td>
                      <td className="py-2 pr-4 text-right">{p.takes}</td>
                      <td className="py-2 pr-4 text-right">{p.failed}</td>
                      <td className="py-2 text-right">{p.minutes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      <h3 className="mt-6 text-base font-bold text-[#3B241B]">{t.sharingTitle}</h3>
      {data.insightsUnavailable || !ins ? (
        <p className="mt-1 text-[#7A6254]">{t.sharingUnavailable}</p>
      ) : (
        <>
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Tile label={t.sharingOn} value={ins.sharingOn} />
            <Tile label={t.sharingOff} value={ins.sharingOff} />
          </div>
          <p className="mt-2 text-sm text-[#7A6254]">{t.sharingChanged(ins.changed30d)}</p>
        </>
      )}
    </section>
  );
}

function CountTable({ title, cols, rows, t }) {
  if (!rows.length) return null;
  return (
    <div className="mt-4 overflow-x-auto">
      <p className="mb-2 text-sm font-bold text-[#3B241B]">{title}</p>
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="text-xs uppercase tracking-wide text-[#7A6254]">
            {cols.map((c, i) => (
              <th key={c.key} className={`py-2 ${i < cols.length - 1 ? "pr-4" : ""} ${i > 0 ? "text-right" : ""}`}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.category} className="border-t border-[#F5EDE4] text-[#3B241B]">
              {cols.map((c, i) => (
                <td key={c.key} className={`py-2 ${i < cols.length - 1 ? "pr-4" : ""} ${i > 0 ? "text-right" : "font-bold"}`}>
                  {i === 0 ? kindName(r.category, t) : c.format ? c.format(r[c.key]) : r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const kindName = (key, t) => t.kinds[key] ?? String(key).replace(/_/g, " ");

// Behaviour & patterns (0194: anonymous daily counters of Quick add, search, reminders, booking). Loads on its own.
export function BehaviourPanel({ data, t }) {
  if (data.unavailable) {
    return (
      <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={t.behaviourTitle}>
        <h2 className="text-lg font-bold text-[#3B241B]">{t.behaviourTitle}</h2>
        <p className="mt-1 text-[#7A6254]">{t.behaviourUnavailable}</p>
      </section>
    );
  }
  const q = data.quickAdd;
  const total = data.partOfDay.reduce((a, p) => a + p.count, 0);
  const pct = (n) => `${n}%`;
  return (
    <section className="mt-6 rounded-2xl bg-white p-5 shadow" aria-label={t.behaviourTitle}>
      <h2 className="text-lg font-bold text-[#3B241B]">{t.behaviourTitle}</h2>
      <p className="mb-4 text-sm text-[#7A6254]">{t.behaviourNote(data.days)}</p>
      {total === 0 ? (
        <p className="text-[#7A6254]">{t.behaviourEmpty}</p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Tile label={t.qaProposed} value={q.proposed} detail={`${t.qaKept(q.keptPercent, q.saved)} · ${t.qaVoice(q.voicePercent)}`} />
            <Tile label={t.searches} value={data.search.total} detail={t.searchesDetail(data.search.zeroPercent, data.search.voicePercent)} />
            <Tile label={t.bookingsTile} value={data.bookings.booked} detail={t.bookingsDetail(data.bookings.refused)} />
          </div>
          <p className="mt-2 text-sm text-[#7A6254]">{t.qaMissed(q.nothing, q.failed)}</p>
          {data.tried > 0 && <p className="text-sm text-[#7A6254]">{t.tried(data.tried)}</p>}
          <CountTable
            title={t.topLogged}
            t={t}
            rows={data.topLogged}
            cols={[
              { key: "category", label: t.topLoggedCols.kind },
              { key: "count", label: t.topLoggedCols.count },
              { key: "voice", label: t.topLoggedCols.voice },
            ]}
          />
          <CountTable
            title={t.searchByCat}
            t={t}
            rows={data.search.byCategory}
            cols={[
              { key: "category", label: t.searchCols.kind },
              { key: "count", label: t.searchCols.count },
              { key: "zeroPercent", label: t.searchCols.zero, format: pct },
            ]}
          />
          <CountTable
            title={t.bookingsByCat}
            t={t}
            rows={data.bookings.byCategory}
            cols={[
              { key: "category", label: t.bookingCols.kind },
              { key: "count", label: t.bookingCols.count },
              { key: "refused", label: t.bookingCols.refused },
            ]}
          />
          <CountTable
            title={t.remindersTitle}
            t={t}
            rows={data.reminders}
            cols={[
              { key: "category", label: t.topLoggedCols.kind },
              { key: "count", label: t.remindersTitle },
            ]}
          />
          <p className="mt-4 text-sm text-[#7A6254]">
            {t.historyEdit(data.historyEdit.changed, data.historyEdit.empty, data.historyEdit.failed)}
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-bold text-[#3B241B]">{t.whenTitle}</p>
              {data.partOfDay
                .filter((p) => p.count > 0)
                .map((p) => (
                  <div key={p.part} className="mb-2">
                    <div className="flex justify-between text-sm text-[#3B241B]">
                      <span>{t.parts[p.part] ?? p.part}</span>
                      <span>{p.count}</span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#F5EDE4]">
                      <div className="h-full rounded-full bg-[#FF6F61]" style={{ width: `${Math.round((p.count / total) * 100)}%` }} />
                    </div>
                  </div>
                ))}
            </div>
            <div>
              <p className="mb-2 text-sm font-bold text-[#3B241B]">{t.platformsTitle}</p>
              {data.platforms.map((p) => (
                <div key={p.platform} className="flex justify-between text-sm text-[#3B241B]">
                  <span>{p.platform}</span>
                  <span>{p.count}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

export default function OverviewConsole() {
  const [lang, setLang] = useState(detectLang);
  const t = STRINGS[lang];
  const [state, setState] = useState("loading");
  const [data, setData] = useState(null);
  const [speciesRows, setSpeciesRows] = useState(null);
  const [voiceData, setVoiceData] = useState(null);
  const [behaviourData, setBehaviourData] = useState(null);
  const [totalsData, setTotalsData] = useState(null);

  const loadTotals = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/totals?days=30");
      if (!res.ok) return setTotalsData(null);
      const body = await res.json().catch(() => null);
      setTotalsData(body && body.totals && Array.isArray(body.daily) ? body : null);
    } catch {
      setTotalsData(null);
    }
  }, []);

  const loadBehaviour = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/behaviour?days=30");
      if (!res.ok) return setBehaviourData(null);
      const body = await res.json().catch(() => null);
      setBehaviourData(body && typeof body === "object" && (body.unavailable || body.quickAdd) ? body : null);
    } catch {
      setBehaviourData(null);
    }
  }, []);

  const loadVoice = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/voice-usage");
      if (!res.ok) return setVoiceData(null);
      const body = await res.json().catch(() => null);
      setVoiceData(body && typeof body === "object" && "voice" in body ? body : null);
    } catch {
      setVoiceData(null);
    }
  }, []);

  const loadSpecies = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/species");
      if (!res.ok) return setSpeciesRows(null);
      const body = await res.json().catch(() => ({}));
      setSpeciesRows(Array.isArray(body.species) ? body.species : null);
    } catch {
      setSpeciesRows(null);
    }
  }, []);

  const load = useCallback(async () => {
    loadTotals();
    loadSpecies();
    loadVoice();
    loadBehaviour();
    setState("loading");
    try {
      const res = await fetch("/api/admin/overview");
      if (res.status === 401) return setState("unauth");
      if (res.status === 403) return setState("forbidden");
      if (!res.ok) return setState("error");
      const body = await res.json().catch(() => ({}));
      if (body.unavailable) return setState("unavailable");
      setData(body);
      setState("ok");
    } catch {
      setState("error");
    }
  }, [loadTotals, loadSpecies, loadVoice, loadBehaviour]);

  useEffect(() => {
    load();
  }, [load]);

  const c = data?.counts ?? {};
  const oldest = ageText(data?.oldest_open_report_at, t);

  return (
    <div className="min-h-screen w-full bg-[#FFF7EF] p-4 sm:p-8">
      <div className="mx-auto w-full max-w-5xl">
        <AdminConsoleNav active="overview" lang={lang} />
        <header className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#3B241B]">{t.title}</h1>
            <p className="mt-1 text-sm text-[#7A6254]">{t.subtitle}</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={load}
              className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
            >
              {t.refresh}
            </button>
            <button
              type="button"
              onClick={() => setLang((l) => (l === "en" ? "es" : "en"))}
              aria-label="Toggle language"
              className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-[#7A6254] ring-1 ring-[#E7D3C2]"
            >
              {t.langToggle}
            </button>
          </div>
        </header>

        {totalsData && <TotalsPanel totals={totalsData.totals} t={t} />}
        {totalsData && <DailyChart daily={totalsData.daily} t={t} />}
        {state === "loading" && <p className="text-[#7A6254]">{t.loading}</p>}
        {state === "unauth" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="mb-4 text-[#3B241B]">{t.signInPrompt}</p>
            <a href={SIGN_IN_HREF("/overview")} className="inline-block rounded-xl bg-[#FF6F61] px-4 py-3 font-bold text-white">
              {t.goToSignIn}
            </a>
          </div>
        )}
        {state === "forbidden" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#3B241B]">{t.noAccess}</p>
          </div>
        )}
        {state === "unavailable" && (
          <div className="rounded-2xl bg-white p-8 text-center shadow">
            <p className="text-[#7A6254]">{t.unavailable}</p>
          </div>
        )}
        {state === "error" && (
          <div className="rounded-2xl bg-white p-6 text-center shadow">
            <p className="mb-3 text-[#3B241B]">{t.loadError}</p>
            <button type="button" onClick={load} className="rounded-xl bg-[#FF6F61] px-4 py-2 font-bold text-white">
              {t.retry}
            </button>
          </div>
        )}
        {state === "ok" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Tile
              label={t.newUsers}
              value={c.new_users_24h}
              detail={`${t.h24} · ${t.d7}: ${c.new_users_7d} · ${t.d30}: ${c.new_users_30d}`}
            />
            <Tile label={t.seenUsers} value={c.seen_users_7d} detail={`${t.d7} · ${t.d30}: ${c.seen_users_30d}. ${t.seenNote}`} />
            <Tile label={t.posts} value={c.posts_total} detail={`${t.total} · ${t.today}: ${c.posts_24h}`} />
            <Tile label={t.openReports} value={c.open_reports} />
            <Tile label={t.oldestOpen} value={oldest ? t.ago(oldest) : t.none} />
            <Tile label={t.pendingRequests} value={c.pending_business_requests} />
          </div>
        )}
        {speciesRows && <SpeciesTable rows={speciesRows} t={t} />}
        {voiceData && <VoicePanel data={voiceData} t={t} />}
        {behaviourData && <BehaviourPanel data={behaviourData} t={t} />}
      </div>
    </div>
  );
}
