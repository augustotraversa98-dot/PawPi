// R2-E-16 (night 7): a vet appointment without a clinic got the English description
// "Veterinary appointment" in Spanish too. It now uses the catalog (EN+ES).
jest.mock("react-i18next", () => {
  const es = require("@/i18n/locales/es.json");
  const resolve = (k) => k.split(".").reduce((o, p) => (o == null ? o : o[p]), es);
  return { getI18n: () => ({ t: (k) => (typeof resolve(k) === "string" ? resolve(k) : k) }) };
});

import { appointmentToReminder } from "./useVetAppointmentReminders";

const base = { id: 1, pet_id: 2, title: "Vacuna", appointment_date: "2099-05-10", appointment_time: "10:00" };

test("no clinic → Spanish description", () => {
  const r = appointmentToReminder({ ...base, clinic: null });
  expect(r.description).toBe("Visita al veterinario");
});

test("a clinic name is kept as typed", () => {
  const r = appointmentToReminder({ ...base, clinic: "Clínica Ñandú" });
  expect(r.description).toBe("Clínica Ñandú");
});
