import { DEFAULT_PUBLIC_WEB_URL, resolvePublicWebBase } from "./publicWeb";

describe("public web base (printed tag QR + shared card links)", () => {
  it("is PawPi's own domain by default, never the API host", () => {
    expect(DEFAULT_PUBLIC_WEB_URL).toBe("https://www.pawpi.info");
    expect(resolvePublicWebBase(undefined)).toBe("https://www.pawpi.info");
    expect(resolvePublicWebBase("")).toBe("https://www.pawpi.info");
    expect(resolvePublicWebBase("not a url")).toBe("https://www.pawpi.info");
  });

  it("takes an explicit http(s) override without a trailing slash", () => {
    expect(resolvePublicWebBase("https://staging.pawpi.info/")).toBe("https://staging.pawpi.info");
  });

  // A dev/simulator run pointed at the Railway backend printed the railway.app address on the QR.
  it("does not follow EXPO_PUBLIC_BASE_URL", () => {
    const before = process.env.EXPO_PUBLIC_BASE_URL;
    process.env.EXPO_PUBLIC_BASE_URL = "https://pawpi-production.up.railway.app";
    try {
      jest.isolateModules(() => {
        const { tagUrl, cardUrl } = require("@/hooks/useEmergencyCard");
        expect(tagUrl("abc")).toBe("https://www.pawpi.info/p/tag/abc");
        expect(cardUrl("xyz")).toBe("https://www.pawpi.info/p/card/xyz");
      });
    } finally {
      process.env.EXPO_PUBLIC_BASE_URL = before;
    }
  });
});
