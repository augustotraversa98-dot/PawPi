// The /support "Delete your account" section is the account-deletion URL given to Google Play
// (https://www.pawpi.info/support#delete-account). Its anchor must be the same in both languages,
// and it must offer both routes: in the app, and by email without the app.
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import SupportPage from "./page";
import { headingAnchor } from "@/components/legal/LegalArticle";
import { markdownPage } from "@/lib/agent/markdown";
import supportEn from "@/content/legal/support.en.md?raw";
import supportEs from "@/content/legal/support.es.md?raw";

const section = () => document.getElementById("delete-account");

describe("/support#delete-account", () => {
  it("has the same anchor in Spanish (default) and English, with no {#…} marker shown", () => {
    render(
      <MemoryRouter initialEntries={["/support"]}>
        <SupportPage />
      </MemoryRouter>,
    );
    expect(section()?.tagName).toBe("H2");
    expect(section().textContent).toBe("Eliminar tu cuenta");
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(section()?.tagName).toBe("H2");
    expect(section().textContent).toBe("Delete your account");
    expect(document.body.textContent).not.toContain("{#");
  });

  for (const [lang, md, inApp, erased, kept] of [
    ["en", supportEn, "Settings → Delete account", "erased from our file storage", "still uses stay with it"],
    ["es", supportEs, "Configuración → Eliminar cuenta", "se borran de nuestro almacenamiento de archivos", "quedan con eso"],
  ]) {
    it(`${lang}: offers the in-app path and the email path, and says uploaded files are erased (except kept ones)`, () => {
      const body = md.slice(md.indexOf("{#delete-account}"), md.indexOf("\n## ", md.indexOf("{#delete-account}")));
      expect(body).toContain(inApp);
      expect(body).toContain("support@pawpi.info");
      // Since #903 + migration 0165, account deletion erases the uploaded files no surviving row still uses.
      expect(body).toContain(erased);
      expect(body).toContain(kept);
      expect(body).not.toMatch(/not yet erased|todavía no se borran/);
    });
  }
});

describe("headingAnchor", () => {
  it("uses an explicit {#id} and strips it from the text", () => {
    expect(headingAnchor("Delete your account {#delete-account}")).toEqual([["Delete your account"], "delete-account"]);
  });
  it("falls back to the slug of the text", () => {
    expect(headingAnchor("Contact us")).toEqual(["Contact us", "contact-us"]);
  });
});

describe("agent markdown", () => {
  it("does not show the anchor marker", () => {
    for (const lang of ["en", "es"]) {
      const md = markdownPage("/support", lang);
      expect(md).toContain(lang === "en" ? "## Delete your account\n" : "## Eliminar tu cuenta\n");
      expect(md).not.toContain("{#");
    }
  });
});
