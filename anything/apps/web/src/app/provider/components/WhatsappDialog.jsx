import { useState } from "react";
import { CalendarClock, MessageCircle, Syringe, UserPlus } from "lucide-react";
import { whatsappLink, whatsappNumber, whatsappText } from "@/lib/whatsapp";
import { useInviteByWhatsapp, useSaveClient } from "../hooks/useClinicClients";
import clientsCopy from "../i18n/clients";
import { fill, formatDate } from "../i18n/lib/format";
import { serverErrorMessage } from "../i18n/lib/serverError";
import { FIELD, QUIET } from "../lib/panelStyles";
import { ClinicDialog } from "./ClinicDialog";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" }); // i18n-ok: a date

/** What to write to this client. Each choice opens WhatsApp with the message written; the person presses send there. */
export default function WhatsappDialog({ client, clinic, providerId, onClose, t, lang }) {
  const w = t.whatsapp;
  const [phone, setPhone] = useState(client.phone ?? "");
  const [problem, setProblem] = useState(null);
  const [ready, setReady] = useState(null); // the chat, when the browser did not let us open it
  const save = useSaveClient(providerId);
  const invite = useInviteByWhatsapp(providerId);
  const busy = save.isPending || invite.isPending;
  const number = whatsappNumber(phone);
  const pets = client.pets.filter((p) => !p.linked && !p.deceased);
  const who = { client: client.name, clinic };
  const on = (date) => formatDate(date, lang);

  const open = async (linkOf) => {
    setProblem(null);
    // Opened in the press itself: after the wait, a browser would block it.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const written = phone.trim();
      if (written !== (client.phone ?? "")) await save.mutateAsync({ id: client.id, phone: written });
      const link = await linkOf();
      if (!tab) return setReady(link);
      tab.location.replace(link);
      return onClose();
    } catch (error) {
      tab?.close();
      return setProblem(serverErrorMessage(error, lang, w.failed, clientsCopy));
    }
  };
  const write = (kind, details) => open(() => whatsappLink(number, whatsappText[kind]({ ...who, ...details })));

  const { next_visit: visit, next_due: due } = client;
  const choices = [
    pets.length > 0 && {
      key: "invite",
      Icon: UserPlus,
      title: w.invite,
      body: fill(w.inviteBody, { pets: pets.map((p) => p.name).join(", ") }),
      onClick: () => open(async () => (await invite.mutateAsync(client.id)).whatsapp),
    },
    visit && {
      key: "visit",
      Icon: CalendarClock,
      title: w.visit,
      body: [visit.pet, on(visit.date), visit.time].filter(Boolean).join(" · "),
      onClick: () => write("visit", visit),
    },
    due && {
      key: "due",
      Icon: Syringe,
      title: w.due,
      body: [due.pet, due.name, on(due.date)].join(" · "),
      onClick: () => write("due", { ...due, today: today() }),
    },
    { key: "free", Icon: MessageCircle, title: w.free, body: w.freeBody, onClick: () => write("free") },
  ].filter(Boolean);

  return (
    <ClinicDialog title={fill(w.title, { name: client.name })} onSubmit={(event) => event.preventDefault()} onClose={onClose}>
      <label className="mt-3 block font-semibold">
        {t.edit.fields.phone}
        <input type="tel" maxLength={40} value={phone} onChange={(event) => setPhone(event.target.value)} className={FIELD} />
      </label>
      {number ? null : <p className="mt-1 font-semibold text-[#B75D32]">{w.areaCode}</p>}
      {ready ? (
        <a href={ready} target="_blank" rel="noopener noreferrer" className="mt-4 block rounded-xl bg-[#FF6F61] px-4 py-3 text-center font-bold text-[#3B241B]">
          {w.open}
        </a>
      ) : (
        <ul className="mt-4 space-y-2">
          {choices.map(({ key, Icon, title, body, onClick }) => (
            <li key={key}>
              <button
                type="button"
                disabled={busy || !number}
                onClick={onClick}
                className="flex w-full items-center gap-3 rounded-xl border border-[#FFD9B3] px-3 py-3 text-left hover:bg-[#FFFBF6] disabled:opacity-50"
              >
                <Icon className="h-5 w-5 shrink-0 text-[#B75D32]" />
                <span>
                  <span className="block font-semibold">{title}</span>
                  <span className="block text-xs text-[#7A6254]">{body}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {pets.length > 0 ? (
        <p className="mt-3 text-xs text-[#7A6254]">
          {client.check_pets ? `${t.dialog.nameOnly} ` : ""}
          {w.inviteNote}
        </p>
      ) : null}
      {problem ? <p role="alert" className="mt-3 font-semibold text-[#B23B30]">{problem}</p> : null}
      <div className="mt-4 flex justify-end">
        <button type="button" className={QUIET} onClick={onClose}>{t.dialog.close}</button>
      </div>
    </ClinicDialog>
  );
}
