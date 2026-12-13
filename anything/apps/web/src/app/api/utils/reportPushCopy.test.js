import { describe, it, expect } from "vitest";
import { renderOwnerPushContent, ownerPushTypeInfo } from "./ownerNotifications";
import { aliasForLegacyClient } from "./notificationLegacyTypes";

// Report outcome pushes (0207): Meta-style wording, thankful and never harsh, in the recipient's language.
const body = (o) => JSON.stringify({ report_id: 3, target_type: "post", target_id: 71, reason: "not_a_pet", ...o });

describe("report_resolved / content_removed push copy", () => {
  it("both ring as transactional owner pushes in the 'owner_reports' category", () => {
    expect(ownerPushTypeInfo("report_resolved")).toEqual({ category: "owner_reports", promotional: false });
    expect(ownerPushTypeInfo("content_removed")).toEqual({ category: "owner_reports", promotional: false });
  });

  it("thanks the reporter and says what happened (EN + ES)", () => {
    const en = renderOwnerPushContent("report_resolved", "en", { body: body({ outcome: "actioned" }) });
    expect(en.title).toBe("Thanks for your report");
    expect(en.body).toContain("We removed the post you reported because it goes against our Community Guidelines.");
    const es = renderOwnerPushContent("report_resolved", "es", { body: body({ outcome: "dismissed", preset: "kept_pet_visible" }) });
    expect(es.title).toBe("Gracias por tu reporte");
    expect(es.body).toContain("Revisamos la publicación que reportaste.");
    expect(es.body).toContain("Pudimos ver una mascota.");
  });

  it("shows the team's note when there is one", () => {
    const en = renderOwnerPushContent("report_resolved", "en", { body: body({ outcome: "actioned", note: "Thanks!" }) });
    expect(en.body).toContain("Note from our team: “Thanks!”");
  });

  it("tells the author their content was removed, never who reported it", () => {
    const en = renderOwnerPushContent("content_removed", "en", { body: body({ preset: "removed_not_a_pet" }) });
    expect(en.title).toBe("We removed your post");
    expect(en.body).toContain("goes against our Community Guidelines");
    const es = renderOwnerPushContent("content_removed", "es", { body: body({}) });
    expect(es.title).toBe("Eliminamos tu publicación");
    expect(`${en.title} ${en.body} ${es.body}`).not.toMatch(/report/i);
  });
});

describe("older builds get moderation rows as a plain sentence", () => {
  const rows = [
    { type: "report_resolved", body: body({ outcome: "actioned", note: "Gracias" }) },
    { type: "content_removed", body: body({}) },
    { type: "report_received", body: body({}) },
  ];
  it("a build before types v3 never sees the JSON", () => {
    const out = aliasForLegacyClient(rows, 2, { locale: "es" });
    expect(out[0].body).toBe(
      "Gracias por tu reporte. Eliminamos el contenido porque no cumple nuestras Normas comunitarias. Nota de nuestro equipo: “Gracias”",
    );
    expect(out[1].body).toContain("Eliminamos algo que publicaste");
    expect(out[2].body).toContain("consola de moderación");
  });
  it("a v3 build gets the rows as stored", () => {
    expect(aliasForLegacyClient(rows, 3)).toBe(rows);
  });
});
