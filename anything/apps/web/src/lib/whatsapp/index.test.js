import { describe, expect, it } from "vitest";
import { whatsappLink, whatsappNumber, whatsappText } from "./index";

describe("a phone for WhatsApp", () => {
  it.each([
    ["11-5555-0799", "5491155550799"],
    ["(011) 5555-1806", "5491155551806"],
    ["011 15-5555-0799", "5491155550799"],
    ["+54 9 11 5555-0001", "5491155550001"],
    ["+54 11 5555 0001", "5491155550001"],
    ["0054 9 11 5555 0001", "5491155550001"],
    ["(0351) 15 555-0799", "5493515550799"],
    ["02954 15 45-0799", "5492954450799"],
    ["223 555 0799", "5492235550799"],
    ["11-5555-0799 / 4444-1111", "5491155550799"],
    ["11 5555 0799 o 11 4444 1111", "5491155550799"],
    ["+598 99 123 456", "59899123456"],
  ])("%s", (written, number) => expect(whatsappNumber(written)).toBe(number));

  it.each(["5555-0799", "15 5555 0799", "no tiene", "", null, "12345", "4444-1111 int. 23"])("never guesses: %s", (written) =>
    expect(whatsappNumber(written)).toBeNull(),
  );
});

it("writes the messages in Spanish, ready to send", () => {
  const who = { client: "Ana Gómez", clinic: "Vet Patitas" };
  const invite = whatsappText.invite({ ...who, pets: ["Mango", "Luna"], link: "https://x.test/i#t", code: "ABCD-EFGH-JKMN", expiresOn: "2027-01-16T10:00:00Z" });
  expect(invite).toContain("Hola Ana, te escribimos de Vet Patitas.");
  expect(invite).toContain("la historia de Mango y Luna");
  expect(invite).toContain("https://x.test/i#t");
  expect(invite).toContain("ABCD-EFGH-JKMN");
  expect(invite).toContain("hasta el 16/01/2027");
  expect(whatsappText.visit({ ...who, pet: "Mango", date: "2026-12-20", time: "10:30" })).toContain("el turno de Mango: 20/12/2026 a las 10:30.");
  expect(whatsappText.visit({ ...who, pet: null, date: "2026-12-20", time: null })).toContain("el turno: 20/12/2026. Si");
  const due = { ...who, pet: "Mango", name: "Antirrábica", date: "2026-12-10" };
  expect(whatsappText.due({ ...due, today: "2026-12-17" })).toContain("A Mango le tocaba Antirrábica el 10/12/2026");
  expect(whatsappText.due({ ...due, today: "2026-12-01" })).toContain("le toca Antirrábica");
  expect(whatsappLink("5491155550799", "Hola ¿qué tal? #1")).toBe("https://wa.me/5491155550799?text=Hola%20%C2%BFqu%C3%A9%20tal%3F%20%231");
});
