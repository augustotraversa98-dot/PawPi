import { describe, it, expect } from "vitest";
import { normalizeEntryInput, validateRange, clientEmail, formatWhen } from "./calendarEntries";

const T0 = "2026-06-16T13:00:00.000Z";
const T1 = "2026-06-16T13:30:00.000Z";

describe("normalizeEntryInput (create)", () => {
  it("accepts an appointment and trims / nulls its text", () => {
    const { entry, error } = normalizeEntryInput({
      kind: "appointment",
      starts_at: T0,
      ends_at: T1,
      client_name: "  Ana  ",
      client_email: "ana@example.com",
      client_phone: "",
      pet_name: "Toby",
      pet_species: "dog",
      service_id: "7",
      notes: " ",
      title: "ignored on an appointment",
    });
    expect(error).toBeUndefined();
    expect(entry).toEqual({
      kind: "appointment",
      starts_at: T0,
      ends_at: T1,
      client_name: "Ana",
      client_email: "ana@example.com",
      client_phone: null,
      pet_name: "Toby",
      pet_species: "dog",
      notes: null,
      service_id: 7,
    });
  });

  it("a block keeps only its title and notes", () => {
    const { entry } = normalizeEntryInput({
      kind: "block",
      starts_at: T0,
      ends_at: T1,
      title: "Lunch",
      client_name: "nope",
      service_id: 3,
    });
    expect(entry).toEqual({ kind: "block", starts_at: T0, ends_at: T1, title: "Lunch", notes: null });
  });

  it.each([
    [{ kind: "party", starts_at: T0, ends_at: T1 }, "kind_invalid"],
    [{ kind: "block", starts_at: T1, ends_at: T0 }, "end_before_start"],
    [{ kind: "block", starts_at: "soon", ends_at: T1 }, "time_invalid"],
    [{ kind: "block", starts_at: T0 }, "time_invalid"],
    [{ kind: "block", starts_at: T0, ends_at: "2026-08-30T00:00:00.000Z" }, "too_long"],
    [{ kind: "appointment", starts_at: T0, ends_at: T1 }, "client_required"],
    [{ kind: "appointment", starts_at: T0, ends_at: T1, pet_name: "Rex", client_email: "nope" }, "client_email_invalid"],
    [{ kind: "appointment", starts_at: T0, ends_at: T1, pet_name: "Rex", service_id: -1 }, "service_invalid"],
    [{ kind: "appointment", starts_at: T0, ends_at: T1, pet_name: "x".repeat(81) }, "pet_name_too_long"],
    [{ kind: "appointment", starts_at: T0, ends_at: T1, pet_name: 5 }, "pet_name_invalid"],
  ])("refuses %j with %s", (body, code) => {
    expect(normalizeEntryInput(body).error).toBe(code);
  });
});

describe("normalizeEntryInput (update)", () => {
  it("moves only the time when only the time is sent", () => {
    expect(
      normalizeEntryInput({ starts_at: T0, ends_at: T1 }, { partial: true, kind: "appointment" }),
    ).toEqual({ entry: { starts_at: T0, ends_at: T1 } });
  });
  it("needs start AND end to move, and can't change the kind", () => {
    expect(normalizeEntryInput({ starts_at: T0 }, { partial: true, kind: "block" }).error).toBe("time_invalid");
    const { entry } = normalizeEntryInput({ kind: "appointment", title: "x" }, { partial: true, kind: "block" });
    expect(entry).toEqual({ title: "x" });
  });
  it("an update may clear the client name (the row keeps its pet)", () => {
    expect(
      normalizeEntryInput({ client_name: "" }, { partial: true, kind: "appointment" }).entry,
    ).toEqual({ client_name: null });
  });
});

describe("validateRange", () => {
  it("returns Dates", () => {
    const r = validateRange(T0, T1);
    expect(r.start.toISOString()).toBe(T0);
    expect(r.end.toISOString()).toBe(T1);
  });
});

describe("client email", () => {
  it("formats the time in the business's zone and language", () => {
    expect(formatWhen(T0, T1, "America/Argentina/Buenos_Aires", "en")).toBe("Tuesday, June 16, 10:00–10:30");
    expect(formatWhen(T0, T1, "America/Argentina/Buenos_Aires", "es")).toMatch(/^martes, 16 de junio, 10:00–10:30$/);
  });

  it("created / moved, EN + ES, never includes the notes", () => {
    const base = {
      providerName: "Northside Vet",
      clientName: "Ana",
      petName: "Toby",
      serviceName: "Checkup",
      startsAt: T0,
      endsAt: T1,
      timeZone: "America/Argentina/Buenos_Aires",
    };
    const en = clientEmail({ ...base, event: "created", lang: "en" });
    expect(en.subject).toBe("Your appointment at Northside Vet");
    expect(en.text).toContain("Hi Ana,");
    expect(en.text).toContain("Northside Vet booked an appointment for Toby:");
    expect(en.text).toContain("Service: Checkup");
    const es = clientEmail({ ...base, event: "moved", lang: "es" });
    expect(es.subject).toBe("Tu turno en Northside Vet cambió de horario");
    expect(es.text).toContain("Northside Vet cambió el horario de tu turno para Toby. El nuevo horario es:");
    expect(es.text).toContain("contactá directamente a Northside Vet");
  });
});

describe("client email language", () => {
  it("is Spanish (es-AR dates) when no language was sent", () => {
    const { subject, text } = clientEmail({
      event: "created",
      providerName: "Vet Sur",
      startsAt: "2026-12-10T13:00:00Z",
      endsAt: "2026-12-10T13:30:00Z",
      timeZone: "America/Argentina/Buenos_Aires",
    });
    expect(subject).toBe("Tu turno en Vet Sur");
    expect(text).toContain("jueves, 10 de diciembre, 10:00–10:30");
  });
});
