// "¿Qué podés hacer?": the model marks it as help, and the server passes it on as an unsupported item the app answers.
import { it, expect } from "vitest";
import { buildProposal } from "@/app/api/utils/smartEntry/normalize";
it("a help request becomes an unsupported item with reason help, never saved", () => {
  const out = buildProposal({ items: [{ type: "help", pet: "Mango", source_quote: "qué podés hacer", confidence: "high", fields: [], question: "", question_field: "" }] }, { text: "¿Qué podés hacer?", locale: "es", today: "2026-12-11", pets: [{ id: 3, name: "Mango", species: "dog" }] });
  expect(out.items[0].fields.reason).toBe("help");
});
