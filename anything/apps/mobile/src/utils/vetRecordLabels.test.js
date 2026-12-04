import i18next from "i18next";
import en from "../i18n/locales/en.json";
import es from "../i18n/locales/es.json";
import { allergySeverityLabel, conditionStatusLabel } from "./vetRecordLabels";

const make = async (lng) => {
  const inst = i18next.createInstance();
  await inst.init({ lng, resources: { en: { translation: en }, es: { translation: es } } });
  return inst.t.bind(inst);
};

describe("allergySeverityLabel", () => {
  it("shows the stored English chip value in Spanish (QA 2026-12-04: 'Severidad Mild')", async () => {
    const t = await make("es");
    expect(allergySeverityLabel(t, "Mild")).toBe("Leve");
    expect(allergySeverityLabel(t, "Moderate")).toBe("Moderada");
    expect(allergySeverityLabel(t, "Severe")).toBe("Grave");
  });

  it("handles older free-text rows in either language and any case", async () => {
    expect(allergySeverityLabel(await make("es"), "mild")).toBe("Leve");
    expect(allergySeverityLabel(await make("en"), "leve")).toBe("Mild");
    expect(allergySeverityLabel(await make("en"), " GRAVE ")).toBe("Severe");
  });

  it("keeps unknown text as typed and returns empty for no value", async () => {
    const t = await make("es");
    expect(allergySeverityLabel(t, "anafilaxia")).toBe("anafilaxia");
    expect(allergySeverityLabel(t, null)).toBe("");
    expect(allergySeverityLabel(t, "")).toBe("");
  });
});

describe("conditionStatusLabel", () => {
  it("translates the stored status values both ways", async () => {
    const es_ = await make("es");
    const en_ = await make("en");
    expect(conditionStatusLabel(es_, "active")).toBe("Activa");
    expect(conditionStatusLabel(es_, "managed")).toBe("Controlada");
    expect(conditionStatusLabel(es_, "Resolved")).toBe("Resuelta");
    expect(conditionStatusLabel(en_, "activa")).toBe("Active");
    expect(conditionStatusLabel(en_, "monitoring")).toBe("monitoring");
  });
});
