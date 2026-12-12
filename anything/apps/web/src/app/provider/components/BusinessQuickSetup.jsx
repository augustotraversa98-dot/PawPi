import { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Globe, Loader2, MessageSquare, Mic, Square, Wand2, X, Plus } from "lucide-react";
import { toast } from "sonner";
import {
  useBusinessImport,
  useBusinessTranscribe,
  useUpdateProviderProfile,
  useCreateLocation,
  useCreateAvailabilityWindow,
  useCreateService,
  useCreateShopProduct,
  useSaveProviderSite,
} from "../hooks/useProviders";
import { normalizeHex, textOn, tint } from "@/lib/sites/brand";
import ImageUploader from "./ImageUploader";
import { COLORS } from "../lib/colors";
import { WEEKDAYS, weekdayName } from "../lib/hours";
import { dollarsToCents, importedPriceToInput, parseDurationMin } from "../lib/money";
import { canRecord, startRecording } from "../lib/wavRecorder";
import setupCopy from "../i18n/businessSetup";
import catalogCopy from "../i18n/catalogImport";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { fill } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";

// BusinessQuickSetup — "Set up your business for you". The business either gives its website (we read the public pages)
// or talks / types about itself (each voice take is transcribed and appended to an editable box). The server proposes a
// draft profile; NOTHING is saved until the business accepts a part, and each part is saved through the existing
// owner routes (profile PATCH, locations, availability windows, services, shop products), so validation + RLS apply.
// The last part OFFERS the business its own website (PawPi Site, /sitio/<slug>): "Create a website from everything you
// added? Yes / No". Nothing is built unless they say yes. On yes we ask for their branding: colour (pre-filled from their
// old website, or what they said), logo, look, a tagline and an about text, and point them to add photos of products and
// pets for adoption. Saving keeps it a DRAFT; publishing stays an explicit step on My website, after the preview.

const SITE_THEMES = ["calido", "clinico", "jugueton"]; // i18n-ok: theme ids; the labels come from t.site.looks
const TABS = ["website", "talk"]; // i18n-ok: tab ids; the labels come from t.tabs
const MAX_TAKE_SECONDS = 55; // the server allows 60 by default; stop a little early so a take is never refused

const cell =
  "rounded-lg border-2 border-[#FFD9B3] bg-white px-2 py-1.5 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";
const pill = "inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold disabled:opacity-60";

// The draft's weekly hours → the locations hours_json shape ({ mon: {open, close} | [ranges] }).
function hoursJson(rows) {
  const out = {};
  for (const r of rows) {
    const key = WEEKDAYS[r.weekday]?.key;
    if (!key || !r.start || !r.end) continue;
    const range = { open: r.start, close: r.end };
    out[key] = out[key] ? [].concat(out[key], range) : range;
  }
  return out;
}

export default function BusinessQuickSetup({ providerId, provider }) {
  const { t, lang } = useProviderCopy(setupCopy);
  const { t: tc } = useProviderCopy(catalogCopy);
  const failed = (err, fallback) => serverErrorMessage(err, lang, fallback, setupCopy);

  const importer = useBusinessImport(providerId);
  const transcriber = useBusinessTranscribe(providerId);
  const updateProfile = useUpdateProviderProfile(providerId);
  const createLocation = useCreateLocation(providerId);
  const createWindow = useCreateAvailabilityWindow(providerId);
  const createService = useCreateService(providerId);
  const createProduct = useCreateShopProduct(providerId);
  const saveSite = useSaveProviderSite(providerId);

  const [tab, setTab] = useState(provider?.website_url ? "website" : "talk");
  const [url, setUrl] = useState(provider?.website_url ?? "");
  const [text, setText] = useState("");
  const [recording, setRecording] = useState(null); // { handle, startedAt }
  const [elapsed, setElapsed] = useState(0);
  const [result, setResult] = useState(null); // { pages, description, contact, links, hours, rows }
  const [done, setDone] = useState({}); // section → "applied" | "skipped"
  const [notConfigured, setNotConfigured] = useState(false);
  const [siteOffer, setSiteOffer] = useState(null); // null = asking, "yes" = branding step
  const stopRef = useRef(null);

  useEffect(() => {
    if (!url && provider?.website_url) setUrl(provider.website_url);
  }, [provider?.website_url]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recording timer + auto-stop at the cap.
  useEffect(() => {
    if (!recording) return undefined;
    const timer = setInterval(() => {
      const secs = Math.floor((Date.now() - recording.startedAt) / 1000);
      setElapsed(secs);
      if (secs >= MAX_TAKE_SECONDS) stopRef.current?.();
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => () => recording?.handle?.cancel?.(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const onStartRecording = async () => {
    try {
      const handle = await startRecording();
      setElapsed(0);
      setRecording({ handle, startedAt: Date.now() });
    } catch {
      toast.error(t.talk.micDenied);
    }
  };

  const onStopRecording = async () => {
    const current = recording;
    if (!current) return;
    setRecording(null);
    let audio;
    try {
      audio = await current.handle.stop();
    } catch {
      toast.error(t.talk.transcribeFailed);
      return;
    }
    transcriber.mutate(
      { audio, language: lang },
      {
        onSuccess: (data) => {
          const said = String(data?.text ?? "").trim();
          if (!said) {
            toast.error(data?.degraded ? t.talk.transcribeFailed : t.talk.heardNothing);
            return;
          }
          setText((prev) => (prev.trim() ? `${prev.trim()}\n${said}` : said));
        },
        onError: (err) => toast.error(err?.status === 503 ? t.talk.voiceUnavailable : failed(err, t.talk.transcribeFailed)),
      },
    );
  };
  stopRef.current = onStopRecording;

  const onPropose = (body) => {
    setNotConfigured(false);
    importer.mutate(
      { ...body, locale: lang },
      {
        onSuccess: (data) => {
          const d = data?.draft ?? {};
          if (!data?.found) {
            toast.info(t.nothingFound);
            setResult(null);
            return;
          }
          setDone({});
          setSiteOffer(null);
          const theme = d.site_theme || (provider?.provider_type === "vet" ? "clinico" : "calido"); // i18n-ok: ids
          setResult({
            site: {
              logo: provider?.logo_url ?? "",
              tagline: d.tagline ?? "",
              about: d.description ?? "",
              color: normalizeHex(d.brand_color) ?? "",
              theme,
            },
            pages: data.pages ?? [],
            description: d.description ?? "",
            contact: { address: d.address ?? "", phone: d.phone ?? "" },
            links: { instagram_url: d.instagram_url ?? "", facebook_url: d.facebook_url ?? "" },
            hours: (d.hours ?? []).map((h, i) => ({ key: `h${i}`, ...h })),
            rows: [
              ...(d.services ?? []).map((s, i) => ({
                key: `s${i}`,
                kind: "service",
                name: s.name ?? "",
                price: importedPriceToInput(s.price, lang),
                priceNote: s.price_note ?? "",
                duration: s.duration_min != null ? String(s.duration_min) : "",
                description: s.description ?? "",
                status: "pending",
              })),
              ...(d.products ?? []).map((p, i) => ({
                key: `p${i}`,
                kind: "product",
                name: p.name ?? "",
                price: importedPriceToInput(p.price, lang),
                description: p.description ?? "",
                status: "pending",
              })),
            ],
          });
        },
        onError: (err) => {
          if (err?.status === 503) setNotConfigured(true);
          else if (err?.code === "website_blocked") toast.error(t.website.blocked);
          else if (err?.code === "website_unreachable") toast.error(t.website.unreachable);
          else toast.error(failed(err, t.failed));
        },
      },
    );
  };

  const patch = (path, value) => setResult((prev) => ({ ...prev, [path]: value }));
  const mark = (section, status) => setDone((prev) => ({ ...prev, [section]: status }));
  const setRow = (key, change) =>
    setResult((prev) => ({ ...prev, rows: prev.rows.map((r) => (r.key === key ? { ...r, ...change } : r)) }));

  // --- accept each part through the existing owner routes ---------------------------------------------------------

  const acceptDescription = () =>
    updateProfile.mutate(
      { bio: result.description.trim() },
      {
        onSuccess: () => { toast.success(t.done.description); mark("description", "applied"); },
        onError: (err) => toast.error(failed(err, t.errors.description)),
      },
    );

  const acceptLinks = () => {
    const changes = {};
    for (const [k, v] of Object.entries(result.links)) if (v.trim()) changes[k] = v.trim();
    updateProfile.mutate(changes, {
      onSuccess: () => { toast.success(t.done.links); mark("links", "applied"); },
      onError: (err) => toast.error(failed(err, t.errors.links)),
    });
  };

  const acceptContact = () =>
    createLocation.mutate(
      {
        name: provider?.name || undefined,
        address: result.contact.address.trim() || undefined,
        phone: result.contact.phone.trim() || undefined,
        hours_json: result.hours.length ? hoursJson(result.hours) : undefined,
      },
      {
        onSuccess: () => { toast.success(t.done.contact); mark("contact", "applied"); },
        onError: (err) => toast.error(failed(err, t.errors.contact)),
      },
    );

  const acceptHours = async () => {
    try {
      for (const h of result.hours) {
        if (!h.start || !h.end || h.start >= h.end) continue;
        // eslint-disable-next-line no-await-in-loop
        await createWindow.mutateAsync({ weekday: h.weekday, start_time: h.start, end_time: h.end });
      }
      toast.success(t.done.hours);
      mark("hours", "applied");
    } catch (err) {
      toast.error(failed(err, t.errors.hours));
    }
  };

  const acceptSite = async () => {
    const site = result.site;
    if (site.logo && site.logo !== (provider?.logo_url ?? "")) {
      try {
        await updateProfile.mutateAsync({ logo_url: site.logo });
      } catch (err) {
        toast.error(failed(err, t.errors.site));
        return;
      }
    }
    const changes = {
      theme: site.theme,
      tagline: site.tagline.trim() || null,
      about: site.about.trim() || null,
      brand_color: normalizeHex(site.color),
    };
    saveSite.mutate(changes, {
      onSuccess: (data) => {
        toast.success(t.done.site);
        if (data?.brand_color_unavailable && changes.brand_color) toast.info(t.site.colourLater);
        mark("site", "applied");
      },
      onError: (err) => toast.error(err?.status === 503 ? t.site.unavailable : failed(err, t.errors.site)),
    });
  };

  const applyRow = async (row) => {
    if (!row.name?.trim()) {
      toast.error(tc.nameRequired);
      return false;
    }
    const price = dollarsToCents(row.price, lang);
    if (price.error) {
      toast.error(price.error);
      return false;
    }
    try {
      if (row.kind === "service") {
        const dur = parseDurationMin(row.duration, lang);
        if (dur.error) {
          toast.error(dur.error);
          return false;
        }
        await createService.mutateAsync({
          name: row.name.trim(),
          description: row.description?.trim() || undefined,
          price_cents: price.cents ?? null,
          duration_min: dur.value ?? null,
        });
        toast.success(fill(tc.serviceAdded, { name: row.name.trim() }));
      } else {
        await createProduct.mutateAsync({
          name: row.name.trim(),
          description: row.description?.trim() || undefined,
          price_cents: price.cents ?? 0,
        });
        toast.success(fill(tc.productAdded, { name: row.name.trim() }));
      }
      setRow(row.key, { status: "applied" });
      return true;
    } catch (err) {
      toast.error(failed(err, row.kind === "service" ? tc.serviceFailed : tc.productFailed));
      return false;
    }
  };

  const applyAll = async () => {
    for (const row of result.rows.filter((r) => r.status === "pending")) {
      // eslint-disable-next-line no-await-in-loop
      if (!(await applyRow(row))) break;
    }
  };

  const saving =
    saveSite.isPending ||
    updateProfile.isPending || createLocation.isPending || createWindow.isPending || createService.isPending || createProduct.isPending;
  const pendingRows = result?.rows.filter((r) => r.status === "pending") ?? [];
  const busy = importer.isPending;
  const voice = canRecord();

  return (
    <div className="rounded-2xl border border-[#FFD9B3] bg-[#FFFBF5] p-5">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ backgroundColor: COLORS.peach }}>
          <Wand2 className="h-4 w-4" style={{ color: COLORS.terracotta }} />
        </div>
        <div className="flex-1">
          <p className="text-sm font-bold text-[#3B241B]">{t.title}</p>
          <p className="text-xs text-[#7A6254]">{t.subtitle}</p>
        </div>
      </div>

      <div className="mt-4 flex gap-2" role="tablist">
        {TABS.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className="rounded-xl border-2 px-3 py-1.5 text-sm font-semibold"
            style={
              tab === key
                ? { borderColor: COLORS.coral, backgroundColor: COLORS.coral, color: "#fff" }
                : { borderColor: COLORS.peach, color: COLORS.terracotta }
            }
          >
            {/* The microphone icon belongs to the one "dictate" button below, not to the tab (two mics read as two
                ways to speak). */}
            {key === "website" ? <Globe className="mr-1 inline h-4 w-4" /> : <MessageSquare className="mr-1 inline h-4 w-4" />}
            {t.tabs[key]}
          </button>
        ))}
      </div>

      {tab === "website" ? (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) onPropose({ source: "website", url: url.trim() });
          }}
        >
          <label className="mb-1 block text-xs font-semibold text-[#7A6254]" htmlFor="qs-url">{t.website.label}</label>
          <div className="flex flex-wrap gap-2">
            <input
              id="qs-url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={t.website.placeholder}
              inputMode="url"
              className={`${cell} min-w-[14rem] flex-1`}
            />
            <button type="submit" disabled={busy || !url.trim()} className={`${pill} text-white`} style={{ backgroundColor: COLORS.coral }}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Globe className="h-3.5 w-3.5" />}
              {busy ? t.reading : t.website.action}
            </button>
          </div>
          <p className="mt-2 text-xs text-[#7A6254]">{t.website.hint}</p>
        </form>
      ) : (
        <div className="mt-4">
          <label className="mb-1 block text-xs font-semibold text-[#7A6254]" htmlFor="qs-text">{t.talk.label}</label>
          <textarea
            id="qs-text"
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t.talk.placeholder}
            maxLength={20000}
            className={`${cell} w-full resize-y`}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {voice &&
              (recording ? (
                <button type="button" onClick={onStopRecording} className={`${pill} text-white`} style={{ backgroundColor: COLORS.terracotta }}>
                  <Square className="h-3.5 w-3.5" />
                  {fill(t.talk.stop, { seconds: String(Math.max(0, MAX_TAKE_SECONDS - elapsed)) })}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onStartRecording}
                  disabled={transcriber.isPending}
                  className={`${pill} border-2`}
                  style={{ borderColor: COLORS.coral, color: COLORS.terracotta }}
                >
                  {transcriber.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mic className="h-3.5 w-3.5" />}
                  {transcriber.isPending ? t.talk.transcribing : t.talk.record}
                </button>
              ))}
            <button
              type="button"
              disabled={busy || !text.trim() || !!recording || transcriber.isPending}
              onClick={() => onPropose({ source: "speech", text: text.trim() })}
              className={`${pill} text-white`}
              style={{ backgroundColor: COLORS.coral }}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wand2 className="h-3.5 w-3.5" />}
              {busy ? t.reading : t.talk.action}
            </button>
          </div>
          {voice && <p className="mt-2 text-xs text-[#7A6254]">{fill(t.talk.recordHint, { seconds: String(MAX_TAKE_SECONDS) })}</p>}
        </div>
      )}

      {notConfigured && <p className="mt-3 text-sm text-[#7A6254]">{t.notConfigured}</p>}

      {result && (
        <div className="mt-5 space-y-4">
          <p className="text-sm font-semibold text-[#3B241B]">{t.review.heading}</p>
          {result.pages.length > 0 && (
            <p className="break-all text-xs text-[#B8A99D]">{fill(t.review.pages, { pages: result.pages.join(", ") })}</p>
          )}

          {result.description && (
            <Section title={t.review.description} status={done.description} t={t}
              onAccept={acceptDescription} onSkip={() => mark("description", "skipped")} saving={saving}>
              <textarea rows={3} value={result.description} onChange={(e) => patch("description", e.target.value)}
                aria-label={t.review.description} className={`${cell} w-full resize-y`} />
            </Section>
          )}

          {(result.contact.address || result.contact.phone) && (
            <Section title={t.review.contact} status={done.contact} t={t}
              onAccept={acceptContact} onSkip={() => mark("contact", "skipped")} saving={saving}>
              <div className="flex flex-wrap gap-2">
                <input value={result.contact.address} placeholder={t.review.address} aria-label={t.review.address}
                  onChange={(e) => patch("contact", { ...result.contact, address: e.target.value })} className={`${cell} min-w-[14rem] flex-1`} />
                <input value={result.contact.phone} placeholder={t.review.phone} aria-label={t.review.phone}
                  onChange={(e) => patch("contact", { ...result.contact, phone: e.target.value })} className={`${cell} w-48`} />
              </div>
            </Section>
          )}

          {(result.links.instagram_url || result.links.facebook_url) && (
            <Section title={t.review.links} status={done.links} t={t}
              onAccept={acceptLinks} onSkip={() => mark("links", "skipped")} saving={saving}>
              <div className="flex flex-wrap gap-2">
                {Object.keys(result.links).map((k) => (
                  <input key={k} value={result.links[k]} aria-label={k === "instagram_url" ? t.review.instagram : t.review.facebook}
                    placeholder={k === "instagram_url" ? t.review.instagram : t.review.facebook}
                    onChange={(e) => patch("links", { ...result.links, [k]: e.target.value })} className={`${cell} min-w-[12rem] flex-1`} />
                ))}
              </div>
            </Section>
          )}

          {result.hours.length > 0 && (
            <Section title={t.review.hours} status={done.hours} t={t}
              onAccept={acceptHours} onSkip={() => mark("hours", "skipped")} saving={saving}>
              <div className="space-y-1.5">
                {result.hours.map((h) => {
                  const day = weekdayName(WEEKDAYS[h.weekday].key, lang);
                  const set = (change) => patch("hours", result.hours.map((x) => (x.key === h.key ? { ...x, ...change } : x)));
                  return (
                    <div key={h.key} className="flex items-center gap-2 text-sm text-[#3B241B]">
                      <span className="w-12 font-semibold">{day}</span>
                      <input type="time" value={h.start} onChange={(e) => set({ start: e.target.value })}
                        aria-label={fill(t.review.startAria, { day })} className={cell} />
                      <span>–</span>
                      <input type="time" value={h.end} onChange={(e) => set({ end: e.target.value })}
                        aria-label={fill(t.review.endAria, { day })} className={cell} />
                      <button type="button" aria-label={t.review.removeAria}
                        onClick={() => patch("hours", result.hours.filter((x) => x.key !== h.key))}
                        className="rounded-lg p-1 text-[#7A6254] hover:bg-[#FFF7EF]">
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </Section>
          )}

          {result.rows.length > 0 && (
            <div className="rounded-xl border border-[#FFD9B3] bg-white p-3">
              <div className="mb-2 flex items-center gap-2">
                <p className="flex-1 text-sm font-bold text-[#3B241B]">{t.review.catalog}</p>
                {pendingRows.length > 1 && (
                  <button type="button" onClick={applyAll} disabled={saving} className={`${pill} text-white`} style={{ backgroundColor: COLORS.coral }}>
                    <Plus className="h-3.5 w-3.5" />
                    {fill(t.review.addAll, { count: String(pendingRows.length) })}
                  </button>
                )}
              </div>
              <div className="space-y-2">
                {result.rows.map((row) => (
                  <CatalogRow key={row.key} row={row} t={t} tc={tc} saving={saving}
                    onChange={(change) => setRow(row.key, change)}
                    onApply={() => applyRow(row)}
                    onSkip={() => setRow(row.key, { status: "skipped" })} />
                ))}
              </div>
            </div>
          )}

          <SiteDraft
            site={result.site}
            name={provider?.name || ""}
            status={done.site}
            offer={siteOffer}
            onYes={() => setSiteOffer("yes")}
            t={t}
            saving={saving}
            onChange={(change) => patch("site", { ...result.site, ...change })}
            onAccept={acceptSite}
            onSkip={() => mark("site", "skipped")}
          />
        </div>
      )}
    </div>
  );
}

// The business's own website, drafted from what we read. A small live sample shows the colour and look before saving.
function SiteDraft({ site, name, status, offer, onYes, t, saving, onChange, onAccept, onSkip }) {
  if (status === "skipped") return null;
  const s = t.site;
  if (status !== "applied" && offer !== "yes") {
    return (
      <div className="rounded-xl border-2 p-3" style={{ borderColor: COLORS.peach, backgroundColor: COLORS.cream }}>
        <p className="text-sm font-bold text-[#3B241B]">{s.offer}</p>
        <p className="mt-1 text-xs text-[#7A6254]">{s.offerHint}</p>
        <div className="mt-3 flex gap-2">
          <button type="button" onClick={onYes} className={`${pill} text-white`} style={{ backgroundColor: COLORS.coral }}>
            <Check className="h-3.5 w-3.5" />
            {s.yes}
          </button>
          <button type="button" onClick={onSkip} className={`${pill} border border-[#FFD9B3] bg-white font-semibold text-[#7A6254]`}>
            <X className="h-3.5 w-3.5" />
            {s.no}
          </button>
        </div>
      </div>
    );
  }
  const colour = normalizeHex(site.color);
  const accent = colour ?? (site.theme === "clinico" ? COLORS.brown : COLORS.coral);
  const hero = colour ? tint(colour) : site.theme === "jugueton" ? "#FFD9B3" : site.theme === "clinico" ? "#FFF7EF" : "#F8EBDD";
  if (status === "applied") {
    return (
      <div className="rounded-xl border border-[#FFD9B3] bg-white p-3">
        <p className="flex items-center gap-2 text-sm font-bold text-[#3B241B]">
          <Check className="h-4 w-4" style={{ color: COLORS.terracotta }} />
          {s.saved}
        </p>
        <a href="/provider/site" className={`${pill} mt-2 text-white`} style={{ backgroundColor: COLORS.coral }}>
          <ExternalLink className="h-3.5 w-3.5" />
          {s.reviewAndPublish}
        </a>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-[#FFD9B3] bg-white p-3">
      <div className="mb-1 flex items-center gap-2">
        <p className="flex-1 text-sm font-bold text-[#3B241B]">{s.heading}</p>
        <button type="button" onClick={onAccept} disabled={saving} className={`${pill} text-white`} style={{ backgroundColor: COLORS.coral }}>
          <Check className="h-3.5 w-3.5" />
          {s.accept}
        </button>
      </div>
      <p className="mb-3 text-xs text-[#7A6254]">{s.explain}</p>

      <div className="mb-3 overflow-hidden rounded-xl border border-[#F0E0D0]" aria-hidden="true">
        <div className="flex items-center gap-3 px-4 py-4" style={{ backgroundColor: hero }}>
          {site.logo && <img src={site.logo} alt="" className="h-12 w-12 shrink-0 rounded-full border-2 border-white object-cover" />}
          <div>
          <p className="text-lg font-extrabold tracking-tight text-[#3B241B]">{name || s.yourBusiness}</p>
          {site.tagline.trim() && <p className="mt-1 text-sm text-[#3B241B]">{site.tagline.trim()}</p>}
          <span className="mt-3 inline-block rounded-full px-4 py-1.5 text-xs font-extrabold"
            style={{ backgroundColor: accent, color: textOn(accent) }}>
            {s.sampleButton}
          </span>
          </div>
        </div>
      </div>

      <p className="mb-1 text-xs font-semibold text-[#7A6254]">{s.logo}</p>
      <div className="mb-3">
        <ImageUploader value={site.logo ? [site.logo] : []} max={1} label={s.logo}
          onChange={(urls) => onChange({ logo: urls[0] ?? "" })} />
      </div>

      <label className="mb-1 block text-xs font-semibold text-[#7A6254]" htmlFor="qs-tagline">{s.tagline}</label>
      <input id="qs-tagline" value={site.tagline} maxLength={140} onChange={(e) => onChange({ tagline: e.target.value })}
        placeholder={s.taglinePlaceholder} className={`${cell} mb-2 w-full`} />
      <label className="mb-1 block text-xs font-semibold text-[#7A6254]" htmlFor="qs-about">{s.about}</label>
      <textarea id="qs-about" rows={3} value={site.about} maxLength={2000} onChange={(e) => onChange({ about: e.target.value })}
        className={`${cell} mb-2 w-full resize-y`} />

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs font-semibold text-[#7A6254]">
          <input type="color" value={colour ?? "#ff6f61"} onChange={(e) => onChange({ color: e.target.value })}
            aria-label={s.colour} className="h-8 w-10 cursor-pointer rounded border border-[#FFD9B3] bg-white" />
          {colour ? s.colour : s.colourNone}
        </label>
        {colour && (
          <button type="button" onClick={() => onChange({ color: "" })} className="text-xs font-semibold text-[#7A6254] underline">
            {s.colourReset}
          </button>
        )}
        <span className="ml-auto flex gap-1" role="group" aria-label={s.look}>
          {SITE_THEMES.map((key) => (
            <button key={key} type="button" aria-pressed={site.theme === key} onClick={() => onChange({ theme: key })}
              className="rounded-full px-3 py-1 text-xs font-semibold"
              style={site.theme === key
                ? { backgroundColor: COLORS.brown, color: COLORS.cream }
                : { border: "1px solid #F0E0D0", color: COLORS.brown, background: "#FFF7EF" }}>
              {s.looks[key]}
            </button>
          ))}
        </span>
      </div>

      <div className="mt-3 rounded-lg bg-[#FFF7EF] p-2.5 text-xs text-[#3B241B]">
        <p className="font-semibold">{s.photos}</p>
        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
          <a href="/provider/shop" className="font-bold underline">{s.photosProducts}</a>
          <a href="/provider/adoption" className="font-bold underline">{s.photosAdoption}</a>
          <a href="/provider/services" className="font-bold underline">{s.photosServices}</a>
        </p>
      </div>
    </div>
  );
}

function Section({ title, status, t, onAccept, onSkip, saving, children }) {
  if (status === "skipped") return null;
  return (
    <div className="rounded-xl border border-[#FFD9B3] bg-white p-3">
      <div className="mb-2 flex items-center gap-2">
        <p className="flex-1 text-sm font-bold text-[#3B241B]">{title}</p>
        {status === "applied" ? (
          <span className="inline-flex items-center gap-1 text-xs font-bold" style={{ color: COLORS.terracotta }}>
            <Check className="h-3.5 w-3.5" />
            {t.review.accepted}
          </span>
        ) : (
          <>
            <button type="button" onClick={onAccept} disabled={saving} className={`${pill} text-white`} style={{ backgroundColor: COLORS.coral }}>
              <Check className="h-3.5 w-3.5" />
              {t.review.accept}
            </button>
            <button type="button" onClick={onSkip} className={`${pill} border border-[#FFD9B3] bg-[#FFF7EF] font-semibold text-[#7A6254]`}>
              <X className="h-3.5 w-3.5" />
              {t.review.skip}
            </button>
          </>
        )}
      </div>
      {status !== "applied" && children}
    </div>
  );
}

function CatalogRow({ row, t, tc, saving, onChange, onApply, onSkip }) {
  if (row.status === "skipped") return null;
  if (row.status === "applied") {
    return (
      <p className="flex items-center gap-2 text-sm text-[#7A6254]">
        <Check className="h-4 w-4" style={{ color: COLORS.terracotta }} />
        {row.name}
      </p>
    );
  }
  return (
    <div className="rounded-lg border border-[#FFE7D1] p-2">
      <div className="mb-2 flex items-center gap-2">
        <span className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase" style={{ backgroundColor: COLORS.peach, color: COLORS.terracotta }}>
          {tc.kinds[row.kind] ?? row.kind}
        </span>
        <input value={row.name} onChange={(e) => onChange({ name: e.target.value })} placeholder={tc.row.namePlaceholder}
          aria-label={tc.row.nameAria} className={`${cell} flex-1`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input value={row.price} onChange={(e) => onChange({ price: e.target.value })} placeholder={tc.row.pricePlaceholder}
          aria-label={tc.row.priceAria} inputMode="decimal" className={`${cell} w-28`} />
        {row.kind === "service" && (
          <input value={row.duration} onChange={(e) => onChange({ duration: e.target.value })} placeholder={tc.row.durationPlaceholder}
            aria-label={tc.row.durationAria} inputMode="numeric" className={`${cell} w-20`} />
        )}
        <input value={row.description} onChange={(e) => onChange({ description: e.target.value })}
          placeholder={tc.row.descriptionPlaceholder} aria-label={tc.row.descriptionAria} className={`${cell} min-w-[8rem] flex-1`} />
        <button type="button" onClick={onApply} disabled={saving} className={`${pill} text-white`} style={{ backgroundColor: COLORS.coral }}>
          <Check className="h-3.5 w-3.5" />
          {t.review.accept}
        </button>
        <button type="button" onClick={onSkip} className={`${pill} border border-[#FFD9B3] bg-[#FFF7EF] font-semibold text-[#7A6254]`}>
          <X className="h-3.5 w-3.5" />
          {t.review.skip}
        </button>
      </div>
      {row.priceNote && <p className="mt-1 text-xs text-[#B8A99D]">{fill(t.review.priceNote, { note: row.priceNote })}</p>}
    </div>
  );
}
