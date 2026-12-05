// QA night 2026-12-05 (Android): the emergency card showed "Castrado: spayed" — the demo row holds a lowercase id
// that the case-sensitive label lookup didn't recognise.
const mockT = jest.fn((key) =>
  ({
    "healthDataUi.spayNeuter.spayed": "Castrada",
    "healthDataUi.spayNeuter.neutered": "Castrado",
    "healthDataUi.spayNeuter.notSpayedNeutered": "Sin castrar",
  })[key] ?? key,
);
jest.mock("react-i18next", () => ({ getI18n: () => ({ t: mockT }) }));
const { spayNeuterLabel, canonicalSpayNeuter } = require("./healthText");

describe("spay/neuter label", () => {
  it("translates the canonical ids", () => {
    expect(spayNeuterLabel("Spayed")).toBe("Castrada");
    expect(spayNeuterLabel("Not spayed/neutered")).toBe("Sin castrar");
  });

  it("translates lowercase and padded ids instead of showing them raw", () => {
    expect(spayNeuterLabel("spayed")).toBe("Castrada");
    expect(spayNeuterLabel(" NEUTERED ")).toBe("Castrado");
    expect(spayNeuterLabel("not spayed/neutered")).toBe("Sin castrar");
  });

  it("leaves unknown free text and empty values as they are", () => {
    expect(spayNeuterLabel("Castrado en 2021")).toBe("Castrado en 2021");
    expect(spayNeuterLabel(null)).toBe(null);
    expect(spayNeuterLabel(undefined)).toBe(undefined);
  });

  it("canonicalSpayNeuter maps a lowercase id to the stored option (the edit chip selects it)", () => {
    expect(canonicalSpayNeuter("spayed")).toBe("Spayed");
    expect(canonicalSpayNeuter("unknown")).toBe("Unknown");
    expect(canonicalSpayNeuter("")).toBe("");
  });
});
