import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import ClientProfile from "./ClientProfile";

const PATH = "/api/providers/7/clinic/clients/100";
const ana = {
  client: { id: 100, name: "Ana Gómez", email: "ana@example.com", phone: "11 4444 4444", doc_number: "30.111.222" },
  patients: [{ id: 1, name: "Mango", species: "Perro", breed: "Caniche" }, { id: 2, name: "Viejo", species: "Gato", breed: null }],
};
let answer;
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", "/provider/clients/100?lang=es");
  answer = [200, ana];
  vi.stubGlobal("fetch", async (url, { method = "GET" } = {}) => {
    const [status, data] = method === "GET" && url.endsWith(PATH) ? answer : method !== "GET" ? [200, {}] : [404, {}];
    return { ok: status < 300, status, json: async () => data };
  });
});
afterEach(() => vi.unstubAllGlobals());

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <ClientProfile providerId={7} clientId="100" />
      </MemoryRouter>
    </QueryClientProvider>,
  );

it("shows the owner's details and each pet, opening its own record", async () => {
  open();
  expect(await screen.findByRole("heading", { name: "Ana Gómez" })).toBeInTheDocument();
  expect(screen.getByText("ana@example.com · 11 4444 4444 · 30.111.222")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /Mango/ })).toHaveAttribute("href", "/provider/patients/1");
  expect(screen.getByRole("link", { name: /Viejo/ })).toHaveAttribute("href", "/provider/patients/2");
});

it("edits the client from its own profile", async () => {
  open();
  await screen.findByRole("heading", { name: "Ana Gómez" });
  fireEvent.click(screen.getByRole("button", { name: "Editar" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("says when the client isn't found", async () => {
  answer = [404, { error: "client_not_found", code: "client_not_found" }];
  open();
  expect(await screen.findByText("No encontramos ese cliente")).toBeInTheDocument();
});
