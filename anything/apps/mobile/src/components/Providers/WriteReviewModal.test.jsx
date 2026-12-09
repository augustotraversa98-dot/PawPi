// WriteReviewModal (ticket 2.2): the post-completed-appointment review surface.
//   - blocks submit with no rating (alerts, never posts);
//   - submits the chosen rating + body + petId to useWriteReview for the provider;
//   - owner_user_id is NEVER sent from the client (the server takes it from session).
// useWriteReview is mocked; the star picker is plain TouchableOpacity so we drive it.

import React from "react";
import { render, fireEvent, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

const mockMutate = jest.fn();
const mockUpdate = jest.fn();
let mockMine = { data: null, isLoading: false };

jest.mock("react-i18next", () =>
  require("@/i18n/testMock").makeReactI18nextMock(),
);

jest.mock("@/hooks/useProviders", () => ({
  useWriteReview: () => ({ mutate: mockMutate, isPending: false }),
  useUpdateReview: () => ({ mutate: mockUpdate, isPending: false }),
  useMyVisitReview: () => mockMine,
}));
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);

import WriteReviewModal from "./WriteReviewModal";

const baseProps = {
  visible: true,
  onClose: jest.fn(),
  providerId: 7,
  providerName: "Happy Paws",
  petId: 42,
};

beforeEach(() => {
  mockMutate.mockClear();
  mockUpdate.mockClear();
  mockMine = { data: null, isLoading: false };
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe("WriteReviewModal", () => {
  it("blocks submit when no rating is chosen", () => {
    const { getByText } = render(<WriteReviewModal {...baseProps} />);
    fireEvent.press(getByText("Submit review"));
    expect(Alert.alert).toHaveBeenCalled();
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("submits the chosen rating + petId for the provider; no owner_user_id from client", async () => {
    const { getByText, getByLabelText } = render(
      <WriteReviewModal {...baseProps} />,
    );
    fireEvent.press(getByLabelText("Rate 4 stars"));
    fireEvent.press(getByText("Submit review"));

    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
    const [payload] = mockMutate.mock.calls[0];
    expect(payload).toMatchObject({ providerId: 7, rating: 4, pet_id: 42 });
    expect(payload).not.toHaveProperty("owner_user_id");
  });
});

// F-17 discard guard (shared KeyboardSafeSheet isDirty): Back / X on a typed review asks first.
describe("WriteReviewModal discard guard", () => {
  const { Modal } = require("react-native");
  it("closes an untouched review at once", () => {
    const onClose = jest.fn();
    const s = render(<WriteReviewModal {...baseProps} onClose={onClose} />);
    s.UNSAFE_getByType(Modal).props.onRequestClose();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before discarding a typed review on Back and on the X", () => {
    const onClose = jest.fn();
    const s = render(<WriteReviewModal {...baseProps} onClose={onClose} />);
    fireEvent.changeText(s.UNSAFE_getByType(require("react-native").TextInput), "Great vet ".repeat(40));
    s.UNSAFE_getByType(Modal).props.onRequestClose();
    expect(onClose).not.toHaveBeenCalled();
    expect(Alert.alert.mock.calls.at(-1)[0]).toBe("Discard changes?");
    Alert.alert.mock.calls.at(-1)[2][0].onPress();
    fireEvent.press(s.getByTestId("write-review-close"));
    Alert.alert.mock.calls.at(-1)[2].find((b) => b.style === "destructive").onPress();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// One review per visit: a visit already reviewed opens on that review and saves changes to it.
describe("WriteReviewModal — a visit already reviewed", () => {
  it("shows the stars and words, and updates instead of adding another", async () => {
    mockMine = { data: { id: 77, rating: 3, body: "Bien" }, isLoading: false };
    const s = render(<WriteReviewModal {...baseProps} appointmentId={900} />);
    expect(s.getByText("Your review")).toBeTruthy();
    expect(s.getByTestId("write-review-already")).toBeTruthy();
    expect(s.getByDisplayValue("Bien")).toBeTruthy();
    fireEvent.press(s.getByLabelText("Rate 5 stars"));
    fireEvent.press(s.getByText("Update review"));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate.mock.calls[0][0]).toMatchObject({ providerId: 7, reviewId: 77, rating: 5, body: "Bien" });
    expect(mockMutate).not.toHaveBeenCalled();
  });

  it("a new review of a visit sends that visit's id", async () => {
    const s = render(<WriteReviewModal {...baseProps} appointmentId={900} />);
    fireEvent.press(s.getByLabelText("Rate 4 stars"));
    fireEvent.press(s.getByText("Submit review"));
    await waitFor(() => expect(mockMutate).toHaveBeenCalledTimes(1));
    expect(mockMutate.mock.calls[0][0]).toMatchObject({ rating: 4, appointment_id: 900 });
  });
});
