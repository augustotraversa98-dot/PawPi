import { getDaysUntil, getPreventiveStatus, getVaccineStatus } from "./medicationData";

// R4-3-08. The main suite runs in Europe/Rome, which leaves summer time on Sun 25 Oct 2026 (a 25-hour
// day) and enters it on Sun 29 Mar 2026 (23 hours). Days-until must stay whole calendar days.
describe("getDaysUntil across a DST change", () => {
  afterEach(() => jest.useRealTimers());

  it("counts calendar days over the 25-hour day", () => {
    jest.useFakeTimers({ now: new Date(2026, 9, 24, 10, 0) }); // Sat 24 Oct
    expect(getDaysUntil("2026-10-27")).toBe(3);
    expect(getDaysUntil("2026-10-27T00:00:00.000Z")).toBe(3); // API DATE shape
    expect(getPreventiveStatus("2026-10-27").key).toBe("dueSoon");
    expect(getDaysUntil("2026-10-24")).toBe(0);
    expect(getDaysUntil("2026-10-23")).toBe(-1);
  });

  it("counts calendar days over the 23-hour day", () => {
    jest.useFakeTimers({ now: new Date(2026, 2, 28, 22, 0) }); // Sat 28 Mar
    expect(getDaysUntil("2026-03-31")).toBe(3);
    expect(getDaysUntil("2026-03-29")).toBe(1);
  });

  it("leap day and empty input", () => {
    jest.useFakeTimers({ now: new Date(2028, 1, 28, 9, 0) });
    expect(getDaysUntil("2028-02-29")).toBe(1);
    expect(getDaysUntil("2028-03-01")).toBe(2);
    expect(getDaysUntil(null)).toBeNull();
    expect(getVaccineStatus(null).key).toBe("current");
  });
});
