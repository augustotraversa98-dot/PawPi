import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";
import ClinicPatient from "./ClinicPatient";

const PATH = "/api/providers/7/clinic/patients/4";
const mango = {
  patient: {
    id: 4, name: "Mango", species_key: "dog", sex: "male", breed: "Caniche", birth_date: "2019-03-20", neutered: true, weight_kg: "8.20",
    client_name: "Ana Ruiz", client_phone: "11 4444 4444", client_email: null, pet_id: null, deceased_on: null, internal_notes: "[marzo 2019] Otitis",
  },
  visits: [{ id: 1, visit_date: "2024-03-20", reason: "Control", diagnosis: "Sano", internal_notes: "INTERNO: debe 2 consultas" }],
  treatments: [{ id: 1, kind: "vaccine", name: "Séxtuple", given_on: "2025-03-20", next_due_on: "2026-03-20" }],
  alerts: [{ id: 1, kind: "allergy", name: "Pollo" }, { id: 2, kind: "condition", name: "Diabetes" }],
  appointments: [{ id: 9, appointment_date: "2099-01-05", starts_at: "2099-01-05T12:30:00Z", service: "Control", in_calendar: true }],
};
let answer;
let posted;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/provider/patients/4?lang=es");
  answer = [200, mango];
  posted = [];
  vi.stubGlobal("fetch", async (url, { method = "GET", body } = {}) => {
    if (method !== "GET") posted.push([url, body && JSON.parse(body), method]);
    const [status, data] = method === "POST" ? [201, { patient_id: 31 }]
      : method !== "GET" ? [200, {}]
      : url.includes("/history?") ? [200, { original: { filename: "02.xlsx", row: 7, raw: { Motivo: "Contrl", Peso: "" } } }]
      : url.includes("/clients?") || url.includes("/patients?") ? [200, { total: 1, patients: [{ id: 30, name: "Mangui", client_name: "Ana Ruiz" }] }]
      : url.includes("/care-plans") ? [200, { available: true, canSend: false, plans: [] }] // no form: the other tests count forms
      : url.includes("/invites?") ? [200, { clients: [{ id: 60, name: "Luis Paz" }], more: false }]
      : answer;
    return { ok: status < 300, status, json: async () => data };
  });
});
afterEach(() => vi.unstubAllGlobals());

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ClinicPatient providerId={7} patientId="4" />
      </MemoryRouter>
    </QueryClientProvider>,
  );

it("shows what matters first, then one history, newest first", async () => {
  open();
  expect(await screen.findByRole("heading", { name: "Mango" })).toBeInTheDocument();
  expect(screen.getByText("Pollo")).toBeInTheDocument();
  expect(screen.getByText("Diabetes")).toBeInTheDocument();
  expect(screen.getByText("05/01/2099 · 09:30")).toBeInTheDocument();
  const entries = within(screen.getByRole("heading", { name: "Historia" }).closest("section")).getAllByRole("listitem");
  expect(entries.map((li) => li.textContent)).toEqual([
    expect.stringContaining("Séxtuple"),
    expect.stringContaining("Control"),
  ]);
  // The clinic's private words are marked as such.
  expect(entries[1]).toHaveTextContent("Solo lo ve tu veterinariaINTERNO: debe 2 consultas");
  fireEvent.click(screen.getByRole("button", { name: "Vacunas (1)" }));
  expect(screen.queryByText("Sano")).toBeNull();
  expect(screen.getByRole("link", { name: "Invitar al dueño a PawPi" })).toHaveAttribute("href", "/provider/clients?q=Ana+Ruiz");
});

it("adds a visit to the history", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Consulta" }));
  const form = screen.getByRole("form", { name: "Consulta" });
  fireEvent.change(within(form).getByLabelText("Motivo"), { target: { value: "Otitis" } });
  fireEvent.change(within(form).getByLabelText(/Notas internas/), { target: { value: "debe" } });
  fireEvent.submit(form);
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Se agregó a la historia"));
  expect(posted[0]).toEqual([`${PATH}/history`, expect.objectContaining({ entry: "visit", reason: "Otitis", internal_notes: "debe" }), "POST"]);
  expect(screen.queryByRole("form")).toBeNull();
});

it("never invites the owner of a pet that died", async () => {
  answer = [200, { ...mango, patient: { ...mango.patient, deceased_on: "2023-01-01", deceased_note: "fallecido 01/2023" } }];
  open();
  expect(await screen.findByText("Fallecido. Tu archivo dice: “fallecido 01/2023”")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: /Invitar/ })).toBeNull();
});

it("says when the patient is gone", async () => {
  answer = [404, { error: "patient_not_found" }];
  open();
  expect(await screen.findByText("Este paciente ya no está en tus datos.")).toBeInTheDocument();
});

it("corrects an entry with what the file said in view, and sends only what changed", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Editar Control" }));
  const form = screen.getByRole("form", { name: "Editar" });
  expect(await within(form).findByText("Lo que decía tu archivo (02.xlsx, fila 7)")).toBeInTheDocument();
  expect(within(form).getByText("Contrl")).toBeInTheDocument();
  expect(within(form).queryByText("Peso:")).toBeNull();
  fireEvent.change(within(form).getByLabelText("Motivo"), { target: { value: "Control anual" } });
  fireEvent.change(within(form).getByLabelText("Diagnóstico"), { target: { value: "" } });
  fireEvent.click(within(form).getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(posted[0]).toEqual([`${PATH}/history`, { entry: "visit", id: 1, reason: "Control anual", diagnosis: null }, "PATCH"]));
  await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
});

it("moves an entry to another pet, or removes it", async () => {
  vi.stubGlobal("confirm", () => true);
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Editar Control" }));
  fireEvent.click(screen.getByRole("button", { name: "Es de otra mascota" }));
  fireEvent.click(await screen.findByRole("button", { name: "Mangui · Ana Ruiz" }));
  await waitFor(() => expect(posted[0]).toEqual([`${PATH}/history`, { entry: "visit", id: 1, patient_id: 30 }, "PATCH"]));
  await waitFor(() => expect(screen.queryByRole("form")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Editar Séxtuple" }));
  fireEvent.click(screen.getByRole("button", { name: "Borrar" }));
  await waitFor(() => expect(posted[1]).toEqual([`${PATH}/history`, { entry: "treatment", id: 1 }, "DELETE"]));
});

it("says what the pet's record lacks, corrects it, and joins a pet entered twice", async () => {
  vi.stubGlobal("confirm", () => true);
  answer = [200, { ...mango, patient: { ...mango.patient, sex: "unknown", birth_date: null } }];
  open();
  expect(await screen.findByText("Falta: sexo, nacimiento")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Editar Mango" }));
  const form = screen.getByRole("form", { name: "Datos" });
  fireEvent.change(within(form).getByLabelText("Sexo"), { target: { value: "female" } });
  fireEvent.click(within(form).getByRole("button", { name: "Cambiar" }));
  fireEvent.click(await within(form).findByRole("button", { name: "Luis Paz" }));
  fireEvent.click(within(form).getByRole("button", { name: "Guardar" }));
  await waitFor(() => expect(posted[0]).toEqual([PATH, { sex: "female", client_id: 60 }, "PATCH"]));
  fireEvent.click(await screen.findByRole("button", { name: "Es la misma que otra mascota" }));
  fireEvent.click(await screen.findByRole("button", { name: "Mangui · Ana Ruiz" }));
  await waitFor(() => expect(posted[1]).toEqual([`${PATH}/merge`, { patient_id: 30 }, "POST"]));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Ahora es una sola mascota"));
});

it("asks the owner to link it, and then shows the question is open instead of inviting again", async () => {
  answer = [200, { ...mango, patient: { ...mango.patient, client_email: "ana@example.com" }, link: { pet: null, request: null } }];
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Pedir al dueño que la vincule" }));
  await waitFor(() => expect(posted[0]).toEqual([`${PATH}/link-request`, undefined, "POST"]));
  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith("Le pedimos al dueño. Esperando su respuesta."),
  );

  // Asked already: the panel says so, offers to take the question back, and stops offering an invitation.
  cleanup();
  answer = [200, {
    ...mango,
    patient: { ...mango.patient, client_email: "ana@example.com" },
    link: { pet: null, request: { id: 3, status: "pending" } },
  }];
  open();
  expect(await screen.findByText("Le pedimos al dueño. Esperando su respuesta.")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Invitar al dueño a PawPi" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Pedir al dueño que la vincule" })).toBeNull();
});

it("shows which PawPi pet and family a linked patient belongs to", async () => {
  answer = [200, {
    ...mango,
    patient: { ...mango.patient, pet_id: 55 },
    link: { pet: { pet_id: 55, name: "Mango", owner_name: "Ana Ruiz" }, request: null },
  }];
  open();
  expect(await screen.findByText("Vinculada a Mango")).toBeInTheDocument();
  expect(screen.getByText("de Ana Ruiz")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pedir al dueño que la vincule" })).toBeNull();
});

it("does not offer to ask when there is no email to find an account by", async () => {
  answer = [200, { ...mango, link: { pet: null, request: null } }];
  open();
  expect(await screen.findByRole("heading", { name: "Mango" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Pedir al dueño que la vincule" })).toBeNull();
  expect(screen.queryByText("Cuenta de PawPi")).toBeNull();
});

it("offers treatment reminders on a patient not in PawPi yet, saying they reach the owner with the app", async () => {
  open();
  const box = await screen.findByTestId("care-plans-not-in-app");
  expect(box).toHaveTextContent("solo los ve tu equipo");
});
