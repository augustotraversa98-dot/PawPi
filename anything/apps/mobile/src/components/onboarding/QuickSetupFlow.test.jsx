// Onboarding focus → quick-setup → recap, end to end on the screen: routing per focus, skip paths write nothing,
// the legal tag, and a partial flow whose recap shows exactly what was created.
import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/DateField", () => {
  const { TouchableOpacity, Text } = require("react-native");
  return {
    __esModule: true,
    default: ({ testID, value, onChange }) => (
      <TouchableOpacity testID={testID} onPress={() => onChange("2026-11-01")}>
        <Text>{value || "pick"}</Text>
      </TouchableOpacity>
    ),
  };
});
jest.mock("@/components/TimeField", () => ({ __esModule: true, default: () => null }));
jest.mock("@/components/Health/Reminders/MedicalCareRoutineModal", () => {
  let n = 0;
  return { defaultItemFor: (type) => ({ id: `mc_${n++}`, type, frequency: "daily", reminderEnabled: true }) };
});

import QuickSetupFlow from "./QuickSetupFlow";

const en = require("@/i18n/locales/en.json").onboardingSetup;
const PET = { id: 7, name: "Mango", birthday: "2022-01-01" };

function setup() {
  let nextRoutine = 100;
  const rows = { routines: [], logs: [] };
  const addRoutine = jest.fn(async (r) => {
    const id = nextRoutine++;
    rows.routines.push({
      id,
      routine_type: r.type,
      walk_schedule: r.walks,
      feeding_schedule: r.meals,
      medical_care_details: r.medicalCareItems ? { medicalCareItems: r.medicalCareItems } : null,
      wellness_check_schedule: r.wellnessCheckSchedule,
    });
    return { ...r, id: String(id) };
  });
  let nextLog = 900;
  const fetchImpl = jest.fn(async (url, init) => {
    let body = {};
    if (init?.method === "POST" && url === "/api/health/medical-care-logs") {
      const log = { id: nextLog++ };
      rows.logs.push(log);
      body = { log };
    } else if (url.startsWith("/api/routines")) body = { routines: rows.routines };
    else if (url.startsWith("/api/health/medical-care-logs")) body = { logs: rows.logs };
    return { ok: true, status: 200, json: async () => body };
  });
  const onSeeReminders = jest.fn();
  const onGoToApp = jest.fn();
  const screen = render(
    <QuickSetupFlow pet={PET} dogName="Mango" addRoutine={addRoutine} fetchImpl={fetchImpl} onSeeReminders={onSeeReminders} onGoToApp={onGoToApp} />,
  );
  return { screen, addRoutine, fetchImpl, onSeeReminders, onGoToApp };
}

const zeroTitle = en.recap.zeroTitle.replace("{{name}}", "Mango");

test("no focus is pre-selected; Skip goes straight to the zero-state with nothing written", () => {
  const { screen, addRoutine, fetchImpl, onGoToApp } = setup();
  for (const key of ["health", "tracking", "social", "training"]) {
    expect(screen.getByTestId(`focus-${key}`).props.accessibilityState.checked).toBe(false);
  }
  fireEvent.press(screen.getByTestId("focus-skip"));
  expect(screen.getByText(zeroTitle)).toBeTruthy();
  expect(screen.getByText(en.recap.zeroBody)).toBeTruthy();
  fireEvent.press(screen.getByTestId("recap-go-app"));
  expect(onGoToApp).toHaveBeenCalled();
  expect(addRoutine).not.toHaveBeenCalled();
  expect(fetchImpl).not.toHaveBeenCalled();
});

test("Social + Training: no follow-up screen, nothing created; only the picks are saved on the profile", () => {
  const { screen, addRoutine, fetchImpl } = setup();
  fireEvent.press(screen.getByTestId("focus-social"));
  fireEvent.press(screen.getByTestId("focus-training"));
  fireEvent.press(screen.getByTestId("focus-continue"));
  expect(screen.getByText(zeroTitle)).toBeTruthy();
  expect(addRoutine).not.toHaveBeenCalled();
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  const [url, init] = fetchImpl.mock.calls[0];
  expect(url).toBe("/api/user-profile/onboarding-focus");
  expect(init.method).toBe("PUT");
  expect(JSON.parse(init.body)).toEqual({ focus: ["social", "training"] });
});

test.each([
  [["health"]],
  [["tracking", "health"]],
  [["health", "tracking", "social", "training"]],
])("completing the focus step with %j saves exactly that combination", (picked) => {
  const { screen, fetchImpl } = setup();
  for (const key of picked) fireEvent.press(screen.getByTestId(`focus-${key}`));
  fireEvent.press(screen.getByTestId("focus-continue"));
  const puts = fetchImpl.mock.calls.filter(([u]) => u === "/api/user-profile/onboarding-focus");
  expect(puts).toHaveLength(1);
  const order = ["health", "tracking", "social", "training"];
  expect(JSON.parse(puts[0][1].body).focus).toEqual(order.filter((k) => picked.includes(k)));
});

test("Health only shows the Health step (not Tracking)", () => {
  const { screen } = setup();
  fireEvent.press(screen.getByTestId("focus-health"));
  fireEvent.press(screen.getByTestId("focus-continue"));
  expect(screen.getByText(en.health.title)).toBeTruthy();
  expect(screen.queryByText(en.tracking.title)).toBeNull();
  // Rabies reads as legally required; every other item as recommended.
  expect(screen.getByTestId("checklist-rabies-tag").props.children).toBe(en.health.tagLegal);
  for (const id of ["core_combo", "deworming", "flea_tick", "checkup"]) {
    expect(screen.getByTestId(`checklist-${id}-tag`).props.children).toBe(en.health.tagRecommended);
  }
});

test("Tracking only shows Tracking; both show Tracking then Health; skipping both writes nothing", () => {
  const one = setup();
  fireEvent.press(one.screen.getByTestId("focus-tracking"));
  fireEvent.press(one.screen.getByTestId("focus-continue"));
  expect(one.screen.getByText(en.tracking.title)).toBeTruthy();
  one.screen.unmount();

  const { screen, addRoutine, fetchImpl } = setup();
  fireEvent.press(screen.getByTestId("focus-tracking"));
  fireEvent.press(screen.getByTestId("focus-health"));
  fireEvent.press(screen.getByTestId("focus-continue"));
  expect(screen.getByText(en.tracking.title)).toBeTruthy();
  fireEvent.press(screen.getByTestId("tracking-skip"));
  expect(screen.getByText(en.health.title)).toBeTruthy();
  fireEvent.press(screen.getByTestId("health-skip"));
  expect(screen.getByText(zeroTitle)).toBeTruthy();
  expect(addRoutine).not.toHaveBeenCalled();
  // Only the focus picks were saved; the skipped steps wrote nothing.
  expect(fetchImpl.mock.calls.map(([u]) => u)).toEqual(["/api/user-profile/onboarding-focus"]);
});

test("partial flow (2 tracking categories + 2 checklist items): the recap shows exactly those", async () => {
  const { screen, addRoutine, onSeeReminders } = setup();
  fireEvent.press(screen.getByTestId("focus-tracking"));
  fireEvent.press(screen.getByTestId("focus-health"));
  fireEvent.press(screen.getByTestId("focus-continue"));

  // Tracking: walks + food on; vet switched on and then skipped → only walks + food are created.
  fireEvent.press(screen.getByTestId("tracking-walks-toggle"));
  fireEvent.press(screen.getByTestId("tracking-food-toggle"));
  fireEvent.press(screen.getByTestId("tracking-vet-toggle"));
  fireEvent.press(screen.getByTestId("tracking-vet-skip"));
  fireEvent.press(screen.getByTestId("tracking-save"));
  await waitFor(() => expect(screen.getByText(en.health.title)).toBeTruthy());
  expect(addRoutine.mock.calls.map(([r]) => r.type)).toEqual(["feeding", "walk"]);

  // Health: rabies already done (with a date), flea & tick still needs doing; the rest untouched.
  fireEvent.press(screen.getByTestId("checklist-rabies-done"));
  fireEvent.press(screen.getByTestId("checklist-rabies-date"));
  fireEvent.press(screen.getByTestId("checklist-flea_tick-todo"));
  fireEvent.press(screen.getByTestId("health-save"));

  await waitFor(() => expect(screen.getByTestId("recap-summary")).toBeTruthy());
  expect(screen.getByText(en.recap.title.replace("{{name}}", "Mango"))).toBeTruthy();
  // 2 meals + 2 walks + 2 medical items = 6 reminders, 1 done record, 1 awaiting.
  expect(screen.getByTestId("recap-reminders-count")).toBeTruthy();
  expect(screen.getByTestId("recap-group-walks")).toBeTruthy();
  expect(screen.getByTestId("recap-group-food")).toBeTruthy();
  expect(screen.getByTestId("recap-group-vaccines")).toBeTruthy();
  expect(screen.getByTestId("recap-group-preventives")).toBeTruthy();
  expect(screen.queryByTestId("recap-group-vet")).toBeNull();
  expect(screen.queryByTestId("recap-group-checks")).toBeNull();
  const text = (id) => [].concat(screen.getByTestId(id).props.children).join("");
  expect(text("recap-reminders-count")).toBe("6 reminders set up");
  expect(text("recap-done")).toContain("1 record logged as already done");
  expect(text("recap-awaiting")).toContain("1 item waiting for you in Today");
  const medical = addRoutine.mock.calls[2][0];
  expect(medical.medicalCareItems.map((i) => i.type)).toEqual(["vaccine", "flea_tick"]);

  fireEvent.press(screen.getByTestId("recap-see-reminders"));
  expect(onSeeReminders).toHaveBeenCalled();
});

test("an 'Already done' item without a date blocks saving with a friendly message", () => {
  const { screen, addRoutine } = setup();
  fireEvent.press(screen.getByTestId("focus-health"));
  fireEvent.press(screen.getByTestId("focus-continue"));
  fireEvent.press(screen.getByTestId("checklist-core_combo-done"));
  expect(screen.getByText(en.health.dateRequired)).toBeTruthy();
  fireEvent.press(screen.getByTestId("health-save"));
  expect(addRoutine).not.toHaveBeenCalled();
});

test("puppies get the multi-dose note under the two vaccines only", () => {
  const addRoutine = jest.fn();
  const screen = render(
    <QuickSetupFlow
      pet={{ id: 7, name: "Mango", birthday: new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10) }}
      dogName="Mango"
      addRoutine={addRoutine}
      fetchImpl={jest.fn()}
      onSeeReminders={jest.fn()}
      onGoToApp={jest.fn()}
    />,
  );
  fireEvent.press(screen.getByTestId("focus-health"));
  fireEvent.press(screen.getByTestId("focus-continue"));
  expect(screen.getByTestId("checklist-rabies-puppy")).toBeTruthy();
  expect(screen.getByTestId("checklist-core_combo-puppy")).toBeTruthy();
  expect(screen.queryByTestId("checklist-deworming-puppy")).toBeNull();
});

describe("first interview by voice (offered only when Health or Tracking is picked)", () => {
  const render2 = (onTalkToLog, pet = { ...PET, species: "dog" }) =>
    render(<QuickSetupFlow pet={pet} dogName="Mango" addRoutine={jest.fn()} fetchImpl={jest.fn()} onTalkToLog={onTalkToLog} onGoToApp={jest.fn()} />);

  test("Health: explains how it works, says only rabies is required by law, and starts the talk about health topics", () => {
    const onTalkToLog = jest.fn();
    const screen = render2(onTalkToLog);
    fireEvent.press(screen.getByTestId("focus-health"));
    fireEvent.press(screen.getByTestId("focus-continue"));
    expect(screen.getByTestId("interview-how")).toBeTruthy();
    expect(screen.getByText(`• ${en.interview.pointLaw}`)).toBeTruthy();
    fireEvent.press(screen.getByTestId("interview-start"));
    expect(onTalkToLog).toHaveBeenCalledWith(["rabies", "core_vaccine", "deworming", "flea_tick", "medications", "allergies", "conditions"]);
  });

  test("Tracking: the talk asks vaccines, food, walks and weight; 'by hand' keeps the manual Tracking step", () => {
    const onTalkToLog = jest.fn();
    const screen = render2(onTalkToLog);
    fireEvent.press(screen.getByTestId("focus-tracking"));
    fireEvent.press(screen.getByTestId("focus-continue"));
    fireEvent.press(screen.getByTestId("interview-by-hand"));
    expect(onTalkToLog).not.toHaveBeenCalled();
    expect(screen.queryByTestId("interview-how")).toBeNull();
    expect(screen.getByText(en.tracking.title)).toBeTruthy();
  });

  test("a species without vaccine questions is not told about the vaccine law", () => {
    const screen = render2(jest.fn(), { ...PET, species: "bird" });
    fireEvent.press(screen.getByTestId("focus-health"));
    fireEvent.press(screen.getByTestId("focus-continue"));
    expect(screen.queryByText(`• ${en.interview.pointLaw}`)).toBeNull();
  });

  test("Social only, or Quick add off: no interview, and the recap no longer offers it", () => {
    const off = render2(undefined);
    fireEvent.press(off.getByTestId("focus-health"));
    fireEvent.press(off.getByTestId("focus-continue"));
    expect(off.queryByTestId("interview-how")).toBeNull();

    const social = render2(jest.fn());
    fireEvent.press(social.getByTestId("focus-social"));
    fireEvent.press(social.getByTestId("focus-continue"));
    expect(social.queryByTestId("interview-how")).toBeNull();
    expect(social.queryByTestId("recap-talk-to-log")).toBeNull();
  });
});
