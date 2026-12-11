// The short plain-language questions and hints the server writes itself (EN, and Spanish with Argentine voseo).

import { displayDate } from "./dates";

const COPY = {
  en: {
    name: {
      vaccination: "Which vaccine was it?",
      medication: "What is the medication called?",
      routine: "Which medication is it?",
    },
    date_given: "When was it given?",
    product_name: "Which product was it?",
    last_given: "When was it last given?",
    appointment_date: "What day is the visit?",
    appointment_time: "What time is the visit?",
    weight: "What was the weight?",
    weight_unit: "Was that in kg or lb?",
    log_kind: "What would you like to log?",
    routine_kind: "Is this about meals, walks or medication?",
    times: "At what time?",
    title: "What should the reminder say?",
    next_due: "When should the reminder start?",
    repeat: "How often should it repeat?",
    allergen: "What is the allergy to?",
    condition: "Which condition is it?",
    note: "What should the note say?",
    note_date: "What date is the note for?",
    pet: "Which pet is this for?",
    end_date: "Until which day did this happen?",
    days: "Which days was it?",
    repeatOrOnce: "Does it repeat, or is it a single dose?",
    badDate: "That date doesn't look right. Which date was it?",
    overdue: (date) => `This was due on ${date}. When do you want to be reminded?`,
    typicalHint: "Typical interval. Confirm it with your vet.",
    vetVisit: "Vet visit",
  },
  es: {
    name: {
      vaccination: "¿Qué vacuna fue?",
      medication: "¿Cómo se llama el medicamento?",
      routine: "¿Qué medicamento es?",
    },
    date_given: "¿Cuándo se aplicó?",
    product_name: "¿Qué producto fue?",
    last_given: "¿Cuándo fue la última vez?",
    appointment_date: "¿Qué día es la visita?",
    appointment_time: "¿A qué hora es la visita?",
    weight: "¿Cuánto pesó?",
    weight_unit: "¿Era en kg o en libras?",
    log_kind: "¿Qué querés registrar?",
    routine_kind: "¿Es sobre comidas, paseos o medicación?",
    times: "¿A qué hora?",
    title: "¿Qué tiene que decir el recordatorio?",
    next_due: "¿Cuándo querés que empiece el recordatorio?",
    repeat: "¿Cada cuánto querés que se repita?",
    allergen: "¿A qué es la alergia?",
    condition: "¿Qué condición es?",
    note: "¿Qué tiene que decir la nota?",
    note_date: "¿De qué fecha es la nota?",
    pet: "¿Para qué mascota es?",
    end_date: "¿Hasta qué día pasó esto?",
    days: "¿Qué días fue?",
    repeatOrOnce: "¿Se repite o es una sola dosis?",
    badDate: "Esa fecha no parece correcta. ¿Qué fecha fue?",
    overdue: (date) => `Esto tocaba el ${date}. ¿Cuándo querés que te lo recordemos?`,
    typicalHint: "Intervalo habitual. Confirmalo con tu veterinario.",
    vetVisit: "Visita al veterinario",
  },
};

const copyFor = (locale) => (locale === "en" ? COPY.en : COPY.es);

export function missingQuestion(locale, type, field) {
  const entry = copyFor(locale)[field];
  if (typeof entry === "string") return entry;
  return entry?.[type] ?? entry?.medication ?? null;
}

export const repeatQuestion = (locale) => copyFor(locale).repeatOrOnce;
export const badDateQuestion = (locale) => copyFor(locale).badDate;
export const overdueQuestion = (locale, day) => copyFor(locale).overdue(displayDate(day, locale));
export const typicalHint = (locale) => copyFor(locale).typicalHint;
export const vetVisitTitle = (locale) => copyFor(locale).vetVisit;
