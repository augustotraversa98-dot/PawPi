// Guided Quick add topics: the species filter, and onboarding's first interview narrowing them to what the owner picked.
import { guidedTopicsFor, readTopicsParam } from "./guided";
import { interviewTopicsFor } from "@/utils/onboardingQuickSetup";

jest.mock("@/components/Health/Reminders/MedicalCareRoutineModal", () => ({ defaultItemFor: () => ({}) }));

describe("guidedTopicsFor", () => {
  it("vaccines for dogs and cats only, walks for dogs only", () => {
    expect(guidedTopicsFor("dog")).toContain("rabies");
    expect(guidedTopicsFor("cat")).not.toContain("walks");
    expect(guidedTopicsFor("bird")).not.toContain("rabies");
  });

  it("`only` narrows to the picked topics, still in order and still per species", () => {
    expect(guidedTopicsFor("dog", ["food", "rabies"])).toEqual(["rabies", "food"]);
    expect(guidedTopicsFor("bird", ["rabies", "food"])).toEqual(["food"]);
    expect(guidedTopicsFor("dog", null)).toEqual(guidedTopicsFor("dog"));
  });
});

describe("readTopicsParam", () => {
  it("keeps only known topic keys; nothing known means ask everything", () => {
    expect(readTopicsParam("rabies,food,nope")).toEqual(["rabies", "food"]);
    expect(readTopicsParam(["walks"])).toEqual(["walks"]);
    expect(readTopicsParam("")).toBeNull();
    expect(readTopicsParam(undefined)).toBeNull();
  });
});

describe("interviewTopicsFor", () => {
  it("Health asks health topics, Tracking routine topics, both ask each once, others ask nothing", () => {
    expect(interviewTopicsFor(["health"])).toEqual(["rabies", "core_vaccine", "deworming", "flea_tick", "medications", "allergies", "conditions"]);
    expect(interviewTopicsFor(["tracking"])).toEqual(["rabies", "core_vaccine", "food", "walks", "weight"]);
    const both = interviewTopicsFor(["tracking", "health"]);
    expect(new Set(both).size).toBe(both.length);
    expect(both).toHaveLength(10);
    expect(interviewTopicsFor(["social", "training"])).toEqual([]);
  });
});
