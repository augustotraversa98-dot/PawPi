import { describe, it, expect } from "vitest";
import { asksForSecrets, containsCardNumber } from "./paymentSafety.js";

describe("containsCardNumber", () => {
  it.each([
    "4111111111111111",
    "4111 1111 1111 1111",
    "my card is 4111-1111-1111-1111 exp 12/29",
    "5555555555554444",
    "378282246310005",
    "6011111111111117",
    "2223003122003222",
  ])("catches %s", (text) => expect(containsCardNumber(text)).toBe(true));

  it.each([
    "4111 1111 1111 1112", // bad check digit
    "+54 9 11 5555 1234", // phone
    "+54 9 11 4111 1111", // phone
    "0170099220000067797370", // CBU, 22 digits
    "0000003100010000000001", // CVU
    "1234567890123456", // no card prefix
    "turno el 12/12 a las 15:30, 2 perros",
    "",
    null,
  ])("ignores %s", (text) => expect(containsCardNumber(text)).toBe(false));
});

describe("asksForSecrets", () => {
  it.each([
    "Para confirmar el turno pasame el número de tu tarjeta",
    "Me mandás los datos de la tarjeta?",
    "Necesito el CVV",
    "Decime el código de verificación que te llegó",
    "Pasame el código que te llegó por SMS",
    "Please send me the verification code",
    "What's your password?",
    "Pasame tu clave del home banking",
  ])("flags %s", (text) => expect(asksForSecrets(text)).toBe(true));

  it.each([
    "Te mando el pin de la ubicación",
    "El turno es mañana a las 10",
    "Podés pagar desde la app",
    "La clave del wifi de la guardería es perro123", // not "tu clave"
    "",
    undefined,
  ])("leaves %s alone", (text) => expect(asksForSecrets(text)).toBe(false));
});
