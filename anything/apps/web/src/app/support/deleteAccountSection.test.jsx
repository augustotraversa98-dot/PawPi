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

  for (const [lang, md, inApp] of [
    ["en", supportEn, "Settings → Delete account"],
    ["es", supportEs, "Configuración → Eliminar cuenta"],
  ]) {
    it(`${lang}: offers the in-app path and the email path, and never says files are erased`, () => {
      const body = md.slice(md.indexOf("{#delete-account}"), md.indexOf("\n## ", md.indexOf("{#delete-account}")));
      expect(body).toContain(inApp);
      expect(body).toContain("support@pawpi.info");
      expect(body).not.toMatch(/files? (are|is|will be) (erased|deleted|removed)(?! automatically)/i);
      expect(body).not.toMatch(/archivos? (se )?(borran|eliminan)(?! automáticamente)/i);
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
