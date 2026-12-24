import { describe, it, expect } from "vitest";
import { isPawpiImpersonation } from "./providerNameGuard";

describe("isPawpiImpersonation", () => {
  it("blocks the bare name and spacing/punctuation/case tricks", () => {
    expect(isPawpiImpersonation("PawPi")).toBe(true);
    expect(isPawpiImpersonation("pawpi")).toBe(true);
    expect(isPawpiImpersonation("Paw Pi")).toBe(true);
    expect(isPawpiImpersonation("P.a.w.P.i")).toBe(true);
    expect(isPawpiImpersonation("PAW-PI")).toBe(true);
  });

  it("blocks PawPi plus a trust-suggesting suffix", () => {
    expect(isPawpiImpersonation("PawPi Support")).toBe(true);
    expect(isPawpiImpersonation("PawPi Official")).toBe(true);
    expect(isPawpiImpersonation("PawPi Security")).toBe(true);
  });

  it("allows a real business name, including ones that merely contain similar letters", () => {
    expect(isPawpiImpersonation("Happy Paws Vet Clinic")).toBe(false);
    expect(isPawpiImpersonation("Pawsome Grooming")).toBe(false);
    expect(isPawpiImpersonation("")).toBe(false);
    expect(isPawpiImpersonation(null)).toBe(false);
  });

  it("does not block an unrelated name that happens to start with a similar prefix", () => {
    expect(isPawpiImpersonation("PawPicks Boutique")).toBe(false);
  });
});
