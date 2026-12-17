// E11 — the delivered digest copy is warm + honest in EN and ES, and the push body is a compact
// JSON payload the client localizes. A quiet/empty week must never read as a shame frame.
import { describe, it, expect } from "vitest";
import { digestPushBody, digestEmail, digestEmailForOwner } from "./message";

describe("digestPushBody", () => {
  it("is compact parseable JSON carrying the real counts", () => {
    const parsed = JSON.parse(
      digestPushBody({ petName: "Rex", walks: 5, ringDays: 4, streak: 12, state: "rich", weekStart: "2026-08-10" }),
    );
    expect(parsed).toEqual({
      pet: "Rex", walks: 5, ring_days: 4, streak: 12, state: "rich", week_start: "2026-08-10",
    });
  });

  it("coerces missing numbers to 0 (never NaN/undefined in the payload)", () => {
    const parsed = JSON.parse(digestPushBody({ petName: "Rex" }));
    expect(parsed.walks).toBe(0);
    expect(parsed.ring_days).toBe(0);
    expect(parsed.streak).toBe(0);
  });
});

describe("digestEmail — EN + ES, warm not shaming", () => {
  const noShame = /haven'?t|didn'?t|fail|lazy|neglect|olvidaste|abandonaste|descuidaste|fracas/i;

  it("a rich week celebrates the real numbers (es default)", () => {
    const { subject, text } = digestEmail({ petName: "Rex", walks: 5, ringDays: 4, streak: 12, state: "rich" });
    expect(subject).toContain("Rex");
    expect(text).toContain("5");
    expect(text).toContain("4/7");
    expect(text).not.toMatch(noShame);
  });

  it("a quiet week is gentle and invents no numbers", () => {
    const { text } = digestEmail({ petName: "Rex", state: "quiet" });
    expect(text).not.toMatch(/\d+ paseos|\d+ walks/); // no fabricated counts
    expect(text).not.toMatch(noShame);
  });

  it("an empty week is a soft forward nudge, never guilt", () => {
    const { text } = digestEmail({ petName: "Rex", state: "empty" });
    expect(text).not.toMatch(noShame);
  });

  it("English copy is available", () => {
    const { subject, text } = digestEmail({ locale: "en", petName: "Rex", walks: 3, ringDays: 2, streak: 0, state: "rich" });
    expect(subject).toBe("Rex's week 🐾");
    expect(text).toContain("3 walks");
    expect(text).not.toMatch(noShame);
  });
});

describe("digest email counts read naturally", () => {
  it("uses the singular for one walk and a one-day streak", () => {
    const es = digestEmail({ locale: "es", petName: "Rex", walks: 1, ringDays: 2, streak: 1 }).text;
    expect(es).toContain("1 paseo,");
    expect(es).toContain("una racha de 1 día.");
    const en = digestEmail({ locale: "en", petName: "Rex", walks: 1, ringDays: 2, streak: 1 }).text;
    expect(en).toContain("1 walk,");
  });
  it("keeps the plural otherwise", () => {
    expect(digestEmail({ locale: "es", petName: "Rex", walks: 3, streak: 4 }).text).toMatch(/3 paseos,.*racha de 4 días/);
  });
});

describe("digestEmailForOwner — ONE email per account", () => {
  const noShame = /haven'?t|didn'?t|fail|lazy|neglect|olvidaste|abandonaste|descuidaste|fracas/i;
  const four = [
    { petName: "Rex", walks: 5, ringDays: 4, streak: 12, state: "rich" },
    { petName: "Luna", walks: 1, ringDays: 0, streak: 0, state: "quiet" },
    { petName: "Toby", state: "empty" },
    { petName: "Mia", walks: 2, ringDays: 2, streak: 3, state: "rich" },
  ];

  it("one pet still gets the exact single-pet email", () => {
    const one = digestEmailForOwner({ locale: "en", pets: [four[0]] });
    expect(one).toEqual(digestEmail({ locale: "en", ...four[0] }));
  });

  it("four pets become one 'tus mascotas' email with a section per pet (es)", () => {
    const { subject, text, html } = digestEmailForOwner({ locale: "es", pets: four });
    expect(subject).toBe("La semana de tus mascotas 🐾");
    expect(text).toContain("tus 4 mascotas");
    for (const { petName } of four) {
      expect(text).toContain(petName);
      expect(html).toContain(petName);
    }
    expect(text).toContain("5 paseos");
    expect(text).not.toMatch(noShame);
  });

  it("English parity: same shape, English subject and sections", () => {
    const { subject, text } = digestEmailForOwner({ locale: "en", pets: four });
    expect(subject).toBe("Your pets' week 🐾");
    expect(text).toContain("your 4 pets");
    expect(text).toContain("5 walks");
    for (const { petName } of four) expect(text).toContain(petName);
    expect(text).not.toMatch(noShame);
  });

  it("EN and ES expose the same copy keys", () => {
    const es = digestEmailForOwner({ locale: "es", pets: four });
    const en = digestEmailForOwner({ locale: "en", pets: four });
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    expect(es.text.split("\n\n").length).toBe(en.text.split("\n\n").length);
  });
});
