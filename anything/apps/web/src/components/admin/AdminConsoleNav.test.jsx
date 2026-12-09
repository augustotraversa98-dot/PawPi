import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import AdminConsoleNav from "./AdminConsoleNav";

afterEach(() => vi.restoreAllMocks());
const jsonRes = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

describe("AdminConsoleNav", () => {
  it("shows only the sections the role can open (plus the one being viewed)", async () => {
    global.fetch = vi.fn(async () => jsonRes(200, { role: "support", permissions: ["overview.read", "users.read", "claims.read", "claims.decide"] }));
    render(<AdminConsoleNav active="overview" lang="en" />);
    await waitFor(() => expect(screen.queryByRole("link", { name: "Moderation" })).not.toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Audit log" })).not.toBeInTheDocument();
    for (const name of ["Business requests", "Businesses", "Overview", "Users"]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
  });

  it("shows every section while unknown or when the lookup fails, and always offers sign-out", async () => {
    global.fetch = vi.fn(async () => jsonRes(500, {}));
    render(<AdminConsoleNav active="moderation" lang="es" />);
    await waitFor(() => expect(global.fetch).toHaveBeenCalledWith("/api/admin/me"));
    for (const name of ["Moderación", "Solicitudes de negocios", "Negocios", "Resumen", "Usuarios", "Registro de auditoría"]) {
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeInTheDocument();
  });
});
