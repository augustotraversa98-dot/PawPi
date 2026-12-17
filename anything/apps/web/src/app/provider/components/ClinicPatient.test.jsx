import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    if (method === "POST" || method === "PATCH") posted.push([`${method} ${url}`, JSON.parse(body)]);
    const [status, data] = method === "POST" ? [201, {}] : method === "PATCH" ? [200, {}] : answer;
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
  expect(posted[0]).toEqual([`POST ${PATH}/history`, expect.objectContaining({ entry: "visit", reason: "Otitis", internal_notes: "debe" })]);
  expect(screen.queryByRole("form")).toBeNull();
});

it("corrects a row that came from a file, keeping what the row already said", async () => {
  open();
  const entries = within((await screen.findByRole("heading", { name: "Historia" })).closest("section")).getAllByRole("listitem");
  fireEvent.click(within(entries[1]).getByRole("button", { name: "Corregir" }));
  const form = screen.getByRole("form", { name: "Corregir esta entrada" });
  // The form opens on what the record says now, not empty.
  expect(within(form).getByLabelText("Motivo")).toHaveValue("Control");
  expect(within(form).getByLabelText("Fecha")).toHaveValue("2024-03-20");
  expect(within(form).getByLabelText("Diagnóstico")).toHaveValue("Sano");
  fireEvent.change(within(form).getByLabelText("Diagnóstico"), { target: { value: "Otitis externa" } });
  fireEvent.submit(form);
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Corregido"));
  expect(posted[0]).toEqual([
    `PATCH ${PATH}/history`,
    expect.objectContaining({ entry: "visit", id: 1, reason: "Control", diagnosis: "Otitis externa" }),
  ]);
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
