import { describe, it, expect } from "vitest";
import { resetEmailBody, resetLang } from "./passwordResetEmail.js";
import { buildResetLink } from "./passwordResetToken.js";

describe("password-reset email language", () => {
  it("is Spanish unless English was asked for", () => {
    expect(resetLang(undefined)).toBe("es");
    expect(resetLang("pt")).toBe("es");
    expect(resetLang("en")).toBe("en");
  });
  it("writes the Spanish email (voseo) with the link", () => {
    const { subject, text, html } = resetEmailBody("https://x/r?token=a", "es");
    expect(subject).toBe("Restablecé tu contraseña de PawPi");
    expect(text).toContain("Hola,");
    expect(text).toContain("https://x/r?token=a");
    expect(html).toContain("Elegir una contraseña nueva");
    expect(text).not.toMatch(/Someone|password stays/);
  });
  it("keeps the English email for English readers", () => {
    const { subject, html } = resetEmailBody("https://x", "en");
    expect(subject).toBe("Reset your PawPi password");
    expect(html).toContain("Set a new password");
  });
  it("the link opens the reset page in the same language", () => {
    expect(buildResetLink("https://pawpi.app", "t k", "es")).toBe("https://pawpi.app/account/reset-password?token=t%20k&lang=es");
    expect(buildResetLink("https://pawpi.app", "t", undefined)).toBe("https://pawpi.app/account/reset-password?token=t");
  });
});
