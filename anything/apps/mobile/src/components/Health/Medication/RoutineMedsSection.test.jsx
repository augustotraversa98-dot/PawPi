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

const mockPerm = { can: true };
jest.mock("@/hooks/usePetPermissions", () => ({
  usePetPermissions: () => ({ can: () => mockPerm.can }),
}));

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

// The per-item summary of the dose logs (GET medical-care-logs?items=1): med1 is still in a routine; "amx" was in a
// routine that was deleted when the course ended, so it is a past treatment.
let PAST = [];

let fetchedUrls;
let calls;
beforeEach(() => {
  mockLocaleState.locale = "en";
  mockPerm.can = true;
  PAST = [];
  fetchedUrls = [];
  calls = [];
  global.fetch = jest.fn(async (url, init) => {
    fetchedUrls.push(url);
    calls.push({ url, method: init?.method || "GET", body: init?.body ? JSON.parse(init.body) : null });
    const json = url.startsWith("/api/routines")
      ? { routines: ROUTINES }
      : url.startsWith("/api/health/reminder-dismissals")
        ? { dismissals: DISMISSALS }
        : url.includes("items=1")
          ? { items: PAST }
          : url.includes("itemId=med1")
            ? { logs: LOGS }
            : { logs: [] };
    return { ok: true, status: 200, json: async () => json };
  });
});

const doseKey = (iso) => `t:${Date.parse(iso)}`;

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


test("a treatment whose routine was deleted stays under Past treatments, from its first to its last dose", async () => {
  PAST = [
    { routine_id: 16, medical_care_item_id: "med1", name: "Ibuprofeno", care_type: "medication", first_at: "2026-12-05T23:00:00Z", last_at: "2026-12-06T23:00:00Z", doses: 2 },
    { routine_id: 9, medical_care_item_id: "amx", name: "Amoxicilina", care_type: "medication", dose: "250 mg", first_at: "2026-11-01T12:00:00Z", last_at: "2026-11-10T12:00:00Z", doses: 20 },
  ];
  const api = renderSection();
  await waitFor(() => expect(api.getByText("Past treatments")).toBeTruthy());
  expect(api.getByText("Amoxicilina · Ended")).toBeTruthy();
  expect(api.getByTestId("routine-med-period-9:amx")).toBeTruthy();
  // Still in a routine: listed once, above, not as a past treatment.
  expect(api.getAllByText("Ibuprofeno")).toHaveLength(1);
  expect(fetchedUrls.some((u) => u.includes("petId=2&items=1"))).toBe(true);
});

test("only past treatments: the section shows them without the routines heading (ES)", async () => {
  mockLocaleState.locale = "es";
  ROUTINES_BACKUP = ROUTINES.splice(0, ROUTINES.length);
  PAST = [{ routine_id: 9, medical_care_item_id: "amx", name: "Amoxicilina", care_type: "medication", first_at: "2026-11-01T12:00:00Z", last_at: "2026-11-10T12:00:00Z", doses: 20 }];
  try {
    const api = renderSection();
    await waitFor(() => expect(api.getByText("Tratamientos anteriores")).toBeTruthy());
    expect(api.queryByText("De las rutinas")).toBeNull();
    expect(api.getByText("Amoxicilina · Terminado")).toBeTruthy();
  } finally {
    ROUTINES.push(...ROUTINES_BACKUP);
  }
});

test("a dose logged wrong can be corrected: given -> skipped changes that log", async () => {
  const api = renderSection();
  await waitFor(() => expect(api.getByText("Ibuprofeno")).toBeTruthy());
  fireEvent.press(api.getByLabelText("See the dose history of Ibuprofeno"));
  const key = doseKey("2026-12-05T23:00:00Z");
  await waitFor(() => expect(api.getByTestId(`dose-change-${key}`)).toBeTruthy());
  fireEvent.press(api.getByTestId(`dose-change-${key}`));
  fireEvent.press(api.getByTestId(`dose-status-${key}-skipped`));
  await waitFor(() =>
    expect(calls.find((c) => c.method === "PATCH")).toEqual({
      url: "/api/health/medical-care-logs?id=1",
      method: "PATCH",
      body: { status: "skipped" },
    }),
  );
});

test("a skipped day marked as given after all logs that dose for that day", async () => {
  const api = renderSection();
  await waitFor(() => expect(api.getByText("Ibuprofeno")).toBeTruthy());
  fireEvent.press(api.getByLabelText("See the dose history of Ibuprofeno"));
  const key = `skip:${ik(16, "med1", "2026-12-08")}`;
  await waitFor(() => expect(api.getByTestId(`dose-change-${key}`)).toBeTruthy());
  fireEvent.press(api.getByTestId(`dose-change-${key}`));
  fireEvent.press(api.getByTestId(`dose-status-${key}-given`));
  await waitFor(() => expect(calls.find((c) => c.method === "POST")).toBeTruthy());
  const post = calls.find((c) => c.method === "POST");
  expect(post.url).toBe("/api/health/medical-care-logs");
  expect(post.body).toMatchObject({ petId: 2, routineId: 16, medicalCareItemId: "med1", name: "Ibuprofeno", status: "given" });
  expect(post.body.givenAt).toBe(new Date("2026-12-08T12:00:00").toISOString());
});

test("a dose with notes offers them to edit; one without offers Add a note", async () => {
  const api = renderSection();
  await waitFor(() => expect(api.getByText("Ibuprofeno")).toBeTruthy());
  fireEvent.press(api.getByLabelText("See the dose history of Ibuprofeno"));
  await waitFor(() => expect(api.getByText("Notes (2)")).toBeTruthy());
  expect(api.getAllByText("Add a note").length).toBeGreaterThan(0);
});

test("a caregiver reads the history but cannot change it", async () => {
  mockPerm.can = false;
  const api = renderSection();
  await waitFor(() => expect(api.getByText("Ibuprofeno")).toBeTruthy());
  fireEvent.press(api.getByLabelText("See the dose history of Ibuprofeno"));
  await waitFor(() => expect(api.getByText("Note: Vomitó")).toBeTruthy());
  expect(api.queryByText("Change")).toBeNull();
  expect(api.queryByText("Add a note")).toBeNull();
});
