// @vitest-environment node
import { describe, it, expect } from "vitest";
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  hotp,
  loadTotpKey,
  looksLikeRecoveryCode,
  otpauthUri,
  totpCode,
  verifyTotp,
} from "./adminTotp.js";

// RFC 6238 appendix B, SHA-1 seed, last 6 digits.
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));
const KEY = Buffer.alloc(32, 7);

describe("TOTP maths", () => {
  it("matches the RFC 6238 test vectors", () => {
    expect(verifyTotp(RFC_SECRET, "287082", { nowMs: 59_000 })).toBe(1);
    expect(verifyTotp(RFC_SECRET, "081804", { nowMs: 1111111109_000 })).toBe(Math.floor(1111111109 / 30));
    expect(verifyTotp(RFC_SECRET, "005924", { nowMs: 1234567890_000 })).toBe(Math.floor(1234567890 / 30));
    expect(hotp(Buffer.from("12345678901234567890"), 0)).toBe("755224"); // RFC 4226 vector
  });

  it("base32 round-trips", () => {
    const buf = Buffer.from([0, 1, 2, 250, 251, 255, 9, 10]);
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it("accepts one step of clock drift either way, not two", () => {
    const secret = generateTotpSecret();
    const nowMs = 1_800_000_000_000;
    const step = Math.floor(nowMs / 30_000);
    expect(verifyTotp(secret, totpCode(secret, step - 1), { nowMs })).toBe(step - 1);
    expect(verifyTotp(secret, totpCode(secret, step + 1), { nowMs })).toBe(step + 1);
    expect(verifyTotp(secret, totpCode(secret, step - 2), { nowMs })).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step + 2), { nowMs })).toBeNull();
  });

  it("never accepts the same (or an older) step twice", () => {
    const secret = generateTotpSecret();
    const nowMs = 1_800_000_000_000;
    const step = Math.floor(nowMs / 30_000);
    const code = totpCode(secret, step);
    expect(verifyTotp(secret, code, { nowMs, lastUsedStep: step - 1 })).toBe(step);
    expect(verifyTotp(secret, code, { nowMs, lastUsedStep: step })).toBeNull();
    expect(verifyTotp(secret, code, { nowMs, lastUsedStep: step + 1 })).toBeNull();
  });

  it("rejects junk without throwing", () => {
    expect(verifyTotp(RFC_SECRET, "", { nowMs: 59_000 })).toBeNull();
    expect(verifyTotp(RFC_SECRET, "28708", { nowMs: 59_000 })).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", { nowMs: 59_000 })).toBeNull();
    expect(verifyTotp("not base32!", "287082", { nowMs: 59_000 })).toBeNull();
    expect(verifyTotp(RFC_SECRET, "287 082", { nowMs: 59_000 })).toBe(1);
  });

  it("builds an otpauth URI an authenticator app reads", () => {
    const uri = otpauthUri({ secret: "ABC", account: "a@b.c", issuer: "admin.example" });
    expect(uri).toMatch(/^otpauth:\/\/totp\/admin\.example%3Aa%40b\.c\?/);
    expect(uri).toContain("secret=ABC");
    expect(uri).toContain("issuer=admin.example");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("period=30");
  });
});

describe("key, encryption and recovery codes", () => {
  it("loads only a 32-byte key", () => {
    expect(loadTotpKey({})).toBeNull();
    expect(loadTotpKey({ ADMIN_TOTP_KEY: "short" })).toBeNull();
    expect(loadTotpKey({ ADMIN_TOTP_KEY: "ab".repeat(32) })?.length).toBe(32);
    expect(loadTotpKey({ ADMIN_TOTP_KEY: Buffer.alloc(32, 1).toString("base64") })?.length).toBe(32);
  });

  it("encrypts the secret; another key or a tampered value reads as null", () => {
    const enc = encryptSecret("SECRETSECRET", KEY);
    expect(enc.startsWith("enc:v1:")).toBe(true);
    expect(enc).not.toContain("SECRETSECRET");
    expect(decryptSecret(enc, KEY)).toBe("SECRETSECRET");
    expect(decryptSecret(enc, Buffer.alloc(32, 8))).toBeNull();
    expect(decryptSecret(enc.slice(0, -4) + "AAAA", KEY)).toBeNull();
    expect(decryptSecret("SECRETSECRET", KEY)).toBeNull();
  });

  it("makes 10 distinct recovery codes, hashed with the key and forgiving about case and dashes", () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const code of codes) {
      expect(code).toMatch(/^[a-z2-9]{5}-[a-z2-9]{5}$/);
      expect(looksLikeRecoveryCode(code)).toBe(true);
    }
    expect(looksLikeRecoveryCode("123456")).toBe(false);
    const [code] = codes;
    expect(hashRecoveryCode(code.toUpperCase().replace("-", " "), KEY)).toBe(hashRecoveryCode(code, KEY));
    expect(hashRecoveryCode(code, KEY)).not.toBe(hashRecoveryCode(code, Buffer.alloc(32, 8)));
    expect(hashRecoveryCode(code, KEY)).not.toContain(code.replace("-", ""));
  });
});
