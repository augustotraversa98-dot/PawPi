import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "sonner";
import siteCopy from "../i18n/site";
import ProviderSiteAssistant from "./ProviderSiteAssistant";

const PROPOSAL = {
  reply: "Te propongo un estilo más serio y subir el baño.",
  changes: [
    { kind: "set_theme", field: "theme", before: "calido", after: "clinico" },
    { kind: "update_service", service_id: "11", service_name: "Baño", before: { price_cents: 1500000 }, after: { price_cents: 1650000 } },
  ],
  notes: ["Las fotos se cambian desde Servicios."],
};

let calls;
function serve(proposal = PROPOSAL) {
  calls = [];
  global.fetch = vi.fn((url, init) => {
    calls.push({ url: String(url), method: init?.method, body: init?.body ? JSON.parse(init.body) : null });
    const data = String(url).endsWith("/site/assistant") ? proposal : {};
    return Promise.resolve({ ok: true, status: 200, json: async () => data });
  });
}

const renderCard = (lang = "es", onApplied = vi.fn()) => {
  render(
    <ProviderSiteAssistant t={siteCopy[lang]} lang={lang} providerId={5} errorText={(e, f) => f} onApplied={onApplied} />,
  );
  return onApplied;
};

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

describe("ProviderSiteAssistant", () => {
  it("asks, shows each change before → after, and saves nothing until Apply", async () => {
    serve();
    renderCard("es");
    fireEvent.change(screen.getByLabelText("¿Qué querés cambiar?"), { target: { value: "más serio y subí el baño 10%" } });
    fireEvent.click(screen.getByText("Proponer cambios"));
    expect(await screen.findByText(PROPOSAL.reply)).toBeInTheDocument();
    expect(screen.getByText("Las fotos se cambian desde Servicios.")).toBeInTheDocument();
    expect(screen.getByText("Moderno")).toBeInTheDocument();
    expect(screen.getByText("Editorial")).toBeInTheDocument();
    expect(screen.getByText("Servicio: Baño")).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", body: { message: "más serio y subí el baño 10%", lang: "es" } });
  });

  it("applies the site fields in one PATCH and each service in its own PATCH", async () => {
    serve();
    const onApplied = renderCard("en");
    fireEvent.change(screen.getByLabelText("What do you want to change?"), { target: { value: "more serious" } });
    fireEvent.click(screen.getByText("Suggest changes"));
    fireEvent.click(await screen.findByText("Apply changes"));
    await waitFor(() => expect(onApplied).toHaveBeenCalled());
    expect(calls.slice(1)).toEqual([
      { url: "/api/providers/5/site", method: "PATCH", body: { theme: "clinico" } },
      { url: "/api/providers/5/services/11", method: "PATCH", body: { price_cents: 1650000 } },
    ]);
    expect(toast.success).toHaveBeenCalledWith("Changes saved. Check the preview.");
  });

  it("discard drops the proposal without saving", async () => {
    serve();
    renderCard("en");
    fireEvent.change(screen.getByLabelText("What do you want to change?"), { target: { value: "x" } });
    fireEvent.click(screen.getByText("Suggest changes"));
    fireEvent.click(await screen.findByText("Discard"));
    expect(screen.queryByText("Apply changes")).not.toBeInTheDocument();
    expect(calls).toHaveLength(1);
  });

  it("tells the owner when the assistant could not answer", async () => {
    serve({ reply: "", changes: [], notes: [], degraded: true });
    renderCard("en");
    fireEvent.change(screen.getByLabelText("What do you want to change?"), { target: { value: "x" } });
    fireEvent.click(screen.getByText("Suggest changes"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("The assistant couldn't answer right now. Try again in a moment."));
  });
});
