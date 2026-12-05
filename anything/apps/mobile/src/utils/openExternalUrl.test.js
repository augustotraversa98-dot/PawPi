// Provider links are free text: a missing scheme made Linking.openURL reject on Android (dead chip +
// unhandled rejection). openExternalUrl normalizes, refuses non-web schemes and never throws.
import { Linking } from "react-native";
import { normalizeExternalUrl, openExternalUrl } from "./openExternalUrl";

describe("normalizeExternalUrl", () => {
  test.each([
    ["https://shop.example", "https://shop.example"],
    ["  http://shop.example/a  ", "http://shop.example/a"],
    ["www.shop.example", "https://www.shop.example"],
    ["instagram.com/shop", "https://instagram.com/shop"],
    ["shop.example:8080/x", "https://shop.example:8080/x"],
    ["mailto:hi@shop.example", "mailto:hi@shop.example"],
  ])("%s -> %s", (raw, out) => expect(normalizeExternalUrl(raw)).toBe(out));

  test("rejects empty, non-strings and unsafe schemes", () => {
    expect(normalizeExternalUrl("")).toBeNull();
    expect(normalizeExternalUrl("   ")).toBeNull();
    expect(normalizeExternalUrl(null)).toBeNull();
    expect(normalizeExternalUrl(42)).toBeNull();
    expect(normalizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeExternalUrl("intent://x#Intent;end")).toBeNull();
    expect(normalizeExternalUrl("file:///sdcard/x")).toBeNull();
  });

  test("maps a bare @handle to Instagram only when asked", () => {
    expect(normalizeExternalUrl("@pawshop", { instagram: true })).toBe(
      "https://www.instagram.com/pawshop",
    );
    expect(normalizeExternalUrl("@pawshop")).toBe("https://@pawshop");
  });
});

describe("openExternalUrl", () => {
  afterEach(() => jest.restoreAllMocks());

  test("opens the normalized URL and resolves true", async () => {
    const spy = jest.spyOn(Linking, "openURL").mockResolvedValue();
    await expect(openExternalUrl(" www.shop.example ")).resolves.toBe(true);
    expect(spy).toHaveBeenCalledWith("https://www.shop.example");
  });

  test("swallows an openURL rejection (no unhandled promise) and resolves false", async () => {
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("Could not open URL"));
    await expect(openExternalUrl("https://shop.example")).resolves.toBe(false);
  });

  test("does not call openURL for an unusable value", async () => {
    const spy = jest.spyOn(Linking, "openURL").mockResolvedValue();
    spy.mockClear();
    await expect(openExternalUrl("javascript:alert(1)")).resolves.toBe(false);
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("Instagram handles and failure feedback (round 2)", () => {
  const { Alert } = require("react-native");
  afterEach(() => jest.restoreAllMocks());

  test("a bare handle without @ opens Instagram; a dotted value stays a website", () => {
    expect(normalizeExternalUrl("pawshop_ba", { instagram: true })).toBe("https://www.instagram.com/pawshop_ba");
    expect(normalizeExternalUrl("pawshop.com.ar", { instagram: true })).toBe("https://pawshop.com.ar");
    expect(normalizeExternalUrl("pawshop")).toBe("https://pawshop");
  });

  test("a link that cannot open tells the person (never a silent dead chip)", async () => {
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("No Activity found"));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await expect(openExternalUrl("https://shop.example")).resolves.toBe(false);
    expect(alert).toHaveBeenCalledTimes(1);
    alert.mockClear();
    await expect(openExternalUrl("javascript:alert(1)")).resolves.toBe(false);
    expect(alert).toHaveBeenCalledTimes(1);
  });

  test("silent: true leaves the message to the caller", async () => {
    jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("x"));
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    await expect(openExternalUrl("https://shop.example", { silent: true })).resolves.toBe(false);
    expect(alert).not.toHaveBeenCalled();
  });
});
