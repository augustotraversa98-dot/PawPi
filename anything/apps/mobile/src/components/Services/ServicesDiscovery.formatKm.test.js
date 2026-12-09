// Night run 2 (R2-H): result-card distances use the APP language's decimal separator.
let mockLang = "es";
jest.mock("react-i18next", () => ({
  getI18n: () => ({ language: mockLang }),
  useTranslation: () => ({ t: (k) => k }),
}));

const { formatKm } = require("./ServicesDiscovery");

test("Spanish: decimal comma", () => {
  mockLang = "es";
  expect(formatKm(2.46)).toBe("2,5");
  expect(formatKm(0.8)).toBe("0,8");
});

test("English: decimal point", () => {
  mockLang = "en";
  expect(formatKm(2.46)).toBe("2.5");
});

test("10 km and more are whole numbers; missing/invalid gives null", () => {
  expect(formatKm(12.6)).toBe("13");
  expect(formatKm(null)).toBeNull();
  expect(formatKm("abc")).toBeNull();
});
