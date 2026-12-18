// Render pin for the Overdue section (Health → Today). The section's contract:
//   - it renders (header + items) whenever the reconciled overdue list is
//     non-empty — there is no other flag that can suppress it;
//   - the #34 collapse behavior may hide the ITEMS when the list is long, but
//     NEVER the header/count;
//   - empty list → no Overdue section at all;
//   - every overdue card shows its scheduled time via the shared formatter.
//
// Children that don't participate in this contract (countdown cards, log
// modals) are mocked to nulls — this test pins the section render condition,
// not the card internals.

import React from "react";
import { render, fireEvent, act } from "@testing-library/react-native";
import { Alert } from "react-native";

jest.mock("react-i18next", () => require("@/i18n/testMock").makeReactI18nextMock());
jest.mock("@/components/Health/CareRingCard", () => ({ CareRingCard: () => null }));
jest.mock("@/components/Health/PackStreaksCard", () => ({ PackStreaksCard: () => null }));
jest.mock("@/components/Health/LeaderboardCard", () => ({ LeaderboardCard: () => null }));
jest.mock("@/components/Health/ActivityInsightCard", () => ({ ActivityInsightCard: () => null }));
jest.mock("@/components/Health/VetSummaryReadinessCard", () => ({ VetSummaryReadinessCard: () => null }));
jest.mock("@/components/Health/CarePlans/CarePlansSection", () => ({ CarePlansSection: () => null }));
jest.mock("@/components/Health/ReproductiveCycle/ReproductiveCycleCard", () => ({ ReproductiveCycleCard: () => null }));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: mockPush }),
  router: { setParams: jest.fn() },
  useLocalSearchParams: () => mockSearchParams,
}));
let mockSearchParams = {};
const mockPush = jest.fn();
const mockDetailProps = { current: null };
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: jest.fn() }),
}));
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 2, name: "Carly" }, setCurrentPet: jest.fn() }),
  usePetProfile: () => ({ data: [{ id: 2, name: "Carly" }] }),
}));
jest.mock("@/hooks/useVetAppointmentReminders", () => ({
  useVetAppointmentReminders: () => ({ data: [] }),
}));
jest.mock("@/store/remindersStore", () => {
  const store = {
    reminders: [],
    snoozes: {},
    completeReminder: jest.fn(),
    snoozeReminder: jest.fn(),
    clearSnooze: jest.fn(),
  };
  return {
    __esModule: true,
    default: (selector) => (selector ? selector(store) : store),
  };
});
jest.mock("@/store/routinesStore", () => ({
  __esModule: true,
  default: (selector) =>
    selector({ routines: [], loadRoutines: jest.fn() }),
}));
jest.mock("./Reminders/CountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./FeedingCountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./WalkActivity/WalkCountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./VetAppointmentDetailModal", () => ({
  __esModule: true,
  default: (props) => {
    mockDetailProps.current = props;
    return null;
  },
}));
jest.mock("./VetAppointmentCountdownCard", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./Reminders/SnoozeModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./PhotoCheck/PhotoCheckCaptureModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./Reminders/MedicalCareIssueModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./WellnessCheck/WellnessLogModal", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("./FeedingIssueModal", () => ({
  __esModule: true,
  default: () => null,
}));

// Controlled per-test return for the hook the section derives from.
const mockToday = {
  overdue: [],
  dismiss: jest.fn(),
  dismissedKeys: new Set(),
  isLoading: false,
  now: new Date("2026-06-10T17:51:00+02:00").getTime(),
  refreshNow: jest.fn(),
};
jest.mock("@/hooks/useTodayReminders", () => ({
  useTodayReminders: () => mockToday,
}));

import HealthToday from "./HealthToday";
import { formatScheduledTime } from "@/utils/scheduledTimeFormat";

const overdueItem = (i = 0) => ({
  id: `reminder_7_med_2026-06-0${9 - (i % 9)}_${i}`,
  routineId: "7",
  petId: "2",
  type: "medical_care",
  title: `Heart pill ${i + 1}`,
  scheduledAt: "2026-06-10T15:34:00.000Z", // 17:34 local, passed
  nextTriggerAt: "2026-06-10T15:34:00.000Z",
});

describe("HealthToday — Overdue section render contract", () => {
  afterEach(() => {
    mockToday.overdue = [];
  });

  it("renders header, item and its scheduled time whenever count > 0", () => {
    mockToday.overdue = [overdueItem(0)];
    const { getByText } = render(<HealthToday />);
    getByText("Overdue (1)");
    getByText("Heart pill 1");
    getByText("Skip");
    // The shared formatter output (locale-safe: computed with the same call).
    getByText(
      formatScheduledTime("2026-06-10T15:34:00.000Z", mockToday.now),
    );
  });

  it("auto-collapses a long list but NEVER hides the header/count", () => {
    mockToday.overdue = Array.from({ length: 6 }, (_, i) => overdueItem(i));
    const { getByText, queryByText } = render(<HealthToday />);
    getByText("Overdue (6)"); // header always visible
    expect(queryByText("Heart pill 1")).toBeNull(); // items collapsed (>5)
  });

  it("renders no Overdue section when the list is empty", () => {
    mockToday.overdue = [];
    const { queryByText } = render(<HealthToday />);
    expect(queryByText(/Overdue/)).toBeNull();
  });
});

// TestFlight 1.0.7: a med push opened Today but the dose sat collapsed under Overdue with nothing ready to log.
describe("HealthToday — opening one reminder from a push (?reminderId=)", () => {
  afterEach(() => {
    mockToday.overdue = [];
    mockSearchParams = {};
    jest.restoreAllMocks();
  });

  it("expands Overdue and shows that dose's choices on its card, with no pop-up (item 2.8)", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockToday.overdue = Array.from({ length: 6 }, (_, i) => overdueItem(i)); // long → collapsed by default
    const target = mockToday.overdue[3];
    mockSearchParams = { section: "today", reminderId: target.id, petId: "2" };
    const { getByText, getAllByText } = render(<HealthToday />);
    getByText(target.title); // expanded although the list is long
    expect(getAllByText("Mark as given").length).toBe(6);
    expect(getAllByText("Something was off").length).toBe(6);
    expect(alert).not.toHaveBeenCalled();
  });

  it("an overdue dose is marked given on screen: no pop-up, a log is saved, the card is completed", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ log: { id: 1 } }) }));
    global.fetch = fetchMock;
    mockToday.overdue = [overdueItem(0)];
    const { getByText } = render(<HealthToday />);
    await act(async () => {
      fireEvent.press(getByText("Mark as given"));
    });
    expect(alert).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith("/api/health/medical-care-logs", expect.objectContaining({ method: "POST" }));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.status).toBe("given");
    expect(body.givenAt).toBe("2026-06-10T15:34:00.000Z");
    getByText("Heart pill 1 logged");
  });

  it("offline, one tap says the dose is saved on the phone and will sync (TestFlight build 43)", async () => {
    // The outbox answers a save made with no connection with 202 { queued: true }.
    global.fetch = jest.fn(async () => ({ ok: true, status: 202, json: async () => ({ ok: true, queued: true }) }));
    mockToday.overdue = [overdueItem(0)];
    const { getByText, queryByText } = render(<HealthToday />);
    await act(async () => {
      fireEvent.press(getByText("Mark as given"));
    });
    getByText("Thanks! Heart pill 1 is saved on this phone and will sync when you're back online");
    expect(queryByText("Heart pill 1 logged")).toBeNull();
  });

  it("the alert's 'Mark given' button logs that dose as soon as Today finds it", async () => {
    const fetchMock = jest.fn(async () => ({ ok: true, json: async () => ({ log: { id: 1 } }) }));
    global.fetch = fetchMock;
    mockToday.overdue = [overdueItem(0)];
    mockSearchParams = { section: "today", reminderId: mockToday.overdue[0].id, petId: "2", logAction: "given" };
    render(<HealthToday />);
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).status).toBe("given");
  });

  it("does nothing for an id that is not listed (already logged)", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockToday.overdue = [overdueItem(0)];
    mockSearchParams = { section: "today", reminderId: "reminder_gone" };
    render(<HealthToday />);
    expect(alert).not.toHaveBeenCalled();
  });
});

// TestFlight 1.0.7: "Ver turno" on a July consult in Vencidos said "marked as completed" and changed nothing.
describe("HealthToday — Overdue vet appointment opens the appointment", () => {
  const apt = (capability, iso) => ({
    id: "vet_apt_9",
    vetAppointmentId: 9,
    petId: "2",
    type: "vet_appointment",
    title: "Video consult",
    scheduledAt: iso,
    nextTriggerAt: iso,
    appointmentDateTime: iso,
    appointmentData: { id: 9, capability, status: "scheduled", title: "Video consult" },
  });

  afterEach(() => {
    mockToday.overdue = [];
    mockDetailProps.current = null;
    mockPush.mockClear();
    jest.restoreAllMocks();
  });

  it("a past consult opens its summary, never a fake 'completed' alert", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    mockToday.overdue = [apt("telehealth", "2026-07-22T10:00:00.000Z")];
    const { getByText } = render(<HealthToday />);
    fireEvent.press(getByText("View appointment"));
    expect(alert).not.toHaveBeenCalled();
    expect(mockPush).not.toHaveBeenCalled();
    expect(mockDetailProps.current.visible).toBe(true);
    expect(mockDetailProps.current.appointment.id).toBe(9);
  });

  it("a consult that is about to start opens Telehealth (Join)", () => {
    mockToday.overdue = [apt("telehealth", new Date(Date.now() - 10 * 60 * 1000).toISOString())];
    const { getByText } = render(<HealthToday />);
    fireEvent.press(getByText("View appointment"));
    expect(mockPush).toHaveBeenCalledWith("/service/telehealth");
  });
});
