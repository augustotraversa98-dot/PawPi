// TestFlight build 43: a dose marked "given" with no connection waits in the offline outbox. Today must treat it as
// logged right away (Done today, not Vencidos), for the pet it belongs to only.
import { renderHook } from "@testing-library/react-native";

const SERVER_LOG = { id: 18, pet_id: 2, routine_id: 47, medical_care_item_id: "mc_ibu", given_at: "2026-12-09T23:00:00Z", status: "given" };

jest.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }) => ({
    data: queryKey[0] === "medical-care-logs" ? [SERVER_LOG] : [],
    isLoading: false,
  }),
  useQueryClient: () => ({ invalidateQueries: jest.fn(), setQueryData: jest.fn() }),
}));
jest.mock("./usePetProfile", () => ({ useCurrentPet: () => ({ data: { id: 2 } }) }));
jest.mock("./useVetAppointmentReminders", () => ({ useVetAppointmentReminders: () => ({ data: [] }) }));
jest.mock("@/store/routinesStore", () => ({ __esModule: true, default: (sel) => sel({ routines: [] }) }));
jest.mock("@/store/remindersStore", () => ({
  __esModule: true,
  default: (sel) => sel({ reminders: [], snoozes: {} }),
}));
const mockPending = [
  { id: null, pending: true, pet_id: 2, routine_id: "47", medical_care_item_id: "mc_ibu", given_at: "2026-12-10T04:12:00.000Z", status: "given" },
  { id: null, pending: true, pet_id: 3, routine_id: "51", medical_care_item_id: "mc_x", given_at: "2026-12-10T04:12:00.000Z", status: "given" },
];
jest.mock("@/utils/offlineOutbox", () => ({ usePendingMedicalLogs: () => mockPending }));

import { useTodayReminders } from "./useTodayReminders";

test("the active pet's doses waiting offline are part of its medical logs; another pet's are not", () => {
  const { result } = renderHook(() => useTodayReminders({ now: "2026-12-10T04:15:00Z" }));
  expect(result.current.medicalLogs).toEqual([SERVER_LOG, mockPending[0]]);
});
