import { describe, it, expect } from "vitest";
import {
  blockRange,
  findAppointments,
  findService,
  findSharedPets,
  foldName,
  lengthOf,
  namesMatch,
  rangeFor,
  todayInZone,
} from "./voiceActions";

const BA = "America/Argentina/Buenos_Aires"; // UTC-3, no DST
const NOW = new Date("2026-12-10T12:00:00Z");

describe("names", () => {
  it("ignore case and accents, and match whole words", () => {
    expect(foldName("  Lúna  ")).toBe("luna");
    expect(namesMatch("toby", "Toby Pérez")).toBe(true);
    expect(namesMatch("Pérez", "toby perez")).toBe(true);
    expect(namesMatch("to", "Toby")).toBe(false);
    expect(namesMatch("", "Toby")).toBe(false);
  });
});

describe("times in the business's zone", () => {
  it("builds the ISO range of an appointment, 30 min by default", () => {
    expect(rangeFor("2026-12-11", "15:00", 45, BA)).toEqual({
      starts_at: "2026-12-11T18:00:00.000Z",
      ends_at: "2026-12-11T18:45:00.000Z",
    });
    expect(rangeFor("2026-12-11", "15:00", null, BA).ends_at).toBe("2026-12-11T18:30:00.000Z");
    expect(rangeFor("2026-12-11", "bad", 30, BA)).toBeNull();
  });

  it("blocks the whole day when no times were said", () => {
    expect(blockRange({ date: "2026-12-24", start: null, end: null }, BA)).toEqual({
      starts_at: "2026-12-24T03:00:00.000Z",
      ends_at: "2026-12-25T03:00:00.000Z",
    });
    expect(blockRange({ date: "2026-12-24", start: "14:00", end: "18:00" }, BA).starts_at).toBe("2026-12-24T17:00:00.000Z");
  });

  it("knows the business's today", () => {
    expect(todayInZone(BA, new Date("2026-12-11T02:00:00Z"))).toBe("2026-12-10");
  });
});

describe("findAppointments", () => {
  const bookings = [
    { id: 1, booking_status: "confirmed", pet_name: "Luna", owner_name: "Ana Gómez", start_at: "2026-12-11T18:00:00Z", end_at: "2026-12-11T18:45:00Z" },
    { id: 2, booking_status: "cancelled", pet_name: "Luna", owner_name: "Ana Gómez", start_at: "2026-12-12T18:00:00Z", end_at: "2026-12-12T18:30:00Z" },
    { id: 3, booking_status: "confirmed", pet_name: "Luna", owner_name: "Juan", start_at: "2026-12-09T18:00:00Z", end_at: "2026-12-09T18:30:00Z" },
  ];
  const entries = [
    { id: 9, kind: "appointment", pet_name: "Toby", client_name: "Juan", starts_at: "2026-12-15T13:00:00Z", ends_at: "2026-12-15T14:00:00Z" },
    { id: 10, kind: "block", title: "Luna", starts_at: "2026-12-15T13:00:00Z", ends_at: "2026-12-15T14:00:00Z" },
  ];

  it("finds a live, upcoming appointment by pet; never a cancelled one, a past one or a block", () => {
    const found = findAppointments({ pet_name: "luna" }, { bookings, entries, timeZone: BA, now: NOW });
    expect(found.map((f) => `${f.source}-${f.id}`)).toEqual(["booking-1"]);
    expect(lengthOf(found[0])).toBe(45);
  });

  it("finds a hand-added appointment by client, and narrows by the day and time said", () => {
    expect(findAppointments({ client_name: "Juan" }, { bookings, entries, timeZone: BA, now: NOW }).map((f) => f.id)).toEqual([9]);
    // A day said → past ones count too (the speaker named it).
    expect(
      findAppointments({ client_name: "Juan", from_date: "2026-12-09", from_start: "15:00" }, { bookings, entries, timeZone: BA, now: NOW }).map((f) => f.id),
    ).toEqual([3]);
  });

  it("needs every name said to fit", () => {
    expect(findAppointments({ pet_name: "Luna", client_name: "Juan" }, { bookings, entries, timeZone: BA, now: NOW })).toEqual([]);
    expect(findAppointments({}, { bookings, entries, timeZone: BA, now: NOW })).toEqual([]);
  });
});

describe("findSharedPets / findService", () => {
  it("matches shared pets by name", () => {
    const pets = [{ pet_id: 1, pet_name: "Toby" }, { pet_id: 2, pet_name: "Toby" }, { pet_id: 3, pet_name: "Mora" }];
    expect(findSharedPets("toby", pets).map((p) => p.pet_id)).toEqual([1, 2]);
    expect(findSharedPets("Luna", pets)).toEqual([]);
  });

  it("finds one active service, exact name first", () => {
    const services = [
      { id: 1, name: "Baño" },
      { id: 2, name: "Baño y corte" },
      { id: 3, name: "Consulta", active: false },
    ];
    expect(findService("bano", services)?.id).toBe(1);
    expect(findService("corte", services)?.id).toBe(2);
    expect(findService("Consulta", services)).toBeNull();
    expect(findService(null, services)).toBeNull();
  });
});
