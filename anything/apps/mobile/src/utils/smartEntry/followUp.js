// Quick add's follow-up conversation, as plain functions. After Review, the server may ask about what is missing ("¿Cuándo
// se la dieron?", "¿Qué días corrió Mango?"). The app asks ONE question at a time, offers the likely answers as chips
// (today / yesterday, each day of the week, in 6 months…), and the owner can also just say the answer. The easy spoken
// answers are read here, on the phone, for free ("ayer", "el lunes y el miércoles", "en 6 meses", "a las 8"); only what
// this file cannot read goes to the server's tiny /answer call.
//
// Nothing here saves: an answer fills the field on the review card, and the owner still taps Save.

import { fieldsFor, missingFields, periodDays, shiftDay, CHOICES } from "./review";

const isEmpty = (value) =>
  value === undefined || value === null || (Array.isArray(value) ? value.length === 0 : String(value).trim() === "");

export const questionKey = (q) => `${q.item_id}:${q.field}`;

// "Ana ya cargó la antirrábica": the owner's three answers.
export const DUPLICATE_CHOICES = Object.freeze(["skip", "save", "update"]);

/** What kind of answer a question wants: days | pet | date | time | times | choice | number | text. */
export function answerKind(question, draft) {
  if (!draft) return null;
  if (question.field === "days") return "days";
  if (question.field === "pet") return "pet";
  if (question.field === "duplicate") return "duplicate";
  const spec = fieldsFor(draft.type, draft.fields).find(([key]) => key === question.field);
  if (!spec) return "text";
  const [, editor] = spec;
  if (editor === "date" || editor === "time" || editor === "times" || editor === "choice") return editor;
  if (editor === "weight" || editor === "number" || editor === "decimal") return "number";
  return "text";
}

/** True when a date field is about something that already happened. */
export function isPastDate(question, draft) {
  const spec = fieldsFor(draft?.type, draft?.fields || {}).find(([key]) => key === question.field);
  return !!spec?.[2]?.past;
}

/** True while the question still has something to answer (its field is empty) and the owner did not skip it. */
function isOpen(question, draft, skipped, saved) {
  if (!draft || saved.has(draft.id) || skipped.has(questionKey(question))) return false;
  if (draft.type === "unsupported") return false;
  // "Ya está cargado": once the owner chose, that question is answered; after "skip" nothing else about it is asked.
  if (question.field === "duplicate") return !!draft.duplicate && !draft.duplicateChoice;
  if (draft.duplicateChoice === "skip") return false;
  if (question.field === "days") return missingFields(draft).includes("days");
  if (question.field === "pet") return draft.petRequired && !draft.petId;
  if (question.field === "repeat" && draft.confirmRepeat) return !draft.repeatConfirmed;
  return isEmpty(draft.fields[question.field]) || missingFields(draft).includes(question.field);
}

/** The questions still to ask, in the server's order. */
export function openQuestions(questions, drafts, { skipped = new Set(), saved = new Set() } = {}) {
  const byId = new Map((drafts || []).map((d) => [d.id, d]));
  return (questions || []).filter((q) => q && isOpen(q, byId.get(q.item_id), skipped, saved));
}

const WEEKDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const weekdayOf = (day) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).getDay();
};

/**
 * The chips for a question: [{ id, label: [i18n key, params], value }]. Days are several-at-once; everything else is one tap.
 *   ctx: { today, pets: [{ id, name }] }
 */
export function chipsFor(question, draft, { today, pets = [] }) {
  const kind = answerKind(question, draft);
  if (kind === "days") {
    return periodDays({ date: draft.fields.date, end_date: draft.fields.end_date }).map((day) => ({
      id: day,
      label: ["smartEntry.followUp.day", { weekday: WEEKDAY_KEYS[weekdayOf(day)], day: Number(day.slice(8)) }],
      value: day,
    }));
  }
  if (kind === "pet") return pets.map((p) => ({ id: String(p.id), label: [null, p.name], value: p.id }));
  if (kind === "duplicate") {
    return DUPLICATE_CHOICES.filter((choice) => choice !== "update" || draft.duplicate?.canUpdate).map((choice) => ({
      id: `duplicate-${choice}`,
      label: [`smartEntry.followUp.duplicate.${choice}`],
      value: choice,
    }));
  }
  // "¿Se repite o es una sola dosis?": the usual repeats for a vaccine or treatment, the guess first, and "only once".
  if (question.field === "repeat" && draft.confirmRepeat) {
    const usual = [draft.fields.repeat, "every_6_months", "yearly", "every_3_months"].filter(Boolean);
    return [
      ...[...new Set(usual)].map((option) => ({ id: option, label: [`smartEntry.choice.repeat.${option}`], value: option })),
      { id: "once", label: ["smartEntry.choice.repeat.once"], value: "once" },
    ];
  }
  if (kind === "choice") {
    const spec = fieldsFor(draft.type, draft.fields).find(([key]) => key === question.field);
    const options = spec?.[2]?.options || CHOICES[question.field] || [];
    return options.map((option) => ({ id: option, label: [`smartEntry.choice.${question.field}.${option}`], value: option }));
  }
  if (kind === "date") {
    if (isPastDate(question, draft)) {
      return [
        { id: "today", label: ["smartEntry.followUp.today"], value: today },
        { id: "yesterday", label: ["smartEntry.followUp.yesterday"], value: shiftDay(today, 0, -1) },
        { id: "week", label: ["smartEntry.followUp.weekAgo"], value: shiftDay(today, 0, -7) },
      ];
    }
    // A vaccine or treatment reminder: the usual "next one" distances. A visit: soon.
    if (draft.type === "reminder" || question.field === "next_due" || question.field === "expires_on") {
      return [1, 3, 6, 12].map((months) => ({
        id: `m${months}`,
        label: ["smartEntry.followUp.inMonths", { count: months }],
        value: shiftDay(today, months, 0),
      }));
    }
    return [
      { id: "tomorrow", label: ["smartEntry.followUp.tomorrow"], value: shiftDay(today, 0, 1) },
      { id: "week", label: ["smartEntry.followUp.inWeek"], value: shiftDay(today, 0, 7) },
    ];
  }
  return [];
}

/** The draft with one answer in it. "days" keeps the chosen days (one day = a plain dated log). Ticks it when complete. */
export function applyAnswer(draft, field, value, now = new Date()) {
  let next;
  if (field === "days" && value === "unsure") {
    // "No sé qué días": one entry for the whole period ("esta semana"), dated its last day, the period said in the note.
    const fields = { ...draft.fields, date: draft.fields.end_date || draft.fields.date, timeframe: { from: draft.fields.date, to: draft.fields.end_date } };
    delete fields.end_date;
    delete fields.days;
    next = { ...draft, fields, askDays: false };
  } else if (field === "days") {
    const days = [...new Set(Array.isArray(value) ? value : [value])].filter(Boolean).sort();
    if (days.length === 0) return draft;
    const fields = { ...draft.fields, date: days[0] };
    if (days.length === 1) {
      delete fields.end_date;
      delete fields.days;
    } else {
      fields.end_date = days[days.length - 1];
      fields.days = days;
    }
    next = { ...draft, fields, ...(days.length === 1 ? { askDays: false } : {}) };
  } else if (field === "duplicate") {
    // skip: not saved. save: a second record. update: saving changes the one on file (vaccinations only).
    const choice = value === "update" && !draft.duplicate?.canUpdate ? "save" : value;
    if (!DUPLICATE_CHOICES.includes(choice)) return draft;
    next = { ...draft, duplicateChoice: choice, ...(choice === "update" ? { updateOf: draft.duplicate.recordId } : {}) };
    if (choice === "skip") return { ...next, selected: false };
  } else if (field === "repeat") {
    // "once" ("Única vez") is one reminder on its day.
    next = { ...draft, fields: { ...draft.fields, repeat: value }, repeatConfirmed: true };
  } else if (field === "pet") {
    next = { ...draft, petId: value };
  } else {
    next = { ...draft, fields: { ...draft.fields, [field]: value } };
  }
  // Answering is the owner taking part: once nothing is missing, the item is ticked (they can still untick it).
  return missingFields(next, now).length === 0 ? { ...next, selected: true } : next;
}

// --- reading a spoken or typed answer on the phone ---------------------------------------------------------------------

const plain = (text) =>
  String(text || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9: ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const NUMBER_WORDS = {
  un: 1, una: 1, uno: 1, one: 1, a: 1, an: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5,
  seis: 6, six: 6, siete: 7, seven: 7, ocho: 8, eight: 8, nueve: 9, nine: 9, diez: 10, ten: 10, once: 11, eleven: 11,
  doce: 12, twelve: 12, quince: 15, fifteen: 15, veinte: 20, twenty: 20, treinta: 30, thirty: 30,
};
const num = (word) => (/^\d+$/.test(word) ? Number(word) : NUMBER_WORDS[word] ?? null);

// Weekday words → JS day number.
const WEEKDAYS = [
  [/\b(domingos?|sundays?|sun)\b/, 0],
  [/\b(lunes|mondays?|mon)\b/, 1],
  [/\b(martes|tuesdays?|tue|tues)\b/, 2],
  [/\b(miercoles|wednesdays?|wed)\b/, 3],
  [/\b(jueves|thursdays?|thu|thurs)\b/, 4],
  [/\b(viernes|fridays?|fri)\b/, 5],
  [/\b(sabados?|saturdays?|sat)\b/, 6],
];

function weekdaysIn(text) {
  const found = WEEKDAYS.filter(([pattern]) => pattern.test(text)).map(([, n]) => n);
  if (/\b(finde|fin de semana|weekend)\b/.test(text)) found.push(6, 0);
  return [...new Set(found)];
}

/** The most recent day (today included) that falls on `weekday`. */
function lastWeekday(today, weekday) {
  const back = (weekdayOf(today) - weekday + 7) % 7;
  return shiftDay(today, 0, -back);
}

function pastDate(text, today) {
  if (/\b(hoy|today|esta manana|this morning|esta tarde|tonight|esta noche)\b/.test(text)) return today;
  if (/\b(anteayer|antes de ayer|antier|day before yesterday)\b/.test(text)) return shiftDay(today, 0, -2);
  if (/\b(ayer|yesterday|anoche|last night)\b/.test(text)) return shiftDay(today, 0, -1);
  const ago = /\bhace (\w+) (dias?|semanas?|mes|meses)\b/.exec(text) || /\b(\w+) (days?|weeks?|months?) ago\b/.exec(text);
  if (ago) {
    const n = num(ago[1]);
    if (n !== null) {
      const unit = ago[2];
      if (/^(mes|meses|months?)$/.test(unit)) return shiftDay(today, -n, 0);
      return shiftDay(today, 0, -(n * (/^(semanas?|weeks?)$/.test(unit) ? 7 : 1)));
    }
  }
  if (/\b(la semana pasada|last week)\b/.test(text) && weekdaysIn(text).length === 0) return shiftDay(today, 0, -7);
  const days = weekdaysIn(text);
  if (days.length === 1) {
    const day = lastWeekday(today, days[0]);
    // "El martes pasado" said on a Tuesday is a week ago, not today.
    return day === today && /\b(pasado|last)\b/.test(text) ? shiftDay(today, 0, -7) : day;
  }
  return null;
}

function futureDate(text, today) {
  if (/\b(pasado manana|day after tomorrow)\b/.test(text)) return shiftDay(today, 0, 2);
  if (/\b(manana|tomorrow)\b/.test(text)) return shiftDay(today, 0, 1);
  const inN = /\b(?:en|dentro de|in|within) (\w+) (dias?|semanas?|mes|meses|anos?|days?|weeks?|months?|years?)\b/.exec(text);
  if (inN) {
    const n = num(inN[1]);
    if (n !== null) {
      const unit = inN[2];
      if (/^(anos?|years?)$/.test(unit)) return shiftDay(today, n * 12, 0);
      if (/^(mes|meses|months?)$/.test(unit)) return shiftDay(today, n, 0);
      return shiftDay(today, 0, n * (/^(semanas?|weeks?)$/.test(unit) ? 7 : 1));
    }
  }
  if (/\b(en un ano|dentro de un ano|in a year|next year|el ano que viene)\b/.test(text)) return shiftDay(today, 12, 0);
  if (/\b(medio ano|half a year|six months)\b/.test(text)) return shiftDay(today, 6, 0);
  return null;
}

function timeOf(text) {
  const m = /\b(\d{1,2})(?::(\d{2})| y (media|cuarto))?\s*(am|pm|de la manana|de la tarde|de la noche|hs|h)?\b/.exec(text);
  if (!m) return null;
  let hour = Number(m[1]);
  const minutes = m[2] ? Number(m[2]) : m[3] === "media" ? 30 : m[3] === "cuarto" ? 15 : 0;
  if (hour > 23 || minutes > 59) return null;
  if ((m[4] === "pm" || m[4] === "de la tarde" || m[4] === "de la noche") && hour < 12) hour += 12;
  if (m[4] === "am" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * The value an answer means, read on the phone, or null when the server has to read it.
 *   ctx: { today, chips, labelOf: (chip) => string } — chips/labels let "el lunes" or "General" match a chip by its name.
 */
export function readAnswerLocally(raw, question, draft, { today, chips = [], labelOf = () => "" }) {
  const text = plain(raw);
  if (!text) return null;
  const kind = answerKind(question, draft);
  if (kind === "days") {
    const allowed = chips.map((c) => c.value);
    if (/\b(no se|no me acuerdo|ni idea|varios dias|algunos dias|un par de veces|not sure|dont know|don t know|some days|a few times)\b/.test(text)) return "unsure";
    if (/\b(todos|todos los dias|cada dia|every day|all of them|all|everyday)\b/.test(text)) return allowed.length ? allowed : null;
    const picked = new Set();
    for (const weekday of weekdaysIn(text)) allowed.filter((d) => weekdayOf(d) === weekday).forEach((d) => picked.add(d));
    if (/\b(hoy|today)\b/.test(text) && allowed.includes(today)) picked.add(today);
    const yesterday = shiftDay(today, 0, -1);
    if (/\b(ayer|yesterday)\b/.test(text) && !/\b(anteayer|antes de ayer)\b/.test(text) && allowed.includes(yesterday)) picked.add(yesterday);
    return picked.size ? [...picked].sort() : null;
  }
  if (kind === "duplicate") {
    const can = draft.duplicate?.canUpdate;
    if (/\b(actualiz\w*|cambi\w*|modific\w*|correg\w*|update|change|replace|reemplaz\w*|edit\w*)\b/.test(text)) return can ? "update" : "save";
    if (/\b(otr[oa]|duplic\w*|igual|guarda\w*|guardalo|another|again|save|duplicate|anyway|tambien|sumal[oa])\b/.test(text)) return "save";
    if (/\b(no|salte\w*|deja\w*|ya esta|nada|skip|leave it|never mind|nevermind|no hace falta)\b/.test(text)) return "skip";
    return null;
  }
  if (question.field === "repeat" && draft.confirmRepeat) {
    if (/\b(cada (6|seis) meses|semestral|every (6|six) months|twice a year)\b/.test(text)) return "every_6_months";
    if (/\b(cada (3|tres) meses|trimestral|every (3|three) months)\b/.test(text)) return "every_3_months";
    if (/\b(cada ano|todos los anos|anual|una vez por ano|every year|yearly|annually|once a year)\b/.test(text)) return "yearly";
    if (/\b(cada mes|mensual|every month|monthly)\b/.test(text)) return "monthly";
    if (/\b(una (sola )?vez|sola dosis|una dosis|no se repite|solo esta|once|one time|single dose|just this one|no repite)\b/.test(text)) return "once";
    return null;
  }
  if (kind === "pet" || kind === "choice") {
    const hit = chips.filter((c) => {
      const label = plain(labelOf(c));
      return label && ` ${text} `.includes(` ${label} `);
    });
    return hit.length === 1 ? hit[0].value : null;
  }
  if (kind === "date") return isPastDate(question, draft) ? pastDate(text, today) : futureDate(text, today);
  if (kind === "time") return timeOf(text);
  if (kind === "times") {
    const time = timeOf(text);
    return time ? [time] : null;
  }
  if (kind === "number") {
    const m = /(\d+(?:[.,]\d+)?)/.exec(String(raw));
    return m ? m[1].replace(",", ".") : null;
  }
  // A name, a product, a note: the owner's own words are the answer.
  const words = String(raw).replace(/\s+/g, " ").trim().replace(/[.!?¡¿]+$/g, "").replace(/^[¡¿]+/, "");
  return words ? words.slice(0, 120) : null;
}
