import { setCurrentSpecies, getCurrentSpecies, withSpecies } from "./speciesState";
import { sanitizeEvent } from "./validate";

afterEach(() => setCurrentSpecies(null));

test("only registry species are kept", () => {
  setCurrentSpecies("cat");
  expect(getCurrentSpecies()).toBe("cat");
  setCurrentSpecies("Luna the cat");
  expect(getCurrentSpecies()).toBeNull();
});

test("screen views, features and funnels carry the active species; other events do not", () => {
  setCurrentSpecies("cat");
  expect(withSpecies("screen_view", { screen: "/health" })).toEqual({ screen: "/health", species: "cat" });
  expect(withSpecies("feature_used", { feature: "search" })).toEqual({ feature: "search", species: "cat" });
  expect(withSpecies("tap", { target: "back", screen: "/" })).toEqual({ target: "back", screen: "/" });
  expect(sanitizeEvent("feature_used", withSpecies("feature_used", { feature: "search" }))).toEqual({
    feature: "search",
    species: "cat",
  });
});

test("no active pet: the event is unchanged (species is optional)", () => {
  expect(withSpecies("screen_view", { screen: "/" })).toEqual({ screen: "/" });
  expect(sanitizeEvent("screen_view", { screen: "/" })).toEqual({ screen: "/" });
});
