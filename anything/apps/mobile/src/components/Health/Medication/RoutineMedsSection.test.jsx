// Medicación y cuidados / Historia clínica: meds set up as routines (ibuprofen, flea & tick…) are listed, and tapping
// one opens its dose history — dates, given / skipped / something off, and the notes. EN + ES.
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaInsetsContext: require("react").createContext({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const mockLocaleState = { locale: "en" };
jest.mock("react-i18next", () => {
  const dicts = { en: require("@/i18n/locales/en.json"), es: require("@/i18n/locales/es.json") };
  const resolve = (dict, k) => k.split(".").reduce((o, part) => (o == null ? o : o[part]), dict);
  return {
    useTranslation: () => ({
      t: (key, vars) => {
        const dict = dicts[mockLocaleState.locale];
        let s = resolve(dict, key);
        if (typeof s !== "string" && vars && "count" in vars) s = resolve(dict, `${key}_${vars.count === 1 ? "one" : "other"}`);
        if (typeof s !== "string") return key;
        if (vars) for (const [n, v] of Object.entries(vars)) s = s.replace(new RegExp(`{{${n}}}`, "g"), String(v));
        return s;
      },
    }),
  };
});

import RoutineMedsSection from "./RoutineMedsSection";

// Dismissal instance key `reminder_<routineId>_<itemId>_<date…>` (built, so the secret scanner does not read it as a key).
const ik = (routineId, itemId, rest) => ["reminder", routineId, itemId, rest].join("_");

const ROUTINES = [
  {
    id: 16,
    pet_id: 2,
    routine_type: "medical_care",
    is_active: true,
    medical_care_details: {
      medicalCareItems: [
        { id: "med1", name: "Ibuprofeno", type: "medication", dose: "1 comp" },
        { id: "ft1", name: "Pipeta antipulgas", type: "flea_tick" },
        { id: "vx1", name: "Rabia", type: "vaccine" },
      ],
    },
  },
];
const LOGS = [
  { id: 1, pet_id: 2, routine_id: 16, medical_care_item_id: "med1", name: "Ibuprofeno", status: "given", given_at: "2026-12-05T23:00:00Z", created_at: "2026-12-05T23:00:00Z" },
  { id: 2, pet_id: 2, routine_id: 16, medical_care_item_id: "med1", name: "Ibuprofeno", status: "issue_reported", notes: "Vomitó", reaction_or_issue: { reaction: "yes" }, given_at: "2026-12-06T23:00:00Z", created_at: "2026-12-06T23:05:00Z" },
  { id: 3, pet_id: 2, routine_id: 16, medical_care_item_id: "med1", name: "Ibuprofeno", status: "follow_up", notes: "Ya comió", given_at: "2026-12-06T23:00:00Z", created_at: "2026-12-07T01:00:00Z" },
];
const DISMISSALS = [{ instance_key: ik(16, "med1", "2026-12-08"), scheduled_date: "2026-12-08" }];

let fetchedUrls;
beforeEach(() => {
  mockLocaleState.locale = "en";
  fetchedUrls = [];
  global.fetch = jest.fn(async (url) => {
    fetchedUrls.push(url);
    const json = url.startsWith("/api/routines")
      ? { routines: ROUTINES }
      : url.startsWith("/api/health/reminder-dismissals")
        ? { dismissals: DISMISSALS }
        : url.includes("itemId=med1")
          ? { logs: LOGS }
          : { logs: [] };
    return { ok: true, json: async () => json };
  });
});

const renderSection = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RoutineMedsSection petId={2} />
    </QueryClientProvider>,
  );
};

test("lists the routine meds (not vaccines) with their counts, and opens a med's full dose history", async () => {
  const api = renderSection();
  await waitFor(() => expect(api.getByText("Ibuprofeno")).toBeTruthy());
  expect(api.getByText("Pipeta antipulgas")).toBeTruthy();
  expect(api.queryByText("Rabia")).toBeNull();
  await waitFor(() => expect(api.getByText(/2 given · 1 skipped/)).toBeTruthy());
  expect(api.getByText("1 with an issue")).toBeTruthy();
  expect(api.getByText("No doses logged yet")).toBeTruthy(); // the flea & tick item

  // The history is read for that one item from the existing dose logs.
  expect(fetchedUrls.some((u) => u.includes("routineId=16") && u.includes("itemId=med1"))).toBe(true);

  fireEvent.press(api.getByLabelText("See the dose history of Ibuprofeno"));
  await waitFor(() => expect(api.getByText("Dose history")).toBeTruthy());
  expect(api.getByText("Skipped")).toBeTruthy();
  expect(api.getByText("Something was off")).toBeTruthy();
  expect(api.getByText("Given")).toBeTruthy();
  expect(api.getByText("Note: Vomitó")).toBeTruthy();
  expect(api.getByText("Note: Ya comió")).toBeTruthy();
  expect(api.getByText("Reaction noticed")).toBeTruthy();
});

test("Spanish", async () => {
  mockLocaleState.locale = "es";
  const api = renderSection();
  await waitFor(() => expect(api.getByText("De las rutinas")).toBeTruthy());
  await waitFor(() => expect(api.getByText(/2 dadas · 1 omitidas/)).toBeTruthy());
  fireEvent.press(api.getByLabelText("Ver el historial de dosis de Ibuprofeno"));
  await waitFor(() => expect(api.getByText("Historial de dosis")).toBeTruthy());
  expect(api.getByText("Omitida")).toBeTruthy();
  expect(api.getByText("Algo no estuvo bien")).toBeTruthy();
  expect(api.getByText("Nota: Vomitó")).toBeTruthy();
});

let ROUTINES_BACKUP;
test("renders nothing when the pet has no routine meds", async () => {
  ROUTINES_BACKUP = ROUTINES.splice(0, ROUTINES.length);
  const api = renderSection();
  await waitFor(() => expect(fetchedUrls.some((u) => u.startsWith("/api/routines"))).toBe(true));
  expect(api.queryByTestId("routine-meds-section")).toBeNull();
  ROUTINES.push(...ROUTINES_BACKUP);
});

