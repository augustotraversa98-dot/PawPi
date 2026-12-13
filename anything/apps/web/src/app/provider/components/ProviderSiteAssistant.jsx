import { useState } from "react";
import { Sparkles, Loader2, ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { COLORS } from "../lib/colors";
import { fill, formatMoney } from "../i18n/lib/format";
import { fontPairLabel } from "@/lib/sites/fonts";

// PawPi Sites, Phase 2: the AI editor card on /provider/site. The owner writes what to change; the server answers with
// a PROPOSAL (POST /site/assistant writes nothing). Each change is shown before → after, and "Apply" saves the accepted
// proposal through the existing routes: one PATCH /site for the site texts and look, one PATCH /services/[id] per
// service. Nothing is saved until the owner presses Apply.

const SITE_FIELDS = ["theme", "brand_color", "accent_color", "font_pair", "tagline", "about", "whatsapp"];
const SERVICE_FIELDS = ["name", "description", "price_cents", "duration_min"];

async function send(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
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

export function formatValue(field, value, { t, lang }) {
  if (value === null || value === undefined || value === "") return t.assistant.empty;
  if (field === "theme") return t.look[value] ?? value;
  if (field === "font_pair") return `${t.look.fonts?.[value] ?? value} · ${fontPairLabel(value)}`;
  if (field === "price_cents") {
    return formatMoney(Number(value), "ARS", lang); // i18n-ok: currency code
  }
  if (field === "duration_min") return fill(t.assistant.minutes, { count: value });
  return String(value);
}

/**
 * What to try next, from what the site is still missing (no model call): each is a ready request the owner sends in
 * one tap, the way a designer would suggest the next pass.
 */
export function nextSteps(site = {}, counts = {}, a) {
  const steps = [];
  if (!site.tagline) steps.push(a.next.tagline);
  if (!site.about) steps.push(a.next.about);
  if (!site.font_pair) steps.push(a.next.look);
  if ((counts.services ?? 0) > 0) steps.push(a.next.services);
  if (site.about) steps.push(a.next.aboutBetter);
  return steps.slice(0, 3);
}

/** The rows a change shows: [{ field, before, after }]. */
function rowsOf(change) {
  if (change.kind === "update_service") {
    return SERVICE_FIELDS.filter((f) => f in change.after).map((field) => ({
      field,
      before: change.before?.[field],
      after: change.after[field],
    }));
  }
  return [{ field: change.field, before: change.before, after: change.after }];
}

export async function applyChanges(providerId, changes) {
  const siteBody = {};
  for (const change of changes) {
    if (change.kind !== "update_service" && SITE_FIELDS.includes(change.field)) siteBody[change.field] = change.after;
  }
  let failed = 0;
  if (Object.keys(siteBody).length > 0) {
    try {
      await send(`/api/providers/${providerId}/site`, "PATCH", siteBody);
    } catch {
      failed += 1;
    }
  }
  for (const change of changes) {
    if (change.kind !== "update_service") continue;
    try {
      await send(`/api/providers/${providerId}/services/${change.service_id}`, "PATCH", change.after);
    } catch {
      failed += 1;
    }
  }
  return { failed };
}

export default function ProviderSiteAssistant({ t, lang, providerId, errorText, onApplied, site, counts }) {
  const a = t.assistant;
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [answer, setAnswer] = useState(null);

  // A style or next-step chip sends its request at once: the owner already chose by tapping it.
  const ask = async (e, preset) => {
    e?.preventDefault?.();
    const text = (preset ?? message).trim();
    if (preset) setMessage(preset);
    if (!text || busy) return;
    setBusy(true);
    setAnswer(null);
    try {
      const data = await send(`/api/providers/${providerId}/site/assistant`, "POST", { message: text, lang });
      if (data.degraded) toast.error(a.degraded);
      setAnswer({ reply: data.reply || "", changes: data.changes || [], notes: data.notes || [], degraded: !!data.degraded });
    } catch (err) {
      toast.error(errorText(err, a.error));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!answer?.changes?.length || applying) return;
    setApplying(true);
    try {
      const { failed } = await applyChanges(providerId, answer.changes);
      if (failed > 0) toast.error(a.applyError);
      else {
        toast.success(a.applied);
        setAnswer(null);
        setMessage("");
      }
      onApplied?.();
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="rounded-2xl border-2 p-5" style={{ borderColor: COLORS.coral, backgroundColor: "#FFFCF8" }}>
      <div className="mb-2 flex items-center gap-2">
        <Sparkles className="h-4 w-4" style={{ color: COLORS.coral }} />
        <h2 className="text-sm font-bold uppercase tracking-wide text-[#3B241B]">{a.heading}</h2>
      </div>
      <p className="mb-3 text-sm text-[#7A6254]">{a.intro}</p>
      <form onSubmit={ask} className="space-y-2">
        <label className="sr-only" htmlFor="site-assistant-input">
          {a.label}
        </label>
        <textarea
          id="site-assistant-input"
          className="w-full rounded-xl border border-[#F0E0D0] bg-white px-3 py-2 text-sm text-[#3B241B]"
          rows={3}
          maxLength={1000}
          value={message}
          placeholder={a.placeholder}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button
          type="submit"
          disabled={busy || !message.trim()}
          className="inline-flex items-center gap-2 rounded-full px-5 py-2 text-sm font-bold disabled:opacity-60"
          style={{ backgroundColor: COLORS.coral, color: COLORS.cream }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {busy ? a.thinking : a.send}
        </button>
      </form>
      <div className="mt-3">
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-[#7A6254]">{answer ? a.nextHeading : a.stylesHeading}</p>
        <div className="flex flex-wrap gap-2">
          {(answer ? nextSteps(site, counts, a) : a.styles).map((item) => {
            const label = typeof item === "string" ? item : item.label;
            const request = typeof item === "string" ? item : item.request;
            return (
              <button
                key={label}
                type="button"
                disabled={busy || applying}
                onClick={() => ask(null, request)}
                className="rounded-full border border-[#F0E0D0] bg-[#FFF7EF] px-3 py-1.5 text-xs font-semibold text-[#3B241B] disabled:opacity-60"
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      {answer && !answer.degraded && (
        <div className="mt-4 space-y-3" aria-live="polite">
          {answer.reply && <p className="text-sm text-[#3B241B]">{answer.reply}</p>}
          {answer.notes.map((note) => (
            <p key={note} className="text-sm text-[#7A6254]">
              {note}
            </p>
          ))}
          {answer.changes.length === 0 ? (
            <p className="text-sm text-[#7A6254]">{a.none}</p>
          ) : (
            <>
              <h3 className="text-xs font-bold uppercase tracking-wide text-[#7A6254]">{a.proposal}</h3>
              <ul className="space-y-2">
                {answer.changes.map((change) => (
                  <li
                    key={change.kind === "update_service" ? `s${change.service_id}` : change.field}
                    className="rounded-xl border border-[#F0E0D0] bg-white p-3 text-sm"
                  >
                    {change.kind === "update_service" && (
                      <p className="mb-1 font-bold text-[#3B241B]">{fill(a.service, { name: change.service_name })}</p>
                    )}
                    {rowsOf(change).map((row) => (
                      <div key={row.field} className="mb-1 last:mb-0">
                        <p className="text-xs font-bold text-[#7A6254]">{a.fields[row.field]}</p>
                        <p className="flex flex-wrap items-start gap-1 text-[#3B241B]">
                          <span className="text-[#7A6254] line-through">{formatValue(row.field, row.before, { t, lang })}</span>
                          <ArrowRight className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: COLORS.coral }} />
                          <span className="whitespace-pre-line font-semibold">{formatValue(row.field, row.after, { t, lang })}</span>
                        </p>
                      </div>
                    ))}
                  </li>
                ))}
              </ul>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={apply}
                  disabled={applying}
                  className="rounded-full px-5 py-2 text-sm font-bold disabled:opacity-60"
                  style={{ backgroundColor: COLORS.brown, color: COLORS.cream }}
                >
                  {applying ? a.applying : a.apply}
                </button>
                <button
                  type="button"
                  onClick={() => setAnswer(null)}
                  disabled={applying}
                  className="rounded-full border border-[#3B241B] px-5 py-2 text-sm font-semibold text-[#3B241B] disabled:opacity-60"
                >
                  {a.discard}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
