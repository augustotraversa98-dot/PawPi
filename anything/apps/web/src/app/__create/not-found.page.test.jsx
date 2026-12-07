import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import NotFoundPage from "./not-found.tsx";

// A mistyped link must land on a PawPi page with a way home, never on the builder's list of internal routes.
describe("not-found page", () => {
  it("shows a branded Spanish 404 with links home and to business, and lists no internal routes", () => {
    render(
      <MemoryRouter initialEntries={["/no-such-page"]}>
        <NotFoundPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 1, name: "No encontramos esta página" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Ir al inicio" })).toHaveAttribute("href", "/");
    expect(screen.getAllByRole("link", { name: "PawPi para negocios" })[0]).toHaveAttribute("href", "/negocios");
    expect(document.body.textContent).not.toMatch(/\/errors\/|\/admin|doesn't exist \(yet\)/);
  });
});
