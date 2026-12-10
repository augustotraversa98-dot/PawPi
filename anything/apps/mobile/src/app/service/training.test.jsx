// Render pins for the PROVIDER Training discovery + progress screen (ticket 2.10):
//   - a card renders per trainer from the (mocked) discovery hook — real data, no fakes;
//   - discovery is by the 'trainer' capability (DISTINCT from the self-Training tab);
//   - the empty state shows when the list is [] (no fakes);
//   - tapping a card pushes the provider detail route with the slug AND capability='trainer'
//     (so the shared booking modal books a TRAINING service, not a vet visit);
//   - the pet's PROGRAM progress (trainer notes) + VIDEO LESSONS surface, owner-readable.
// The data hooks + router are mocked, so this exercises the screen wiring.

import React from "react";
import { render, fireEvent } from "@testing-library/react-native";

let mockDiscover;
let mockPrograms;
let mockClasses = { data: [] };
let lastType;
const mockEnroll = jest.fn();
const mockPush = jest.fn();

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);
jest.mock("expo-router", () => ({
  useRouter: () => ({ back: jest.fn(), push: mockPush }),
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("@/components/RefreshableScrollView", () => {
  const { View } = require("react-native");
  return { RefreshableScrollView: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: ({ children }) => <View>{children}</View> };
});
jest.mock("@/components/Providers/RatingBadge", () => {
  const { View } = require("react-native");
  return { __esModule: true, default: () => <View /> };
});
jest.mock("@/hooks/usePetProfile", () => ({
  useCurrentPet: () => ({ data: { id: 5, name: "Rex" } }),
}));
jest.mock("@/hooks/useProviders", () => ({
  useDiscoverProviders: (type) => {
    lastType = type;
    return mockDiscover;
  },
  useTrainingPrograms: () => mockPrograms,
  useTrainingClasses: () => mockClasses,
  useEnrollTrainingProgram: () => ({ mutateAsync: mockEnroll, isPending: false }),
  useJoinTrainingClass: () => ({ mutateAsync: jest.fn(), isPending: false }),
}));

import TrainingServiceScreen from "./training";

beforeEach(() => {
  mockPush.mockReset();
  lastType = undefined;
  mockPrograms = { data: [] };
});

test("discovers providers by the trainer capability", () => {
  mockDiscover = { data: [], isLoading: false, isError: false, refetch: jest.fn() };
  render(<TrainingServiceScreen />);
  expect(lastType).toBe("trainer");
});

test("renders a card per trainer from the discovery hook", () => {
  mockDiscover = {
    data: [
      { id: 1, slug: "pawsitive", name: "Pawsitive Training", bio: "Force-free methods" },
      { id: 2, slug: "good-dog", name: "Good Dog Co" },
    ],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  };
  const { getByText } = render(<TrainingServiceScreen />);
  expect(getByText("Pawsitive Training")).toBeTruthy();
  expect(getByText("Good Dog Co")).toBeTruthy();
  expect(getByText("Force-free methods")).toBeTruthy();
});

test("shows the empty state when no trainers exist (no fakes)", () => {
  mockDiscover = { data: [], isLoading: false, isError: false, refetch: jest.fn() };
  const { getByText } = render(<TrainingServiceScreen />);
  expect(getByText("No trainers available yet")).toBeTruthy();
});

test("tapping a card navigates to the provider detail with slug + capability=trainer", () => {
  mockDiscover = {
    data: [{ id: 1, slug: "pawsitive", name: "Pawsitive Training" }],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  };
  const { getByText } = render(<TrainingServiceScreen />);

  fireEvent.press(getByText("Pawsitive Training"));

  expect(mockPush).toHaveBeenCalledWith({
    pathname: "/service/provider",
    params: { slug: "pawsitive", capability: "trainer" },
  });
});

test("the pet's program progress (trainer notes + video lessons) surfaces for the owner", () => {
  mockDiscover = { data: [], isLoading: false, isError: false, refetch: jest.fn() };
  mockPrograms = {
    data: [
      {
        id: 9,
        status: "active",
        title: "Puppy Foundations",
        provider_name: "Pawsitive Training",
        total_sessions: 6,
        video_lesson_urls: ["lesson1.mp4"],
        progress: [
          {
            id: 1,
            status: "completed",
            session_title: "Week 1 — Sit & Stay",
            progress_note: "Rex nailed it",
            video_lesson_urls: [],
          },
        ],
      },
    ],
  };
  const { getByText } = render(<TrainingServiceScreen />);
  expect(getByText("YOUR TRAINING")).toBeTruthy();
  expect(getByText("Puppy Foundations")).toBeTruthy();
  expect(getByText("Rex nailed it")).toBeTruthy();
  expect(getByText("1 of 6 sessions completed")).toBeTruthy();
});

// Night run 2 R2-G-15: a group class is a date, but the picker showed only its title + seats.
test("the group-class picker shows each class's date and time", () => {
  const { formatLocalDateTime } = require("@/utils/localeDateTime");
  const at = "2030-05-10T21:30:00Z";
  mockDiscover = {
    data: [{ id: 1, slug: "pawsitive", name: "Pawsitive Training" }],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  };
  mockClasses = {
    data: [
      { id: 31, title: "Puppy social", scheduled_at: at, capacity: 8, attendee_count: 3 },
      { id: 32, title: "No date yet", scheduled_at: null, capacity: null, attendee_count: 0 },
    ],
  };
  const { getAllByText, getByText, getByTestId, queryByTestId } = render(<TrainingServiceScreen />);
  fireEvent.press(getAllByText("Book training")[0]);
  fireEvent.press(getByText("Group class"));
  expect(getByTestId("class-when-31").props.children).toBe(formatLocalDateTime(at));
  expect(queryByTestId("class-when-32")).toBeNull();
  expect(getByTestId("class-31").props.accessibilityState).toMatchObject({ selected: false });
  mockClasses = { data: [] };
});

// Sweep round 2 (dupes): `disabled` follows isPending, which turns true a render after the first tap, so a quick
// double tap sent the request twice. The handler now runs through useSingleFlight.
test("two quick taps on Confirm booking enroll ONCE", () => {
  mockEnroll.mockImplementation(() => new Promise(() => {})); // still in flight
  mockDiscover = {
    data: [{ id: 1, slug: "pawsitive", name: "Pawsitive Training" }],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  };
  const { getAllByText, getByText } = render(<TrainingServiceScreen />);
  fireEvent.press(getAllByText("Book training")[0]);
  const confirm = getByText("Confirm booking");
  fireEvent.press(confirm);
  fireEvent.press(confirm);
  expect(mockEnroll).toHaveBeenCalledTimes(1);
});
