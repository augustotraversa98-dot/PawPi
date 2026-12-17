import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";
import ProviderClients from "./ProviderClients";
import ImportProgress from "./ImportProgress";
import { useImportUploads } from "../store/importUploads";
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
  useImportUploads.setState({ uploads: [], left: null, busy: {} });
  window.history.replaceState(null, "", "/provider/clients?lang=es");
  calls = [];
  routes = { "GET /api/providers/7/clinic/invites": () => [200, { clients: [ana], more: false }] };
  vi.stubGlobal("confirm", () => true);
  vi.stubGlobal("fetch", async (url, { method = "GET", body } = {}) => {
    const path = `${method} ${url.split("?")[0]}`;
    calls.push([path, typeof body === "string" ? JSON.parse(body) : body]);
    const [status, data] = (await routes[path]?.()) ?? [404, {}];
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

  const base = "/api/providers/7/clinic/imports";
  const review = {
    id: 4, filename: "a.csv", status: "review", rank: 1, row_count: 900, parsed_at: "2026-12-14T15:00:00Z", created_at: "2026-12-14T15:00:00Z", left_out: 0, error: null,
    counts: { rows: 900, clients: 1, patients: 2, visits: 3, treatments: 4, upcoming: 2, past: 0, alerts: 0, flagged: 4, issues: { email_invalid: 2, time_unreadable: 4 }, skipped_sheets: ["Gráfico"] },
    mapping: { Dueño: "client.name", Vacuna: "treatment.name", Observaciones: null },
    unmapped: ["Detalle"],
  };
  const csv = (name) => new File(["x"], name, { type: "text/csv" });

  it("brings several files: up one by one, shown before anything is saved, and saved in their order with one yes", async () => {
    let imports = [];
    routes[`GET ${base}`] = () => [200, { imports }];
    routes["POST /api/upload"] = () => [200, { key: "providers/7/imports/a.csv", mimeType: "text/csv" }];
    const visits = { ...review, id: 5, filename: "visitas.csv", rank: 2, unmapped: [] };
    routes[`POST ${base}`] = () => {
      imports = imports.length === 0 ? [visits] : [visits, review];
      return [202, { import: {} }];
    };
    open();
    await screen.findByText("Ana Gómez");
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [csv("visitas.csv"), csv("a.csv"), new File(["x"], "rx.jpg")] } });
    expect(await screen.findByText("Esto es lo que encontramos en tus 2 archivos")).toBeInTheDocument();
    expect(made(`POST ${base}`).map(([, body]) => body.filename)).toEqual(["visitas.csv", "a.csv"]);
    const form = made("POST /api/upload")[0][1];
    expect([form.get("visibility"), form.get("providerId")]).toEqual(["private", "7"]);
    expect(screen.getByText("rx.jpg: no es Excel ni CSV")).toBeInTheDocument();
    expect(screen.queryByText(/No cierres esta pestaña/)).toBeNull();

    expect(calls.some(([path]) => path.endsWith("/commit"))).toBe(false);
    routes[`POST ${base}/4/commit`] = routes[`POST ${base}/5/commit`] = () => [202, {}];
    fireEvent.click(screen.getByRole("button", { name: "Guardar los 2 archivos en mis clientes" }));
    // The people first, then the visits that name them.
    await waitFor(() => expect(calls.filter(([path]) => path.endsWith("/commit")).map(([path]) => path)).toEqual([
      `POST ${base}/4/commit`, `POST ${base}/5/commit`,
    ]));
  });

  it("says what it found, how many doubts in how many rows, and lets the vet place a column or throw the file away", async () => {
    let one = review;
    routes[`GET ${base}`] = () => [200, { imports: one ? [one] : [] }];
    open();
    expect(await screen.findByText("1 cliente")).toBeInTheDocument();
    expect(screen.getByText("2 turnos por venir")).toBeInTheDocument();
    expect(screen.queryByText(/pasados o cancelados/)).toBeNull();
    expect(screen.getByText("6 cosas para revisar en 4 filas")).toBeInTheDocument();
    expect(screen.getByText("No pudimos leer estas hojas: Gráfico")).toBeInTheDocument();
    // The column we did not know gets a field; the one that had that field is freed.
    routes[`PATCH ${base}/4`] = () => {
      one = { ...review, counts: { ...review.counts, treatments: 9 } };
      return [200, {}];
    };
    expect(screen.getByLabelText("Observaciones")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Detalle"), { target: { value: "treatment.name" } });
    expect(await screen.findByText("9 vacunas o tratamientos")).toBeInTheDocument();
    expect(made(`PATCH ${base}/4`)[0][1]).toEqual({
      mapping: { Detalle: "treatment.name", Dueño: "client.name", Vacuna: null, Observaciones: null },
    });
    routes[`DELETE ${base}/4`] = () => {
      one = null;
      return [200, {}];
    };
    fireEvent.click(screen.getByRole("button", { name: "No importarlo" }));
    await waitFor(() => expect(screen.queryByText("9 vacunas o tratamientos")).toBeNull());
  });

  it("shows the rows behind the doubts and corrects a cell where the vet is reading it", async () => {
    let one = review;
    routes[`GET ${base}`] = () => [200, { imports: [one] }];
    routes[`GET ${base}/4/rows`] = () => [
      200,
      {
        total: 1,
        rows: [
          {
            id: 31,
            row: 7,
            sheet: null,
            empty: false,
            issues: [{ code: "time_unreadable", field: "appointment.time" }],
            cells: { Mascota: "Mango", Hora: "25:90" },
          },
        ],
      },
    ];
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Ver esas filas" }));
    expect(await screen.findByText("Fila 7")).toBeInTheDocument();
    expect(screen.getByText("Hora que no pudimos leer")).toBeInTheDocument();

    // The cell is corrected here, and the file is read again, so the numbers the vet approves are the new ones.
    routes[`PATCH ${base}/4/rows`] = () => {
      one = { ...review, counts: { ...review.counts, upcoming: 3, flagged: 3, issues: { email_invalid: 2, time_unreadable: 3 } } };
      return [200, { summary: one.counts }];
    };
    fireEvent.click(screen.getByRole("button", { name: "Corregir Hora" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "15:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(made(`PATCH ${base}/4/rows`)[0][1]).toEqual({ row_id: 31, raw: { Hora: "15:30" } }));
    expect(await screen.findByText("3 turnos por venir")).toBeInTheDocument();
  });

  it("shows where a file is, what happened with one that repeats, and asks about the rows left out", async () => {
    const saved = { ...review, status: "committed", counts: { written: { clients: 1, visits: 3 } }, left_out: 1 };
    routes[`GET ${base}`] = () => [200, { imports: [
      { ...review, id: 9, filename: "c.csv", status: "committing", row_count: 1500, counts: { remaining: 500 } },
      { ...review, id: 8, filename: "b.csv", status: "parsing", parsed_at: null, counts: {} },
      { ...review, id: 7, filename: "otro.csv", status: "failed", parsed_at: null, error: "repeated_continues", counts: { same_as: "c.csv", saved: 1000, rows: 1500 } },
      { ...review, id: 6, filename: "d.csv", status: "failed", error: "save_stopped", counts: { remaining: 40 } },
      saved,
    ] }];
    routes[`GET ${base}/4/rows`] = () => [200, { total: 1, rows: [{
      id: 90, row: 12, sheet: "Turnos", reason: "two_patients_match", client: "Hugo Medina", patient: "Coco", date: "2024-03-20", what: "Control",
      patients: [
        { id: 7, name: "Coco", species_key: "dog", birth_date: "2009-03-20", deceased: true },
        { id: 8, name: "Coco", species_key: "dog", birth_date: "2023-06-20", deceased: false },
      ],
      clients: [],
    }] }];
    open();
    expect(await screen.findByText("Guardando c.csv: 1.000 de 1.500 filas")).toBeInTheDocument();
    expect(screen.getByText("Leyendo b.csv…")).toBeInTheDocument();
    expect(screen.getByText(/Podés seguir usando PawPi/)).toBeInTheDocument();
    expect(screen.getByText(/Seguimos desde donde quedó: 1.000 de 1.500 filas/)).toBeInTheDocument();
    routes[`POST ${base}/6/commit`] = () => [202, {}];
    fireEvent.click(screen.getByRole("button", { name: "Seguir importando" }));
    await waitFor(() => expect(made(`POST ${base}/6/commit`)).toHaveLength(1));

    expect(screen.getByText("14/12/2026 · 1 cliente · 3 visitas")).toBeInTheDocument();
    expect(await screen.findByText("Turnos, fila 12 · Hugo Medina · Coco · 20/03/2024 · Control")).toBeInTheDocument();
    routes[`POST ${base}/4/rows`] = () => [200, { ok: true, saved: 1, left: 0 }];
    // The answer is marked, and nothing is written until the vet presses save: that is what lets them answer forty
    // doubts and save once.
    fireEvent.click(screen.getByRole("button", { name: "Coco, Perro, nació el 20/06/2023" }));
    expect(made(`POST ${base}/4/rows`)).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Guardar esta respuesta" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("1 fila guardada"));
    expect(made(`POST ${base}/4/rows`)[0][1]).toEqual({ answers: [{ row_id: 90, patient_id: 8 }] });
    routes[`POST ${base}/4/undo`] = () => [200, {}];
    fireEvent.click(screen.getAllByRole("button", { name: "Deshacer esta importación" })[1]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Importación deshecha"));
  });

  it("warns while a file is going up, keeps it when the connection fails, and tries it again", async () => {
    let answer;
    routes[`GET ${base}`] = () => [200, { imports: [] }];
    routes["POST /api/upload"] = () => new Promise((resolve) => (answer = resolve));
    const leaving = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    open();
    await screen.findByText("Ana Gómez");
    expect(leaving()).toBe(false);
    fireEvent.drop(window, { dataTransfer: { types: ["Files"], files: [csv("a.csv")] } });
    expect(await screen.findByText("Subiendo a.csv…")).toBeInTheDocument();
    await waitFor(() => expect(answer).toBeTypeOf("function"));
    expect(leaving()).toBe(true);
    answer([502, {}]);
    expect(await screen.findByText(/No pudimos subirlo/)).toBeInTheDocument();
    expect(leaving()).toBe(false);
    routes["POST /api/upload"] = () => [200, { key: "k" }];
    routes[`POST ${base}`] = () => [202, {}];
    fireEvent.click(screen.getByRole("button", { name: "Probar de nuevo" }));
    await waitFor(() => expect(made(`POST ${base}`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText("a.csv")).toBeNull());
  });

  it("on any other page: says it goes on, and tells the vet when a file is saved", async () => {
    let one = { ...review, status: "committing", counts: { remaining: 400 } };
    routes[`GET ${base}`] = () => [200, { imports: [one] }];
    const client = new QueryClient();
    render(
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <ImportProgress providerId={7} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Importando 1 archivo\. Podés seguir usando PawPi/)).toBeInTheDocument();
    one = { ...review, status: "committed", left_out: 4 };
    await client.invalidateQueries();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Se guardó a.csv. 4 filas necesitan tu respuesta en Clientes."));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says so plainly before the database is ready", async () => {
    routes["GET /api/providers/7/clinic/invites"] = () => [503, { error: "x" }];
    open();
    expect(await screen.findByText(/todavía no está disponible/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Elegir archivos" })).toBeNull();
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
