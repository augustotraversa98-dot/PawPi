describe("mapsAvailable", () => {
  const load = (os, expoConfig) => {
    jest.resetModules();
    jest.doMock("react-native", () => ({ Platform: { OS: os } }));
    jest.doMock("expo-constants", () => ({ __esModule: true, default: { expoConfig } }));
    return require("./mapsAvailable").mapsAvailable;
  };

  it("is always true on iOS (Apple Maps needs no key)", () => {
    expect(load("ios", {})()).toBe(true);
  });

  it("is false on Android when no Google Maps key was baked into the build", () => {
    expect(load("android", { android: {} })()).toBe(false);
    expect(load("android", undefined)()).toBe(false);
  });

  it("is true on Android once a Google Maps key is configured", () => {
    const cfg = { android: { config: { googleMaps: { apiKey: "test-key" } } } };
    expect(load("android", cfg)()).toBe(true);
  });

  it("keeps existing behaviour on web", () => {
    expect(load("web", {})()).toBe(true);
  });
});
