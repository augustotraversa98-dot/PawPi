import { describe, expect, it } from "vitest";
import { vetOwnerInviteEmail } from "./vetOwnerInvite";

const base = {
  senderName: "Florencia",
  clinicName: "Vet Patitas Felices",
  ownerFirstName: "Ana",
  petNames: ["Mango"],
  inviteUrl: "https://www.pawpi.info/i/ABC",
  inviteCode: "7HQ2-XK9P",
  expiresAt: "2027-01-12T12:00:00Z",
  unsubscribeUrl: "https://www.pawpi.info/u?t=1",
};

describe("vetOwnerInviteEmail", () => {
  it("names the person and the clinic in the subject (es)", () => {
    const e = vetOwnerInviteEmail(base);
    expect(e.subject).toBe("Florencia de Vet Patitas Felices te invita a PawPi");
    expect(e.html).toContain("La historia de Mango ya te espera en PawPi");
    expect(e.html).toContain('href="https://www.pawpi.info/i/ABC"');
    expect(e.html).toContain("Aceptar la invitación");
    expect(e.html).toContain("7HQ2-XK9P");
    expect(e.text).toContain("Hola Ana,");
    expect(e.text).toContain("Florencia, de Vet Patitas Felices, te invita a tener la historia clínica de Mango en PawPi");
    expect(e.text).toContain("Vet Patitas Felices ya tiene estos datos en su ficha de clientes. No se comparte nada con tu cuenta hasta que aceptes la invitación.");
    expect(e.text).toContain("Aceptar la invitación: https://www.pawpi.info/i/ABC");
    expect(e.text).toContain("12 de enero de 2027");
    expect(e.headers["List-Unsubscribe"]).toBe("<https://www.pawpi.info/u?t=1>");
  });

  it("falls back to the clinic alone and joins several pets (en)", () => {
    const e = vetOwnerInviteEmail({ ...base, lang: "en", senderName: " ", petNames: ["Mango", "Luna", "Toby"] });
    expect(e.subject).toBe("Vet Patitas Felices invites you to PawPi");
    expect(e.text).toContain("Mango, Luna and Toby's history is waiting for you on PawPi");
    expect(e.text).toContain("Vet Patitas Felices invites you to keep Mango, Luna and Toby's medical history on PawPi");
    expect(e.text).toContain("Nothing is shared with your account until you accept");
  });

  it("leaves out the code, expiry, highlights and button when not given", () => {
    const e = vetOwnerInviteEmail({ clinicName: "Vet Sur", petNames: [], inviteUrl: "not a url", unsubscribeUrl: base.unsubscribeUrl });
    expect(e.text.startsWith("Vet Sur\n\nLa historia de tu mascota")).toBe(true);
    expect(e.text).toContain("\n\nHola,\n\n");
    expect(e.text).toContain("La historia de tu mascota");
    expect(e.text).not.toContain("código");
    expect(e.text).not.toContain("vale hasta");
    expect(e.html).not.toContain("Aceptar la invitación");
    expect(e.text).not.toContain("Lo que ya está cargado".toUpperCase());
  });

  it("lists highlights and escapes clinic-typed text", () => {
    const e = vetOwnerInviteEmail({ ...base, clinicName: "Vet <b>Sur</b>", highlights: ["3 vacunas", "", "Última visita: 2 de noviembre"] });
    expect(e.html).toContain("Vet &lt;b&gt;Sur&lt;/b&gt;");
    expect(e.html).not.toContain("<b>Sur</b>");
    expect(e.text).toContain("• 3 vacunas\n• Última visita: 2 de noviembre");
  });

  it("requires an opt-out link and adds one-click unsubscribe", () => {
    expect(() => vetOwnerInviteEmail({ ...base, unsubscribeUrl: undefined })).toThrow(/unsubscribeUrl/);
    const e = vetOwnerInviteEmail(base);
    expect(e.headers["List-Unsubscribe"]).toBe("<https://www.pawpi.info/u?t=1>");
    expect(e.html).toContain("Dejar de recibir estos emails");
  });
});
