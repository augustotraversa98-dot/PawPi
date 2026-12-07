import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router";

// The reset page checks the emailed link when it opens, so an expired or used link says so before
// the user types a new password.

import ResetPasswordPage from "./page";

function open({ token = "tok", languages = ["en-US"], check }) {
  vi.spyOn(window.navigator, "languages", "get").mockReturnValue(languages);
  window.history.replaceState({}, "", `/account/reset-password?token=${token}`);
  const fetchMock = vi.fn(async (url) => check(url));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <MemoryRouter initialEntries={[`/account/reset-password?token=${token}`]}>
      <ResetPasswordPage />
    </MemoryRouter>,
  );
  return fetchMock;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("the reset page checks the link when it opens", () => {
  it("an expired or used link says so, with a way to request a new one", async () => {
    const fetchMock = open({ check: () => json({ status: "invalid" }) });
    expect(await screen.findByText("This link no longer works")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute(
      "href",
      expect.stringContaining("/account/forgot-password"),
    );
    expect(screen.queryByText("Save new password")).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/account/reset-password/check");
    expect(JSON.parse(init.body)).toEqual({ token: "tok" });
  });

  it("says it in Spanish for a Spanish phone", async () => {
    open({ languages: ["es-AR"], check: () => json({ status: "invalid" }) });
    expect(await screen.findByText("Este enlace ya no funciona")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pedir un enlace nuevo" })).toBeInTheDocument();
  });

  it("a live link shows the form", async () => {
    open({ check: () => json({ status: "valid" }) });
    expect(await screen.findByText("Save new password")).toBeInTheDocument();
  });

  it("if the check can't answer, the form shows as before", async () => {
    open({ check: () => json({ status: "unknown" }) });
    expect(await screen.findByText("Save new password")).toBeInTheDocument();
  });

  it("if the check fails outright, the form shows as before", async () => {
    open({ check: () => Promise.reject(new TypeError("offline")) });
    expect(await screen.findByText("Save new password")).toBeInTheDocument();
  });

  it("a link that dies while the page is open switches to the expired screen on save", async () => {
    open({
      check: (url) =>
        url.endsWith("/check")
          ? json({ status: "valid" })
          : json(
              { error: "This reset link is invalid or has expired. Request a new one and try again." },
              400,
            ),
    });
    await screen.findByText("Save new password");
    const [pw, confirm] = document.querySelectorAll("input[type=password]");
    fireEvent.change(pw, { target: { value: "Wagmore2026!" } });
    fireEvent.change(confirm, { target: { value: "Wagmore2026!" } });
    fireEvent.click(screen.getByText("Save new password"));
    expect(await screen.findByText("This link no longer works")).toBeInTheDocument();
  });
});
