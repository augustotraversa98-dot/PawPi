// Roadmap N4 — the Sex/Gender selector never showed the stored value as
// pre-selected because it rendered options as ["Male","Female"] (capitalized)
// while `pets.gender` is stored lowercase (the app-wide convention — see
// profile-edit.jsx / AddDogModal.jsx / onboarding.jsx). Options are now lowercase
// ("male"/"female", capitalized only for display) and the initial value is
// lower-cased on read, so a differently-cased legacy value still matches.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { StyleSheet, TextInput } from "react-native";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
// Records the props each DateField receives (global.__dateFields) and renders nothing.
jest.mock("@/components/DateField", () => (props) => {
  if (global.__dateFields) global.__dateFields.push(props);
  return null;
});

import EditMedicalProfileModal from "./EditMedicalProfileModal";
import { COLORS } from "@/constants/theme";

function isSelected(api, testID) {
  const style = StyleSheet.flatten(api.getByTestId(testID).props.style);
  return style.backgroundColor === COLORS.coral;
}

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

function renderWithClient(ui, queryClient = makeClient()) {
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
    ),
  };
}

describe("EditMedicalProfileModal — Sex/Gender selector", () => {
  it("pre-selects the stored (lowercase) gender on open", () => {
    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { gender: "female" } }}
        onClose={jest.fn()}
      />,
    );
    expect(isSelected(api, "gender-female")).toBe(true);
    expect(isSelected(api, "gender-male")).toBe(false);
  });

  it("still pre-selects correctly when the stored value has legacy capitalization", () => {
    // Simulates a row saved before this fix (this modal used to write "Male"/"Female").
    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { gender: "Male" } }}
        onClose={jest.fn()}
      />,
    );
    expect(isSelected(api, "gender-male")).toBe(true);
    expect(isSelected(api, "gender-female")).toBe(false);
  });

  it("shows neither option selected when no gender is stored yet", () => {
    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: {} }}
        onClose={jest.fn()}
      />,
    );
    expect(isSelected(api, "gender-male")).toBe(false);
    expect(isSelected(api, "gender-female")).toBe(false);
  });
});

describe("EditMedicalProfileModal — cache invalidation on save", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("invalidates the [\"pets\"] query on a successful save, so Dog Profile/Dog Social Profile refetch immediately", async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true }),
    });
    jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});

    const { queryClient, getByText } = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { gender: "female", breed: "Beagle" } }}
        onClose={jest.fn()}
        onSave={jest.fn()}
      />,
    );
    const invalidateSpy = jest.spyOn(queryClient, "invalidateQueries");

    fireEvent.press(getByText("editMedicalProfile.saveCta"));

    await waitFor(() => {
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["pets"] });
    });
  });

  it("does NOT invalidate the pets cache when the save fails", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false });
    jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});

    const { queryClient, getByText } = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { gender: "female" } }}
        onClose={jest.fn()}
      />,
    );
    const invalidateSpy = jest.spyOn(queryClient, "invalidateQueries");

    fireEvent.press(getByText("editMedicalProfile.saveCta"));

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalled();
    });
    expect(invalidateSpy).not.toHaveBeenCalled();
  });
});

// N11 — the missing estimated-age fields (docs/roadmap.md). Ticket: this modal
// could edit birthday but had NO age_years/age_months fields at all, so a pet
// whose profile only ever had a birthday set through Vet Record had no way to
// ever get an age estimate. BirthdayOrAgeField (shared with profile-edit.jsx)
// fixes that with an explicit "known birthday" vs "I'm not sure" toggle.
describe("EditMedicalProfileModal — birthday vs. estimated age", () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  function requestBody() {
    return JSON.parse(global.fetch.mock.calls[0][1].body);
  }

  it("opens on the estimate when the pet has no birthday yet", () => {
    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: {} }}
        onClose={jest.fn()}
      />,
    );
    expect(api.getByTestId("birthday-unsure").props.accessibilityState.checked).toBe(true);
    expect(api.getByTestId("estimated-age-years")).toBeTruthy();
  });

  it("opens on the birth date when the pet already has one stored", () => {
    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { birthday: "2020-01-01" } }}
        onClose={jest.fn()}
      />,
    );
    expect(api.getByTestId("birthday-unsure").props.accessibilityState.checked).toBe(false);
  });

  it("shows the birth date heading only while the date field is shown", () => {
    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { birthday: "2020-01-01" } }}
        onClose={jest.fn()}
      />,
    );
    expect(api.getByText("editMedicalProfile.fieldBirthday")).toBeTruthy();
    fireEvent.press(api.getByTestId("birthday-unsure"));
    expect(api.queryByText("editMedicalProfile.fieldBirthday")).toBeNull();
    fireEvent.press(api.getByTestId("birthday-unsure"));
    expect(api.getByText("editMedicalProfile.fieldBirthday")).toBeTruthy();
  });

  it("leaves an untouched estimate out of the save, so it keeps the date it was given", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});

    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{
          pet: {
            age_years: 3,
            age_months: 0,
            age_estimate_months: 24,
            age_estimated_on: "2025-11-15",
            adoption_date: "2024-05-01T00:00:00.000Z",
          },
        }}
        onClose={jest.fn()}
      />,
    );
    expect(api.getByTestId("estimated-age-years").props.value).toBe("3");
    fireEvent.press(api.getByText("editMedicalProfile.saveCta"));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const body = requestBody();
    expect(body.birthday).toBeNull();
    expect(body).not.toHaveProperty("ageYears");
    expect(body).not.toHaveProperty("ageMonths");
    expect(body.adoptionDate).toBe("2024-05-01");
  });

  it("sends the typed estimate and clears birthday when saving the estimate", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});

    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { birthday: "2020-01-01" } }}
        onClose={jest.fn()}
      />,
    );

    // Switch into estimate mode, then type an estimate.
    fireEvent.press(api.getByTestId("birthday-unsure"));
    fireEvent.changeText(api.getByTestId("estimated-age-years"), "4");
    fireEvent.changeText(api.getByTestId("estimated-age-months"), "2");
    fireEvent.press(api.getByText("editMedicalProfile.saveCta"));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const body = requestBody();
    expect(body.birthday).toBeNull();
    expect(body.ageYears).toBe(4);
    expect(body.ageMonths).toBe(2);
  });

  it("omits ageYears/ageMonths from the save body when the birthday is known (leaves any old estimate in place)", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});

    const api = renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { age_years: 3, age_months: 6 } }}
        onClose={jest.fn()}
      />,
    );

    // Switch into "known birthday" mode (default here is "unsure" — no
    // birthday stored yet) without typing a birthday; the point is that a
    // previously-stored estimate must survive being left un-submitted.
    fireEvent.press(api.getByTestId("birthday-unsure")); // unticks "I don't know"
    fireEvent.press(api.getByText("editMedicalProfile.saveCta"));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const body = requestBody();
    expect(body).not.toHaveProperty("ageYears");
    expect(body).not.toHaveProperty("ageMonths");
  });
});

// TestFlight build 33: the keyboard closed after every letter, because the form pieces
// were declared inside the modal and remounted on each keystroke.
describe("EditMedicalProfileModal — typing keeps the keyboard open", () => {
  const renderModal = () =>
    renderWithClient(
      <EditMedicalProfileModal visible petId={1} initialData={{ pet: {} }} onClose={jest.fn()} />,
    );

  it("never remounts a text field while typing in it (every field)", () => {
    const api = renderModal();
    const fields = () => api.UNSAFE_getAllByType(TextInput);
    const total = fields().length;
    expect(total).toBeGreaterThanOrEqual(12);
    for (let i = 0; i < total; i++) {
      const before = fields()[i];
      fireEvent.changeText(before, "1");
      fireEvent.changeText(fields()[i], "12");
      expect(fields()[i]).toBe(before);
      expect(fields()[i].props.value).toBe("12");
    }
  });

  it("is built on the shared keyboard-safe shell with Save pinned outside the scroll", () => {
    const api = renderModal();
    expect(api.getByTestId("keyboard-sheet-scroll")).toBeTruthy();
    expect(api.getByTestId("keyboard-sheet-footer")).toBeTruthy();
  });
});

// Night run 2026-12-02: the spay/neuter date was seeded with new Date(x).toISOString(), which threw on a
// malformed stored value (the sheet would not open) and moved legacy "MM/DD/YYYY" values back a day east
// of UTC. It now goes through canonicalizeDateValue.
describe("EditMedicalProfileModal — stored spay/neuter date", () => {
  afterEach(() => {
    delete global.__dateFields;
  });
  const open = (date) => {
    global.__dateFields = [];
    renderWithClient(
      <EditMedicalProfileModal
        visible
        petId={1}
        initialData={{ pet: { gender: "female" }, medicalProfile: { spayed_neutered_status: "spayed", spayed_neutered_date: date } }}
        onClose={jest.fn()}
      />,
    );
    return global.__dateFields.map((p) => p.value);
  };
  it.each(["not a date", "2024-13-45", "Invalid Date", 0])("opens with a malformed stored value (%p)", (bad) => {
    expect(() => open(bad)).not.toThrow();
    expect(open(bad)).not.toContain("1970-01-01");
  });
  it.each([
    ["2024-05-10", "2024-05-10"],
    ["2024-05-10T00:00:00.000Z", "2024-05-10"],
    ["05/10/2024", "2024-05-10"],
  ])("shows %p as %p", (stored, shown) => {
    expect(open(stored)).toContain(shown);
  });
});

// Night run 2 (R2-E): Back / X on an edited profile asks before discarding; untouched closes at once.
describe("EditMedicalProfileModal — discard guard", () => {
  const { Alert } = require("react-native");
  beforeEach(() => jest.spyOn(Alert, "alert").mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());
  const data = { pet: { breed: "Beagle", gender: "male" }, medicalProfile: { microchip_id: "985" } };
  const closeBtn = (api) =>
    api.UNSAFE_root.findAll(
      (n) => typeof n.props.onPress === "function" && /close|cerrar/i.test(n.props.accessibilityLabel || ""),
    )[0];

  it("closes right away when nothing changed", () => {
    const onClose = jest.fn();
    const api = renderWithClient(<EditMedicalProfileModal visible petId={1} initialData={data} onClose={onClose} />);
    closeBtn(api).props.onPress();
    expect(onClose).toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it("asks before discarding an edit; Discard closes", () => {
    const onClose = jest.fn();
    const api = renderWithClient(<EditMedicalProfileModal visible petId={1} initialData={data} onClose={onClose} />);
    fireEvent.changeText(api.getByDisplayValue("Beagle"), "Beagle mix — ñandú 🐾");
    closeBtn(api).props.onPress();
    expect(onClose).not.toHaveBeenCalled();
    const buttons = Alert.alert.mock.calls[0][2];
    expect(buttons.map((b) => b.style)).toEqual(["cancel", "destructive"]);
    buttons[1].onPress();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("EditMedicalProfileModal — typed text is trimmed (R5-1)", () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it("accepts a pasted vet email with a trailing space and sends spaces-only fields empty", async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true }) });
    const alertSpy = jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});
    const api = renderWithClient(
      <EditMedicalProfileModal visible petId={1} initialData={{ pet: { breed: "Beagle" } }} onClose={jest.fn()} />,
    );
    fireEvent.changeText(api.getByPlaceholderText("clinic@example.com"), " vet@clinica.com.ar ");
    fireEvent.changeText(api.getByPlaceholderText("(555) 987-6543"), "   ");
    fireEvent.changeText(api.getByPlaceholderText("editMedicalProfile.breedPlaceholder"), "  Caniche ");
    fireEvent.press(api.getByText("editMedicalProfile.saveCta"));

    await waitFor(() => expect(global.fetch).toHaveBeenCalled());
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.vetEmail).toBe("vet@clinica.com.ar");
    expect(body.emergencyContactPhone).toBe("");
    expect(body.breed).toBe("Caniche");
    expect(alertSpy).not.toHaveBeenCalledWith("editMedicalProfile.validationTitle", expect.anything());
  });

  it("still refuses a mistyped vet email", async () => {
    global.fetch = jest.fn();
    const alertSpy = jest.spyOn(require("react-native").Alert, "alert").mockImplementation(() => {});
    const api = renderWithClient(<EditMedicalProfileModal visible petId={1} initialData={{}} onClose={jest.fn()} />);
    fireEvent.changeText(api.getByPlaceholderText("clinic@example.com"), "vet@clinica");
    fireEvent.press(api.getByText("editMedicalProfile.saveCta"));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
