// /support#delete-account is the account-deletion URL given to Google Play: opening it must land ON the section, even
// though the page body is rendered by React after load (the browser's own #fragment jump finds nothing then).
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import SupportPage from "@/app/support/page";

let scrolled;
beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = vi.fn(function () {
    scrolled.push(this.id);
  });
  window.requestAnimationFrame = (cb) => {
    cb();
    return 1;
  };
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
});

describe("legal pages scroll to the #section in the URL", () => {
  it("/support#delete-account scrolls to the Delete your account heading", () => {
    window.history.replaceState(null, "", "/support#delete-account");
    render(
      <MemoryRouter initialEntries={["/support"]}>
        <SupportPage />
      </MemoryRouter>,
    );
    expect(scrolled).toContain("delete-account");
  });

  it("no #section: no scrolling", () => {
    window.history.replaceState(null, "", "/support");
    render(
      <MemoryRouter initialEntries={["/support"]}>
        <SupportPage />
      </MemoryRouter>,
    );
    expect(scrolled).toEqual([]);
  });

  it("an unknown #section does nothing (no error)", () => {
    window.history.replaceState(null, "", "/support#nope");
    expect(() =>
      render(
        <MemoryRouter initialEntries={["/support"]}>
          <SupportPage />
        </MemoryRouter>,
      ),
    ).not.toThrow();
    expect(scrolled).toEqual([]);
  });
});
