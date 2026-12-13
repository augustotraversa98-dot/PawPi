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
    expect(e.text).toContain("Florencia, de Vet Patitas Felices, pasó la historia clínica de Mango a PawPi");
    expect(e.text).toContain("Aceptar la invitación: https://www.pawpi.info/i/ABC");
    expect(e.text).toContain("12 de enero de 2027");
    expect(e.headers).toEqual({});
  });

  it("falls back to the clinic alone and joins several pets (en)", () => {
    const e = vetOwnerInviteEmail({ ...base, lang: "en", senderName: " ", petNames: ["Mango", "Luna", "Toby"] });
    expect(e.subject).toBe("Vet Patitas Felices invites you to PawPi");
    expect(e.text).toContain("Mango, Luna and Toby's history is waiting for you on PawPi");
    expect(e.text).toContain("Vet Patitas Felices moved Mango, Luna and Toby's medical history");
  });

  it("leaves out the code, expiry, highlights and button when not given", () => {
    const e = vetOwnerInviteEmail({ clinicName: "Vet Sur", petNames: [], inviteUrl: "not a url" });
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

  it("adds one-click unsubscribe when the flow has an opt-out link", () => {
    const e = vetOwnerInviteEmail({ ...base, unsubscribeUrl: "https://www.pawpi.info/u?t=1" });
    expect(e.headers["List-Unsubscribe"]).toBe("<https://www.pawpi.info/u?t=1>");
    expect(e.html).toContain("Dejar de recibir estos emails");
  });
});
