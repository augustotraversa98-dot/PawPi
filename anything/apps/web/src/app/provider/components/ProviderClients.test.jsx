import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";
import ProviderClients from "./ProviderClients";
import copy from "../i18n/clients";
import { IMPORT_FIELDS } from "@/app/api/utils/clinicImportMapping";
import mappingSource from "@/app/api/utils/clinicImportMapping.js?raw";

const ana = {
  id: 100,
  name: "Ana Gómez",
  email: "ana@example.com",
  state: "none",
  check_pets: false,
  pets: [
    { id: 1, name: "Mango", linked: false, deceased: false },
    { id: 2, name: "Viejo", linked: false, deceased: true },
  ],
};
let routes;
let calls;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/provider/clients?lang=es");
  calls = [];
  routes = { "GET /api/providers/7/clinic/invites": () => [200, { clients: [ana], more: false }] };
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (url, { method = "GET", body } = {}) => {
    const path = `${method} ${url.split("?")[0]}`;
    calls.push([path, typeof body === "string" ? JSON.parse(body) : body]);
    const [status, data] = routes[path]?.() ?? [404, {}];
    return { ok: status < 300, status, json: async () => data };
  });
});
afterEach(() => vi.unstubAllGlobals());

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProviderClients providerId={7} />
    </QueryClientProvider>,
  );
const made = (path) => calls.filter(([p]) => p === path);

describe("the clinic's clients", () => {
  it("shows the pets an invitation covers before sending it", async () => {
    routes["POST /api/providers/7/clinic/clients/100/invite"] = () => [201, { invite: { email: "ana@example.com" } }];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Invitar" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Mango"]);
    expect(made("POST /api/providers/7/clinic/clients/100/invite")).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Mandar invitación" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Invitación enviada a ana@example.com"));
    expect(made("POST /api/providers/7/clinic/clients/100/invite")[0][1]).toEqual({ petsChecked: true });
    expect(calls.some(([p]) => p.startsWith("PATCH"))).toBe(false);
  });

  it("saves a missing email first, and warns when the file joined people by name only", async () => {
    routes["GET /api/providers/7/clinic/invites"] = () => [200, { clients: [{ ...ana, email: null, check_pets: true }], more: false }];
    routes["PATCH /api/providers/7/clinic/clients/100"] = () => [200, {}];
    routes["POST /api/providers/7/clinic/clients/100/invite"] = () => [409, { error: "This person asked not to receive invitations." }];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Invitar" }));
    expect(screen.getByText(/dos personas que se llaman igual/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Email del cliente"), { target: { value: "ana@nueva.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Mandar invitación" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Esta persona pidió no recibir invitaciones."));
    expect(made("PATCH /api/providers/7/clinic/clients/100")[0][1]).toEqual({ email: "ana@nueva.com" });
  });

  it("imports a file only after showing what it holds, and carries on until every row is saved", async () => {
    const imports = "POST /api/providers/7/clinic/imports";
    routes["POST /api/upload"] = () => [200, { key: "providers/7/imports/a.csv", mimeType: "text/csv" }];
    routes[imports] = () => [201, {
      import: { id: 4, filename: "a.csv" },
      summary: { rows: 900, clients: 1, patients: 2, visits: 3, treatments: 4, flagged: 1 },
      mapping: { Dueño: "client.name", Vacuna: "treatment.name", Observaciones: null },
      unmapped: ["Detalle"],
    }];
    const answers = [{ remaining: 400, done: false, failed: [] }, { remaining: 0, done: true, failed: [{}] }];
    routes[`${imports}/4/commit`] = () => [200, answers.shift()];
    open();
    await screen.findByText("Ana Gómez");
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [new File(["x"], "a.csv", { type: "text/csv" })] } });
    expect(await screen.findByText("1 cliente")).toBeInTheDocument();
    // The vet places a column we did not know; the one that had that field is freed.
    routes[`PATCH /api/providers/7/clinic/imports/4`] = () => [200, { summary: { rows: 900, clients: 1, patients: 2, visits: 3, treatments: 9, flagged: 1, issues: { email_invalid: 1 } } }];
    expect(screen.getByLabelText("Observaciones")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Detalle"), { target: { value: "treatment.name" } });
    expect(await screen.findByText("9 vacunas o tratamientos")).toBeInTheDocument();
    expect(screen.getByText("Email que no es válido (1)")).toBeInTheDocument();
    expect(made("PATCH /api/providers/7/clinic/imports/4")[0][1]).toEqual({
      mapping: { Detalle: "treatment.name", Dueño: "client.name", Vacuna: null, Observaciones: null },
    });
    expect(made(`${imports}/4/commit`)).toHaveLength(0);
    const form = made("POST /api/upload")[0][1];
    expect([form.get("visibility"), form.get("providerId")]).toEqual(["private", "7"]);

    fireEvent.click(screen.getByRole("button", { name: "Guardar en mis clientes" }));
    expect(await screen.findByText(/No pudimos guardar 1 fila/)).toBeInTheDocument();
    expect(made(`${imports}/4/commit`)).toHaveLength(2);

    routes[`${imports}/4/undo`] = () => [200, {}];
    fireEvent.click(screen.getByRole("button", { name: "Deshacer esta importación" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Importación deshecha"));
  });

  it("says so plainly before the database is ready", async () => {
    routes["GET /api/providers/7/clinic/invites"] = () => [503, { error: "x" }];
    open();
    expect(await screen.findByText(/todavía no está disponible/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Importar un archivo" })).toBeNull();
  });
});

it("every field and doubt of the importer has its words in both languages", () => {
  for (const lang of ["en", "es"]) {
    const { columns, issues } = copy[lang].importer;
    const named = Object.entries(columns.groups).flatMap(([group, { label, ...fields }]) =>
      Object.keys(fields).map((field) => `${group}.${field}`),
    );
    expect(named.sort()).toEqual([...IMPORT_FIELDS].sort());
    const codes = [...mappingSource.matchAll(/(?:note\("[^"]*", |issue: )"([a-z_]+)"/g)].map((m) => m[1]);
    expect(codes.length).toBeGreaterThan(5);
    expect(codes.filter((code) => !issues[code])).toEqual([]);
  }
});
