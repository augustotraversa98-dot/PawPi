// Android QA 2026-12-04: a post older than a week showed "9/15/2026" (the phone's English
// locale) in a Spanish app. Older dates follow the app's language, day first.
jest.mock("react-i18next", () => ({ getI18n: () => ({ language: mockLang }) }));
let mockLang = "es";
import { formatRelativeTime } from "./relativeTime";

const now = Date.parse("2026-12-04T12:00:00Z");
const old = "2026-09-15T12:00:00Z";

test("Spanish: day-first (es-AR)", () => {
  mockLang = "es";
  expect(formatRelativeTime(old, now)).toBe("15/9/2026");
});

test("English: still day-first (en-GB), never US month-first", () => {
  mockLang = "en";
  expect(formatRelativeTime(old, now)).toBe("15/09/2026");
});
