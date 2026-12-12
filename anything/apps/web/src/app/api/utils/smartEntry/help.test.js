// "¿Qué podés hacer?": the model marks it as help, and the server passes it on as an unsupported item the app answers.
import { it, expect } from "vitest";
import { buildProposal } from "@/app/api/utils/smartEntry/normalize";
it("a help request becomes an unsupported item with reason help, never saved", () => {
  const out = buildProposal({ items: [{ type: "help", pet: "Mango", source_quote: "qué podés hacer", confidence: "high", fields: [], question: "", question_field: "" }] }, { text: "¿Qué podés hacer?", locale: "es", today: "2026-12-11", pets: [{ id: 3, name: "Mango", species: "dog" }] });
  expect(out.items[0].fields.reason).toBe("help");
});

it("a question about which vaccines are needed becomes reason vaccines, never saved", () => {
  const out = buildProposal({ items: [{ type: "vaccine_question", pet: "Mango", source_quote: "qué vacunas necesita", confidence: "high", fields: [], question: "", question_field: "" }] }, { text: "¿Qué vacunas necesita Mango?", locale: "es", today: "2026-12-11", pets: [{ id: 3, name: "Mango", species: "dog" }] });
  expect(out.items[0]).toMatchObject({ type: "unsupported", fields: { reason: "vaccines" }, pet_id: 3 });
});

it("a search for something to buy is marked as a product search; a vet search is not", () => {
  const ctx = { text: "quiero comprar alimento para Mango y un veterinario cerca", locale: "es", today: "2026-12-11", pets: [{ id: 3, name: "Mango", species: "dog" }] };
  const out = buildProposal(
    {
      items: [
        { type: "search", pet: "Mango", source_quote: "quiero comprar alimento", confidence: "high", fields: [{ key: "query", value: "alimento" }, { key: "search_kind", value: "product" }], question: "", question_field: "" },
        { type: "search", pet: "Mango", source_quote: "un veterinario cerca", confidence: "high", fields: [{ key: "query", value: "veterinario cerca" }, { key: "search_kind", value: "service" }], question: "", question_field: "" },
      ],
    },
    ctx,
  );
  expect(out.items[0].fields).toMatchObject({ reason: "search", query: "alimento", search_kind: "product" });
  expect(out.items[1].fields.search_kind).toBeUndefined();
});
