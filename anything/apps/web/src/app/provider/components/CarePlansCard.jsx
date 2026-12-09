import { useState } from "react";
import { BellRing, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { COLORS } from "../lib/colors";
import carePlansCopy from "../i18n/carePlans";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { PANEL_TIME_ZONE, fill, formatDate, formatDateTime, plural } from "../i18n/lib/format";
import { useCarePlans, useSendCarePlan, useWithdrawCarePlan } from "../hooks/useCarePlans";

// A pet's clinical record: send the owner a treatment schedule (e.g. "Amoxicillin, every 12 h, 7 days"). The owner
// reviews it in the app; reminders start on their phone only once they accept (0177, docs/vet-care-plans.md).
// The form is drawn only while the business may send (active access now); the server decides again.

const input =
  "w-full rounded-xl border-2 border-[#FFD9B3] bg-white px-3 py-2 text-sm text-[#3B241B] outline-none focus:border-[#FF6F61]";
const label = "mb-1 block text-xs font-semibold text-[#7A6254]";
const EVERY = [24, 12, 8, 6, 4];
const STATUS_COLORS = {
  waiting: "#9A5B00",
  accepted: "#1F7A4D",
  declined: "#B23B30",
  withdrawn: "#7A6254",
  expired: "#7A6254",
};

const empty = () => ({
  kind: "medication",
  title: "",
  dose: "",
  everyHours: 12,
  firstTime: "08:00",
  durationDays: "7",
  ongoing: false,
  startDate: "",
  instructions: "",
});

function errorText(t, err) {
  const map = { no_access: t.server.noAccess, too_many: t.server.tooMany, bad_data: t.server.badData, not_waiting: t.server.answered };
  return map[err?.code] ?? null;
}

export default function CarePlansCard({ providerId, petId }) {
  const { t, lang } = useProviderCopy(carePlansCopy);
  const plans = useCarePlans(providerId, petId);
  const send = useSendCarePlan(providerId, petId);
  const withdraw = useWithdrawCarePlan(providerId, petId);
  const [form, setForm] = useState(empty);
  const [problem, setProblem] = useState(null); // a dictionary key under `errors`
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  if (plans.isLoading || plans.data?.available === false) return null;
  const list = plans.data?.plans ?? [];
  const canSend = plans.data?.canSend === true;

  const submit = (e) => {
    e.preventDefault();
    const days = Number(form.durationDays);
    if (!form.title.trim()) return setProblem("name");
    if (!form.ongoing && !(Number.isInteger(days) && days >= 1 && days <= 365)) return setProblem("days");
    if (!/^\d{2}:\d{2}$/.test(form.firstTime)) return setProblem("time");
    setProblem(null);
    send.mutate(
      {
        kind: form.kind,
        title: form.title.trim(),
        dose: form.dose.trim() || undefined,
        everyHours: Number(form.everyHours),
        firstTime: form.firstTime,
        durationDays: form.ongoing ? null : days,
        startDate: form.startDate || undefined,
        instructions: form.instructions.trim() || undefined,
      },
      {
        onSuccess: () => {
          toast.success(t.toast.sent);
          setForm(empty());
        },
        onError: (err) => toast.error(errorText(t, err) ?? t.toast.sendFailed),
      },
    );
  };

  const scheduleOf = (p) => {
    const times = (p.times ?? []).join(" · ");
    return p.durationDays ? plural(t.schedule, p.durationDays, lang, { times }) : fill(t.scheduleOngoing, { times });
  };

  return (
    <section className="rounded-2xl border border-[#FFD9B3] bg-white p-6" data-testid="care-plans-card">
      <div className="mb-2 flex items-center gap-2">
        <BellRing className="h-4 w-4" style={{ color: COLORS.terracotta }} />
        <h2 className="text-base font-bold text-[#3B241B]">{t.title}</h2>
      </div>
      <p className="mb-4 text-sm text-[#7A6254]">{canSend ? t.intro : t.noAccess}</p>

      {canSend && (
        <form onSubmit={submit} noValidate aria-label={t.send} className="mb-5 rounded-xl border border-[#FFE6CC] bg-[#FFFBF6] p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="cp-kind" className={label}>{t.kindLabel}</label>
              <select id="cp-kind" className={input} value={form.kind} onChange={set("kind")}>
                <option value="medication">{t.kind.medication}</option>
                <option value="task">{t.kind.task}</option>
              </select>
            </div>
            <div>
              <label htmlFor="cp-title" className={label}>{`${t.name} *`}</label>
              <input id="cp-title" type="text" maxLength={120} className={input} placeholder={t.namePlaceholder} value={form.title} onChange={set("title")} />
            </div>
            <div>
              <label htmlFor="cp-dose" className={label}>{t.dose}</label>
              <input id="cp-dose" type="text" maxLength={120} className={input} placeholder={t.dosePlaceholder} value={form.dose} onChange={set("dose")} />
            </div>
            <div>
              <label htmlFor="cp-every" className={label}>{t.every}</label>
              <select id="cp-every" className={input} value={form.everyHours} onChange={set("everyHours")}>
                {EVERY.map((h) => (
                  <option key={h} value={h}>{h === 24 ? t.onceADay : plural(t.everyHours, h, lang)}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="cp-first" className={label}>{t.firstTime}</label>
              <input id="cp-first" type="time" className={input} value={form.firstTime} onChange={set("firstTime")} />
              <p className="mt-1 text-xs text-[#7A6254]">{t.firstTimeHint}</p>
            </div>
            <div>
              <label htmlFor="cp-days" className={label}>{t.duration}</label>
              <div className="flex items-center gap-2">
                <input id="cp-days" type="number" min={1} max={365} inputMode="numeric" className={input} disabled={form.ongoing} value={form.durationDays} onChange={set("durationDays")} />
                <span className="text-sm text-[#7A6254]">{t.days}</span>
              </div>
              <label className="mt-1 flex items-center gap-2 text-xs text-[#7A6254]">
                <input type="checkbox" checked={form.ongoing} onChange={set("ongoing")} />
                {t.ongoing}
              </label>
            </div>
            <div>
              <label htmlFor="cp-start" className={label}>{t.startDate}</label>
              <input id="cp-start" type="date" className={input} value={form.startDate} onChange={set("startDate")} />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="cp-instructions" className={label}>{t.instructions}</label>
              <textarea id="cp-instructions" rows={2} maxLength={1000} className={input} placeholder={t.instructionsPlaceholder} value={form.instructions} onChange={set("instructions")} />
            </div>
          </div>
          {problem && (
            <p role="alert" className="mt-3 text-sm font-semibold text-[#B23B30]">{t.errors[problem]}</p>
          )}
          <button
            type="submit"
            disabled={send.isPending}
            className="mt-4 inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-white disabled:opacity-60"
            style={{ backgroundColor: COLORS.coral }}
          >
            {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {send.isPending ? t.sending : t.send}
          </button>
        </form>
      )}

      {list.length === 0 ? (
        <p className="text-sm text-[#7A6254]">{t.empty}</p>
      ) : (
        <ul className="space-y-3">
          {list.map((p) => (
            <li key={p.id} className="rounded-xl border border-[#FFE6CC] p-3" data-testid={`care-plan-${p.id}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#3B241B]">
                    {p.title}
                    {p.dose ? ` · ${p.dose}` : ""}
                  </p>
                  <p className="text-sm text-[#7A6254]">{scheduleOf(p)}</p>
                  {p.instructions && <p className="text-sm text-[#7A6254]">{p.instructions}</p>}
                  <p className="mt-1 text-xs text-[#7A6254]">
                    {p.sentByName
                      ? fill(t.sentBy, { name: p.sentByName, date: formatDate(p.createdAt, lang) })
                      : fill(t.sentOn, { date: formatDate(p.createdAt, lang) })}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs font-bold" style={{ color: STATUS_COLORS[p.status] }}>
                    {t.status[p.status] ?? p.status}
                  </span>
                  {(p.status === "accepted" || p.status === "declined") && p.respondedAt && (
                    <p className="text-xs text-[#7A6254]" data-testid={`care-plan-answered-${p.id}`}>
                      {p.respondedByName
                        ? fill(t.answeredBy, {
                            name: p.respondedByName,
                            when: formatDateTime(p.respondedAt, lang, { timeZone: PANEL_TIME_ZONE }),
                          })
                        : formatDateTime(p.respondedAt, lang, { timeZone: PANEL_TIME_ZONE })}
                    </p>
                  )}
                  {p.status === "declined" && p.declineReason && (
                    <p className="text-xs text-[#7A6254]">{t.declineReason[p.declineReason]}</p>
                  )}
                  {p.status === "waiting" && (
                    <button
                      type="button"
                      className="mt-1 block text-xs font-semibold text-[#B23B30] underline disabled:opacity-60"
                      disabled={withdraw.isPending}
                      onClick={() =>
                        withdraw.mutate(p.id, {
                          onSuccess: () => toast.success(t.toast.withdrawn),
                          onError: (err) => toast.error(errorText(t, err) ?? t.toast.withdrawFailed),
                        })
                      }
                    >
                      {t.withdraw}
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
