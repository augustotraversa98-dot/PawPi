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
    calls.push([path, typeof body === "string" ? JSON.parse(body) : body, url]);
    const [status, data] = (await routes[path]?.(new URLSearchParams(url.split("?")[1]))) ?? [404, {}];
    return { ok: status < 300, status, json: async () => data };
  });
});
afterEach(() => vi.unstubAllGlobals());

const open = () =>
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <ProviderClients providerId={7} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
const made = (path) => calls.filter(([p]) => p === path);

describe("the clinic's clients", () => {
  it("opens the record from the row: each pet by name, and the client when there is more than one", async () => {
    open();
    expect(await screen.findByRole("link", { name: "Mango" })).toHaveAttribute("href", "/provider/patients/1");
    expect(screen.getByRole("link", { name: "Viejo" })).toHaveAttribute("href", "/provider/patients/2");
    // Two pets: the client's name opens her pets in Historias clínicas.
    expect(screen.getByRole("link", { name: "Ana Gómez" })).toHaveAttribute(
      "href",
      "/provider/clinical?q=Ana+G%C3%B3mez",
    );
  });

  it("takes the one pet's record straight from the client's name", async () => {
    routes["GET /api/providers/7/clinic/invites"] = () => [
      200,
      { clients: [{ ...ana, pets: [{ id: 1, name: "Canela", linked: false, deceased: false }] }], more: false },
    ];
    open();
    expect(await screen.findByRole("link", { name: "Ana Gómez" })).toHaveAttribute("href", "/provider/patients/1");
  });

  it("leaves a client with no pets as plain text", async () => {
    routes["GET /api/providers/7/clinic/invites"] = () => [200, { clients: [{ ...ana, pets: [] }], more: false }];
    open();
    expect(await screen.findByText("Sin mascotas")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Ana Gómez" })).toBeNull();
  });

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

  describe("writing by WhatsApp", () => {
    const withPhone = {
      ...ana,
      phone: "11 5555-0799",
      next_visit: { pet: "Mango", date: "2026-12-20", time: "10:30" },
      next_due: { pet: "Mango", name: "Antirrábica", date: "2027-03-10" },
    };
    const INVITE = "POST /api/providers/7/clinic/clients/100/invite";
    let tab;
    beforeEach(() => {
      tab = { location: { replace: vi.fn() }, close: vi.fn() };
      vi.stubGlobal("open", vi.fn(() => tab));
      routes["GET /api/providers/7/clinic/invites"] = () => [200, { clients: [withPhone], more: false, clinic_name: "Vet Patitas" }];
    });
    const openDialog = async () => {
      open();
      fireEvent.click(await screen.findByRole("button", { name: "WhatsApp Ana Gómez" }));
      return within(screen.getByRole("dialog", { name: "Escribirle a Ana Gómez" }));
    };

    it("invites: the server writes the message, and the chat opens in the tab of the press", async () => {
      routes[INVITE] = () => [201, { whatsapp: "https://wa.me/549?text=x" }];
      const dialog = await openDialog();
      expect(dialog.getByRole("button", { name: /Invitar a PawPi/ })).toHaveTextContent("Mango");
      fireEvent.click(dialog.getByRole("button", { name: /Invitar a PawPi/ }));
      expect(window.open).toHaveBeenCalledTimes(1);
      await waitFor(() => expect(tab.location.replace).toHaveBeenCalledWith("https://wa.me/549?text=x"));
      expect(made(INVITE)[0][1]).toEqual({ petsChecked: true, channel: "whatsapp" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("reminds them of the appointment or the next dose, and writes freely, without an invitation", async () => {
      for (const [name, words] of [
        [/Recordarle el turno/, "el turno de Mango: 20/12/2026 a las 10:30"],
        [/Recordarle la próxima dosis/, "Antirrábica el 10/03/2027"],
        [/Escribir un mensaje/, "Hola Ana, te escribimos de Vet Patitas."],
      ]) {
        if (!screen.queryByRole("dialog")) {
          if (!screen.queryByText("Ana Gómez")) open();
          fireEvent.click(await screen.findByRole("button", { name: "WhatsApp Ana Gómez" }));
        }
        fireEvent.click(screen.getByRole("button", { name }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        const link = tab.location.replace.mock.lastCall[0];
        expect(link.startsWith("https://wa.me/5491155550799?text=")).toBe(true);
        expect(decodeURIComponent(link)).toContain(words);
      }
      expect(made(INVITE)).toHaveLength(0);
    });

    it("asks for the area code instead of guessing it, and keeps the corrected phone", async () => {
      routes["GET /api/providers/7/clinic/invites"] = () => [200, { clients: [{ ...withPhone, phone: "5555-0799" }], more: false, clinic_name: "Vet" }];
      routes["PATCH /api/providers/7/clinic/clients/100"] = () => [200, {}];
      const dialog = await openDialog();
      expect(dialog.getByText(/código de área/)).toBeInTheDocument();
      expect(dialog.getByRole("button", { name: /Escribir un mensaje/ })).toBeDisabled();
      fireEvent.change(dialog.getByLabelText("Teléfono"), { target: { value: "11 5555-0799" } });
      fireEvent.click(dialog.getByRole("button", { name: /Escribir un mensaje/ }));
      await waitFor(() => expect(tab.location.replace).toHaveBeenCalled());
      expect(made("PATCH /api/providers/7/clinic/clients/100")[0][1]).toEqual({ phone: "11 5555-0799" });
    });

    it("says why it could not invite, closes the empty tab, and offers the link when the browser blocks it", async () => {
      routes[INVITE] = () => [429, { error: "This client already got three invitations this week." }];
      const dialog = await openDialog();
      fireEvent.click(dialog.getByRole("button", { name: /Invitar a PawPi/ }));
      expect(await dialog.findByRole("alert")).toHaveTextContent("ya recibió tres invitaciones");
      expect(tab.close).toHaveBeenCalled();
      window.open.mockReturnValue(null);
      fireEvent.click(dialog.getByRole("button", { name: /Escribir un mensaje/ }));
      expect(await dialog.findByRole("link", { name: "Abrir WhatsApp" })).toHaveAttribute("href", expect.stringContaining("wa.me"));
    });

    it("is not offered without a phone", async () => {
      routes["GET /api/providers/7/clinic/invites"] = () => [200, { clients: [ana], more: false }];
      open();
      await screen.findByText("Ana Gómez");
      expect(screen.queryByRole("button", { name: /WhatsApp/ })).toBeNull();
    });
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

  it("marks who has something missing, shows only them, and corrects one", async () => {
    const luis = { ...ana, id: 101, name: "Luis Paz", email: null, phone: null, doc_number: "30111333" };
    routes["GET /api/providers/7/clinic/invites"] = (query) => [200, {
      clients: query.get("missing") ? [luis] : [{ ...ana, phone: "11 4444 4444", doc_number: "1" }, luis], more: false, incomplete: 1,
    }];
    routes["PATCH /api/providers/7/clinic/clients/101"] = () => [200, {}];
    open();
    expect(await screen.findByText("Falta: email, teléfono")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Faltan datos (1)" }));
    await waitFor(() => expect(screen.queryByText("Ana Gómez")).toBeNull());
    fireEvent.click(await screen.findByRole("button", { name: "Editar Luis Paz" }));
    const dialog = screen.getByRole("dialog");
    // What is missing comes first.
    expect(within(dialog).getAllByRole("textbox").map((box) => box.name)).toEqual(["email", "phone", "name", "doc_number"]);
    fireEvent.change(within(dialog).getByLabelText("Email"), { target: { value: "luis@example.com" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Cambios guardados"));
    expect(made("PATCH /api/providers/7/clinic/clients/101")[0][1]).toEqual({ email: "luis@example.com" });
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

  it("shows where a file is, what happened with one that repeats, and asks about the rows left out", async () => {
    const saved = { ...review, status: "committed", counts: { written: { clients: 1, visits: 3 } }, left_out: 1 };
    routes[`GET ${base}`] = () => [200, { imports: [
      { ...review, id: 9, filename: "c.csv", status: "committing", row_count: 1500, counts: { remaining: 500 } },
      { ...review, id: 8, filename: "b.csv", status: "parsing", parsed_at: null, counts: {} },
      { ...review, id: 7, filename: "otro.csv", status: "failed", parsed_at: null, error: "repeated_continues", counts: { same_as: "c.csv", saved: 1000, rows: 1500 } },
      { ...review, id: 6, filename: "d.csv", status: "failed", error: "save_stopped", counts: { remaining: 40 } },
      saved,
    ] }];
    const which = {
      id: 90, row: 12, sheet: "Turnos", reason: "two_patients_match", client: "Hugo Medina", patient: "Coco", date: "2024-03-20", what: "Control", likely: null,
      patients: [
        { id: 7, name: "Coco", species_key: "dog", birth_date: "2009-03-20", deceased: true },
        { id: 8, name: "Coco", species_key: "dog", birth_date: "2023-06-20", deceased: false },
      ],
      clients: [],
    };
    routes[`GET ${base}/4/rows`] = () => [200, { total: 2, rows: [which, { ...which, id: 91, row: 13, date: "2015-03-20", likely: 7 }] }];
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
    routes[`POST ${base}/4/rows`] = () => [200, { saved: 2, failed: [] }];
    // The second one is marked by its dates; the first waits for an answer. Both go at once.
    expect(screen.getByRole("button", { name: "Guardar 1 respuesta" })).toBeEnabled();
    fireEvent.click(screen.getAllByRole("radio", { name: "Es una mascota nueva" })[0]);
    fireEvent.click(screen.getAllByRole("radio", { name: "Coco, Perro, nació el 20/06/2023" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Guardar 2 respuestas" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("2 filas guardadas"));
    expect(made(`POST ${base}/4/rows`)[0][1]).toEqual({ answers: [{ row_id: 90, patient_id: 8 }, { row_id: 91, patient_id: 7 }] });
    // Neither of them: any other pet of the clinic.
    routes["GET /api/providers/7/clinic/patients"] = () => [200, { total: 1, patients: [{ id: 30, name: "Coquito", species_key: "dog", client_name: "Hugo Medina" }] }];
    fireEvent.click(screen.getAllByRole("button", { name: "Elegir otra mascota" })[0]);
    expect(screen.getByLabelText("¿Qué mascota es?")).toHaveValue("Hugo Medina");
    fireEvent.click(await screen.findByRole("button", { name: "Coquito · Perro · Hugo Medina" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar 2 respuestas" }));
    await waitFor(() => expect(made(`POST ${base}/4/rows`)[1]?.[1].answers[0]).toEqual({ row_id: 90, patient_id: 30 }));
    routes[`POST ${base}/4/undo`] = () => [200, {}];
    fireEvent.click(screen.getAllByRole("button", { name: "Deshacer esta importación" })[1]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Importación deshecha"));
  });

  it("opens a doubt to see its rows, takes our words or the vet's, and saves them together", async () => {
    routes[`GET ${base}`] = () => [200, { imports: [{ ...review, counts: { ...review.counts, issues: { text_damaged: 3, row_empty: 1 } } }] }];
    routes[`GET ${base}/4/rows`] = (query) => query.get("doubt") === "text_damaged" && [200, { total: 2, suggested: 1, groups: [
      { ids: [1, 2], row: 2, sheet: null, client: "Ana", patient: "Mango", written: "Extracci\uFFFDn", suggestion: "Extracción", cells: [{ header: "Motivo", written: "Extracci\uFFFDn" }] },
      { ids: [3], row: 9, sheet: null, client: "Luis", patient: null, written: "Zubi\uFFFDa", suggestion: null, cells: [{ header: "Apellido", written: "Zubi\uFFFDa" }] },
    ] }];
    routes[`PATCH ${base}/4/rows`] = () => [200, {}];
    open();
    const doubt = (await screen.findByText(/Texto con caracteres.*\(3\)/)).closest("details");
    expect(calls.some(([path]) => path === `GET ${base}/4/rows`)).toBe(false);
    doubt.open = true;
    fireEvent(doubt, new Event("toggle"));
    expect(await screen.findByText("Fila 2 · Ana · Mango y 1 fila más con lo mismo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Usar 1 sugerencia" }));
    await waitFor(() => expect(made(`PATCH ${base}/4/rows`)[0]?.[1]).toEqual({ accept: "text_damaged" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Correcciones guardadas"));
    fireEvent.click(screen.getByRole("button", { name: "Usar “Extracción”" }));
    expect(screen.getByLabelText("Motivo")).toHaveValue("Extracción");
    fireEvent.change(screen.getByLabelText("Apellido"), { target: { value: "Zubiña" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar 2 correcciones" }));
    await waitFor(() => expect(made(`PATCH ${base}/4/rows`)[1]?.[1]).toEqual({
      fixes: [{ ids: [1, 2], cells: { Motivo: "Extracción" } }, { ids: [3], cells: { Apellido: "Zubiña" } }],
    }));
  });

  it("says which pets an undone file left, why, and how to finish", async () => {
    const claimed = { why: "claimed", count: 1, files: [], pets: [{ id: 5, name: "Mango", client: "Ana Gómez" }] };
    const files = { why: "files", count: 60, files: ["02.xlsx", "04.csv"], pets: [{ id: 6, name: "Luna", client: "Luis Paz" }] };
    const kept = { total: 61, groups: [claimed, files] };
    const undone = { ...review, status: "undone", counts: { kept, written: { clients: 9 } } };
    routes[`GET ${base}`] = () => [200, { imports: [undone, { ...undone, id: 3, counts: { kept: { total: 1, groups: [claimed] } }, filename: "viejo.csv" }, { ...undone, id: 9, status: "committed", filename: "b.csv" }, { ...undone, id: 2, filename: "b.csv" }] }];
    routes[`POST ${base}/4/undo`] = () => [200, { kept: { total: 1, groups: [claimed] } }];
    open();
    expect(await screen.findAllByText("14/12/2026 · Deshecho")).toHaveLength(2); // b.csv is here again
    expect(screen.getByText("60: también tienen historia de 02.xlsx, 04.csv. Para sacarlas, deshacé eso también y volvé acá.")).toBeInTheDocument();
    expect(screen.getByText("Y 59 más.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Luna · Luis Paz" })).toHaveAttribute("href", "/provider/patients/6");
    // Nothing to finish when all that stays is its owner's.
    fireEvent.click(screen.getByRole("button", { name: "Terminar de deshacer" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Importación deshecha. Quedó 1 mascota: mirá por qué."));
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
