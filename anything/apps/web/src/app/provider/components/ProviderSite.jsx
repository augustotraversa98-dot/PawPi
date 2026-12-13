import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Globe, Loader2, ExternalLink, Copy, Check, AlertCircle, RefreshCw, Monitor, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { COLORS } from "../lib/colors";
import siteCopy from "../i18n/site";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { plural } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import ProviderSiteAssistant from "./ProviderSiteAssistant";
import { contrastRatio, normalizeHex, suggestSecond } from "@/lib/sites/brand";
import { DEFAULT_FONT_PAIR, FONT_PAIR_KEYS, fontFaces, fontPairLabel } from "@/lib/sites/fonts";

// /provider/site — PawPi Sites, Phase 1. The business's website is generated from its PawPi data (services,
// products, hours, reviews); here the owner picks a look, adds a tagline / about text / WhatsApp, previews it and
// publishes it at www.pawpi.info/sitio/<slug>. The preview is the server-rendered page in a sandboxed srcdoc frame
// (the page sends X-Frame-Options: DENY, so it cannot be framed by URL). No fake data: what is missing is listed.

const THEMES = ["calido", "clinico", "jugueton"];
const siteKey = (providerId) => ["provider-site", String(providerId ?? "")];

async function getJson(url, init) {
  const res = await fetch(url, init);
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (!res.ok) {
    // i18n-ok: serverErrorMessage shows the screen's own text for this one
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export default function ProviderSite({ providerId }) {
  const { t, lang } = useProviderCopy(siteCopy);
  const queryClient = useQueryClient();
  const site = useQuery({
    queryKey: siteKey(providerId),
    queryFn: () => getJson(`/api/providers/${providerId}/site`),
    enabled: providerId != null && providerId !== "",
  });
  const [previewLang, setPreviewLang] = useState(lang);
  const [previewNonce, setPreviewNonce] = useState(0);

  const save = useMutation({
    mutationFn: (changes) =>
      getJson(`/api/providers/${providerId}/site`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
      }),
    onSuccess: (data) => {
      queryClient.setQueryData(siteKey(providerId), data);
      setPreviewNonce((n) => n + 1);
    },
  });

  const errorText = (error, fallback) =>
    error?.status === 403 ? t.readOnly : serverErrorMessage(error, lang, fallback, siteCopy);

  const header = (
    <div className="mb-6 flex items-center gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ backgroundColor: COLORS.peach }}>
        <Globe className="h-5 w-5" style={{ color: COLORS.terracotta }} />
      </div>
      <div>
        <h1 className="text-xl font-bold text-[#3B241B]">{t.title}</h1>
        <p className="text-sm text-[#7A6254]">{t.subtitle}</p>
      </div>
    </div>
  );

  if (site.isLoading) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-5 md:px-6 md:py-8">
        {header}
        <p className="flex items-center gap-2 text-sm text-[#7A6254]">
          <Loader2 className="h-4 w-4 animate-spin" /> {t.loading}
        </p>
      </div>
    );
  }
  if (site.isError || !site.data) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-5 md:px-6 md:py-8">
        {header}
        <p className="text-sm text-[#3B241B]">{errorText(site.error, t.preview.error)}</p>
      </div>
    );
  }

  const data = site.data;
  if (!data.available) {
    return (
      <div className="mx-auto w-full max-w-5xl px-4 py-5 md:px-6 md:py-8">
        {header}
        <p className="rounded-2xl border border-[#F0E0D0] bg-[#FFFCF8] p-5 text-sm text-[#3B241B]">{t.notAvailable}</p>
      </div>
    );
  }

  const live = data.site.status === "live";
  const providerPublished = data.provider_status === "published";

  const toggleLive = () =>
    save.mutate(
      { status: live ? "draft" : "live" },
      {
        onSuccess: () => toast.success(live ? t.unpublished : t.published),
        onError: (e) => toast.error(errorText(e, t.form.saveError)),
      },
    );

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-8 pt-2 md:px-8 md:pt-3">
      {header}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-5">
          <StatusCard
            t={t}
            data={data}
            live={live}
            providerPublished={providerPublished}
            busy={save.isPending}
            onToggle={toggleLive}
          />
          <ProviderSiteAssistant
            t={t}
            lang={lang}
            providerId={providerId}
            errorText={errorText}
            site={data.site}
            counts={data.counts}
            onApplied={() => {
              queryClient.invalidateQueries({ queryKey: siteKey(providerId) });
              setPreviewNonce((n) => n + 1);
            }}
          />
          <Checklist t={t} lang={lang} counts={data.counts} />
          <ThemePicker
            t={t}
            value={data.site.theme}
            brandColor={data.site.brand_color}
            accentColor={data.site.accent_color}
            fontPair={data.site.font_pair}
            disabled={save.isPending}
            onChange={(theme) => save.mutate({ theme }, { onError: (e) => toast.error(errorText(e, t.form.saveError)) })}
            onLook={(patch) =>
              save.mutate(
                patch,
                {
                  onSuccess: (res) => res?.brand_color_unavailable && toast.info(t.look.colourUnavailable),
                  onError: (e) => toast.error(errorText(e, t.form.saveError)),
                },
              )
            }
          />
          <TextsForm t={t} site={data.site} save={save} errorText={errorText} />
        </div>
        <Preview
          t={t}
          providerId={providerId}
          lang={previewLang}
          setLang={setPreviewLang}
          nonce={previewNonce}
          onRefresh={() => setPreviewNonce((n) => n + 1)}
        />
      </div>
    </div>
  );
}

function Card({ children }) {
  return <div className="rounded-2xl border border-[#F0E0D0] bg-[#FFFCF8] p-5">{children}</div>;
}

function StatusCard({ t, data, live, providerPublished, busy, onToggle }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.url);
      setCopied(true);
      toast.success(t.copied);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked: the link stays visible to copy by hand.
    }
  };
  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2">
        <span
          className="rounded-full px-3 py-1 text-xs font-bold"
          style={{ backgroundColor: live ? COLORS.coral : "#F8EBDD", color: live ? COLORS.cream : COLORS.brown }}
        >
          {live ? t.statusLive : t.statusDraft}
        </span>
        <span className="text-xs font-bold text-[#7A6254]">{t.beta}</span>
      </div>
      <p className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{t.address}</p>
      <p className="mb-3 break-all text-sm font-semibold text-[#3B241B]">{data.url}</p>
      <div className="mb-4 flex flex-wrap gap-2">
        {live && (
          <a
            href={data.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-full border border-[#3B241B] px-3 py-1.5 text-sm font-semibold text-[#3B241B]"
          >
            <ExternalLink className="h-4 w-4" /> {t.open}
          </a>
        )}
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-full border border-[#3B241B] px-3 py-1.5 text-sm font-semibold text-[#3B241B]"
        >
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {t.copy}
        </button>
      </div>
      {!providerPublished && !live ? (
        <p className="flex items-start gap-2 text-sm text-[#3B241B]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: COLORS.coral }} />
          <Link to="/provider/profile" className="underline underline-offset-2">{t.publishProfileFirst}</Link>
        </p>
      ) : (
        <button
          type="button"
          onClick={onToggle}
          disabled={busy}
          className="w-full rounded-full px-4 py-2.5 text-sm font-bold disabled:opacity-60"
          style={
            live
              ? { border: `2px solid ${COLORS.brown}`, color: COLORS.brown, background: "transparent" }
              : { backgroundColor: COLORS.coral, color: COLORS.cream }
          }
        >
          {live ? t.unpublish : t.publish}
        </button>
      )}
    </Card>
  );
}

function Checklist({ t, lang, counts }) {
  const c = t.checklist;
  const items = [
    // Each missing item links to the page where it is fixed (they were plain text, a dead end).
    counts.services > 0 ? { ok: true, text: plural(c.services, counts.services, lang) } : { ok: false, text: c.missingServices, to: "/provider/services" },
    counts.products > 0 ? { ok: true, text: plural(c.products, counts.products, lang) } : null,
    counts.reviews > 0 ? { ok: true, text: plural(c.reviews, counts.reviews, lang) } : null,
    counts.locations > 0 ? { ok: true, text: c.locations } : { ok: false, text: c.missingLocations, to: "/provider/locations" },
    counts.hasLogo ? { ok: true, text: c.logo } : { ok: false, text: c.missingLogo, to: "/provider/profile" },
    counts.hasCover ? { ok: true, text: c.cover } : { ok: false, text: c.missingCover, to: "/provider/storefront#publicaciones" },
    counts.hasBio ? { ok: true, text: c.bio } : { ok: false, text: c.missingBio, to: "/provider/profile" },
  ].filter(Boolean);
  return (
    <Card>
      <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-[#7A6254]">{c.heading}</h2>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item.text} className="flex items-center gap-2 text-sm text-[#3B241B]">
            {item.ok ? (
              <Check className="h-4 w-4 shrink-0" style={{ color: COLORS.coral }} />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0 text-[#7A6254]" />
            )}
            {item.to ? (
              <Link to={item.to} className="font-semibold text-[#B75D32] underline underline-offset-2">
                {item.text}
              </Link>
            ) : (
              <span className={item.ok ? "" : "text-[#7A6254]"}>{item.text}</span>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

const CREAM_HEX = "#fff7ef";

function ThemePicker({ t, value, brandColor, accentColor, fontPair, disabled, onChange, onLook }) {
  const onColour = (brand_color) => onLook({ brand_color });
  const [colour, setColour] = useState(brandColor || "#ff6f61");
  useEffect(() => setColour(brandColor || "#ff6f61"), [brandColor]);
  const [second, setSecond] = useState(accentColor || "#1e7e86");
  useEffect(() => setSecond(accentColor || "#1e7e86"), [accentColor]);
  // Suggestions follow the main colour (saved or being tried); every one is already readable on the page.
  const suggestions = suggestSecond(colour);
  const secondTooLight = contrastRatio(normalizeHex(second) ?? "#000000", CREAM_HEX) < 3;
  const pair = fontPair || DEFAULT_FONT_PAIR;
  const faces = fontFaces(pair);
  return (
    <Card>
      <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-[#7A6254]">{t.look.heading}</h2>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm font-semibold text-[#3B241B]">
          <input
            type="color"
            value={colour}
            disabled={disabled}
            onChange={(e) => setColour(e.target.value)}
            aria-label={t.look.colour}
            className="h-8 w-10 cursor-pointer rounded border border-[#F0E0D0] bg-white"
          />
          {brandColor ? t.look.colour : t.look.colourNone}
        </label>
        {colour !== (brandColor || "#ff6f61") && (
          <button type="button" disabled={disabled} onClick={() => onColour(colour)}
            className="rounded-full px-3 py-1 text-xs font-bold disabled:opacity-60"
            style={{ backgroundColor: COLORS.brown, color: COLORS.cream }}>
            {t.look.colourSave}
          </button>
        )}
        {brandColor && (
          <button type="button" disabled={disabled} onClick={() => onColour(null)}
            className="text-xs font-semibold text-[#7A6254] underline disabled:opacity-60">
            {t.look.colourReset}
          </button>
        )}
      </div>
      <div className="mb-3">
        <p className="mb-1.5 text-sm font-semibold text-[#3B241B]">{t.look.second}</p>
        <div className="flex flex-wrap items-center gap-2">
          {suggestions.map((hex) => (
            <button
              key={hex}
              type="button"
              disabled={disabled}
              aria-pressed={accentColor === hex}
              aria-label={`${t.look.secondUse} ${hex}`}
              title={hex}
              onClick={() => accentColor !== hex && onLook({ accent_color: hex })}
              className="h-8 w-8 rounded-full disabled:opacity-60"
              style={{ backgroundColor: hex, boxShadow: accentColor === hex ? `0 0 0 2px #FFF7EF, 0 0 0 4px ${COLORS.brown}` : "none" }}
            />
          ))}
          <input
            type="color"
            value={second}
            disabled={disabled}
            onChange={(e) => setSecond(e.target.value)}
            aria-label={t.look.secondOwn}
            className="h-8 w-10 cursor-pointer rounded border border-[#F0E0D0] bg-[#FFFCF8]"
          />
          {second !== (accentColor || "#1e7e86") && (
            <button type="button" disabled={disabled} onClick={() => onLook({ accent_color: second })}
              className="rounded-full px-3 py-1 text-xs font-bold disabled:opacity-60"
              style={{ backgroundColor: COLORS.brown, color: COLORS.cream }}>
              {t.look.colourSave}
            </button>
          )}
          {accentColor && (
            <button type="button" disabled={disabled} onClick={() => onLook({ accent_color: null })}
              className="text-xs font-semibold text-[#7A6254] underline disabled:opacity-60">
              {t.look.colourReset}
            </button>
          )}
        </div>
        <p className="mt-1 text-xs text-[#7A6254]">{secondTooLight ? t.look.secondDarkened : t.look.secondHint}</p>
      </div>
      <div className="mb-4">
        <label htmlFor="site-font" className="mb-1.5 block text-sm font-semibold text-[#3B241B]">
          {t.look.font}
        </label>
        <select
          id="site-font"
          value={pair}
          disabled={disabled}
          onChange={(e) => onLook({ font_pair: e.target.value })}
          className="w-full rounded-xl border border-[#F0E0D0] bg-[#FFFCF8] px-3 py-2 text-sm text-[#3B241B] disabled:opacity-60"
        >
          {FONT_PAIR_KEYS.map((key) => (
            <option key={key} value={key}>
              {`${t.look.fonts[key]} · ${fontPairLabel(key)}`}
            </option>
          ))}
        </select>
        {/* A live sample in the chosen pair (same self-hosted files as the site). */}
        <style>{faces.css}</style>
        <div className="mt-2 rounded-xl border border-[#F0E0D0] bg-[#FFF7EF] px-4 py-3">
          <p className="m-0 text-2xl leading-tight text-[#3B241B]" style={{ fontFamily: faces.title, fontWeight: faces.titleWeight }}>
            {t.look.fontSampleTitle}
          </p>
          <p className="m-0 mt-1 text-sm text-[#7A6254]" style={{ fontFamily: faces.body }}>
            {t.look.fontSampleBody}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {THEMES.map((theme) => (
          <button
            key={theme}
            type="button"
            disabled={disabled}
            aria-pressed={value === theme}
            onClick={() => value !== theme && onChange(theme)}
            className="rounded-full px-4 py-1.5 text-sm font-semibold disabled:opacity-60"
            style={
              value === theme
                ? { backgroundColor: COLORS.brown, color: COLORS.cream }
                : { border: "1px solid #F0E0D0", color: COLORS.brown, background: "#FFF7EF" }
            }
          >
            {t.look[theme]}
          </button>
        ))}
      </div>
    </Card>
  );
}

function TextsForm({ t, site, save, errorText }) {
  const [tagline, setTagline] = useState(site.tagline ?? "");
  const [about, setAbout] = useState(site.about ?? "");
  const [whatsapp, setWhatsapp] = useState(site.whatsapp ?? "");
  useEffect(() => {
    setTagline(site.tagline ?? "");
    setAbout(site.about ?? "");
    setWhatsapp(site.whatsapp ?? "");
  }, [site.tagline, site.about, site.whatsapp]);

  const submit = (e) => {
    e.preventDefault();
    save.mutate(
      { tagline, about, whatsapp },
      {
        onSuccess: () => toast.success(t.form.saved),
        onError: (err) => toast.error(errorText(err, t.form.saveError)),
      },
    );
  };
  const input = "w-full rounded-xl border border-[#F0E0D0] bg-white px-3 py-2 text-sm text-[#3B241B]";
  return (
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <h2 className="text-sm font-bold uppercase tracking-wide text-[#7A6254]">{t.form.heading}</h2>
        <label className="block text-sm font-semibold text-[#3B241B]">
          {t.form.tagline}
          <input
            className={`${input} mt-1`}
            value={tagline}
            maxLength={140}
            placeholder={t.form.taglinePlaceholder}
            onChange={(e) => setTagline(e.target.value)}
          />
        </label>
        <label className="block text-sm font-semibold text-[#3B241B]">
          {t.form.about}
          <textarea
            className={`${input} mt-1`}
            rows={5}
            value={about}
            maxLength={2000}
            placeholder={t.form.aboutPlaceholder}
            onChange={(e) => setAbout(e.target.value)}
          />
        </label>
        <label className="block text-sm font-semibold text-[#3B241B]">
          {t.form.whatsapp}
          <input
            className={`${input} mt-1`}
            value={whatsapp}
            inputMode="tel"
            placeholder={t.form.whatsappPlaceholder}
            onChange={(e) => setWhatsapp(e.target.value)}
          />
          <span className="mt-1 block text-xs font-normal text-[#7A6254]">{t.form.whatsappHint}</span>
        </label>
        <button
          type="submit"
          disabled={save.isPending}
          className="rounded-full px-5 py-2 text-sm font-bold disabled:opacity-60"
          style={{ backgroundColor: COLORS.brown, color: COLORS.cream }}
        >
          {save.isPending ? t.form.saving : t.form.save}
        </button>
      </form>
    </Card>
  );
}

// The site is shown at a real desktop width (1280px) scaled down to the panel, so the owner sees the page their
// clients see, not a squeezed phone-width layout; "Phone" shows it at 390px.
const DESKTOP_WIDTH = 1280;
const PHONE_WIDTH = 390;
const FRAME_HEIGHT = 760;

function Preview({ t, providerId, lang, setLang, nonce, onRefresh }) {
  const [state, setState] = useState({ status: "loading", html: "" });
  const [device, setDevice] = useState("desktop");
  const boxRef = useRef(null);
  const [boxWidth, setBoxWidth] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(([entry]) => setBoxWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const frameWidth = device === "desktop" ? DESKTOP_WIDTH : PHONE_WIDTH;
  // Shrink either frame to fit, so the phone view is never clipped when the panel itself is narrower than 390px.
  const scale = boxWidth > 0 ? Math.min(1, boxWidth / frameWidth) : 1;
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, status: "loading" }));
    fetch(`/api/providers/${providerId}/site/preview?lang=${lang}`)
      .then((r) => (r.ok ? r.text() : Promise.reject(r.status)))
      .then((html) => alive && setState({ status: "ok", html }))
      .catch(() => alive && setState({ status: "error", html: "" }));
    return () => {
      alive = false;
    };
  }, [providerId, lang, nonce]);

  return (
    <div className="flex min-h-[640px] flex-col overflow-hidden rounded-2xl border border-[#F0E0D0] bg-[#FFFCF8]">
      <div className="flex items-center justify-between gap-2 border-b border-[#F0E0D0] px-4 py-2">
        <span className="text-sm font-bold text-[#3B241B]">{t.preview.heading}</span>
        <div className="flex items-center gap-1">
          {[
            ["desktop", t.preview.desktop, Monitor], // i18n-ok: device key
            ["phone", t.preview.phone, Smartphone], // i18n-ok: device key
          ].map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              aria-pressed={device === value}
              aria-label={label}
              title={label}
              onClick={() => setDevice(value)}
              className="rounded-full p-1.5"
              style={device === value ? { backgroundColor: COLORS.brown, color: COLORS.cream } : { color: COLORS.brown }}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </button>
          ))}
          <span className="mx-1 h-4 w-px bg-[#F0E0D0]" aria-hidden="true" />
          {[
            ["es", t.preview.spanish], // i18n-ok: language code
            ["en", t.preview.english], // i18n-ok: language code
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={lang === value}
              onClick={() => setLang(value)}
              className="rounded-full px-3 py-1 text-xs font-semibold"
              style={lang === value ? { backgroundColor: COLORS.brown, color: COLORS.cream } : { color: COLORS.brown }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={onRefresh}
            aria-label={t.preview.refresh}
            className="ml-1 rounded-full p-1.5 text-[#3B241B]"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>
      {state.status === "error" ? (
        <p className="p-5 text-sm text-[#3B241B]">{t.preview.error}</p>
      ) : (
        <div ref={boxRef} className="flex flex-1 justify-center overflow-hidden bg-[#F8EBDD]" style={{ height: FRAME_HEIGHT }}>
          <iframe
            title={t.preview.frameTitle}
            sandbox=""
            srcDoc={state.html}
            style={{
              width: frameWidth,
              height: FRAME_HEIGHT / scale,
              flex: "none",
              border: 0,
              background: "#FFF7EF",
              transform: scale < 1 ? `scale(${scale})` : undefined,
              transformOrigin: "top center",
              marginBottom: scale < 1 ? FRAME_HEIGHT - FRAME_HEIGHT / scale : 0,
              opacity: state.status === "loading" ? 0.5 : 1,
            }}
          />
        </div>
      )}
    </div>
  );
}
