// The record inbox (0220): what has been read and nobody has checked yet. An empty inbox renders NOTHING (the screen
// never grows a permanent empty box), a waiting row opens the SAME review sheet, and answering it takes the row out
// of the list. Native deps + react-query are mocked so the test is fast and deterministic.

import React from "react";
import { Alert } from "react-native";
import { render, fireEvent, waitFor } from "@testing-library/react-native";

const mockInvalidate = jest.fn();

jest.mock("react-i18next", () => {
  const en = require("@/i18n/locales/en.json");
  const resolve = (key) => key.split(".").reduce((o, k) => (o == null ? o : o[k]), en);
  return {
    useTranslation: () => ({
      t: (key, opts) => {
        let value = resolve(key);
        if (typeof value !== "string" && opts && typeof opts.count === "number") {
          value = resolve(`${key}_${opts.count === 1 ? "one" : "other"}`);
        }
        if (typeof value !== "string") return key;
        return value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(opts?.[name] ?? ""));
      },
    }),
  };
});
jest.mock("lucide-react-native", () => new Proxy({}, { get: () => () => null }));

let mockQueryResult = { data: { imports: [] } };
jest.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mockInvalidate }),
  useQuery: () => mockQueryResult,
}));
jest.mock("@/components/ui", () => {
  const { TouchableOpacity } = require("react-native");
  return { PressableScale: (props) => <TouchableOpacity {...props} /> };
});
jest.mock("@/utils/auth/store", () => ({ useAuthStore: (selector) => selector({ auth: { user: { id: 7 } } }) }));
const mockGetConsent = jest.fn();
const mockSetConsent = jest.fn(async () => {});
jest.mock("@/utils/aiDocConsent", () => ({
  getAiDocConsent: (...a) => mockGetConsent(...a),
  setAiDocConsent: (...a) => mockSetConsent(...a),
}));
jest.mock("./AiDocConsentScreen", () => ({
  AiDocConsentScreen: ({ onAllow, onNotNow }) => {
    const { Text } = require("react-native");
    return (
      <>
        <Text testID="consent-allow" onPress={onAllow}>allow</Text>
        <Text testID="consent-not-now" onPress={onNotNow}>not now</Text>
      </>
    );
  },
}));

const mockReview = jest.fn();
jest.mock("./ReviewProposalModal", () => ({
  ReviewProposalModal: (props) => {
    mockReview(props);
    return null;
  },
}));

import { RecordInboxCard } from "./RecordInboxCard";

const ROW = { id: 11, pet_id: 3, source: "upload", filename: "Rabies 2024.pdf", record_count: 2, status: "review" };

beforeEach(() => {
  mockInvalidate.mockReset();
  mockReview.mockReset();
  mockSetConsent.mockClear();
  mockGetConsent.mockReset().mockResolvedValue("granted");
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockQueryResult = { data: { imports: [ROW] } };
  global.fetch = jest.fn((url) =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ import: { ...ROW, proposal: { docType: "vaccination_card", records: {} } } }),
      _url: url,
    }),
  );
});

test("nothing is waiting: the card is not rendered at all", () => {
  mockQueryResult = { data: { imports: [] } };
  const { queryByTestId } = render(<RecordInboxCard petId={3} />);
  expect(queryByTestId("record-inbox")).toBeNull();
});

test("a document read for another dog is not shown here", () => {
  mockQueryResult = { data: { imports: [{ ...ROW, pet_id: 99 }] } };
  const { queryByTestId } = render(<RecordInboxCard petId={3} />);
  expect(queryByTestId("record-inbox")).toBeNull();
});

test("mail we could not match to a dog still shows up", () => {
  mockQueryResult = { data: { imports: [{ ...ROW, pet_id: null, source: "email" }] } };
  const { getByTestId } = render(<RecordInboxCard petId={3} />);
  expect(getByTestId("record-inbox")).toBeTruthy();
});

test("lists what is waiting, by the file's own name and how much was found", () => {
  const { getByText } = render(<RecordInboxCard petId={3} />);
  expect(getByText("1 document ready to check")).toBeTruthy();
  expect(getByText("Rabies 2024.pdf")).toBeTruthy();
  expect(getByText("2 records found")).toBeTruthy();
});

test("tapping a row opens the review sheet on that stored proposal", async () => {
  const { getByTestId } = render(<RecordInboxCard petId={3} />);
  fireEvent.press(getByTestId("record-inbox-row-11"));

  await waitFor(() => expect(mockReview).toHaveBeenCalled());
  expect(global.fetch).toHaveBeenCalledWith("/api/vet-record/imports/11");
  const props = mockReview.mock.calls.at(-1)[0];
  expect(props.petId).toBe(3);
  expect(props.proposal).toEqual({ docType: "vaccination_card", records: {} });
});

test("once the owner has added what they wanted, the row leaves the list", async () => {
  const onApplied = jest.fn();
  const { getByTestId } = render(<RecordInboxCard petId={3} onApplied={onApplied} />);
  fireEvent.press(getByTestId("record-inbox-row-11"));
  await waitFor(() => expect(mockReview).toHaveBeenCalled());

  await mockReview.mock.calls.at(-1)[0].onApplied();

  expect(global.fetch).toHaveBeenCalledWith(
    "/api/vet-record/imports/11",
    expect.objectContaining({ method: "PATCH", body: JSON.stringify({ status: "applied" }) }),
  );
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["vet-record-imports"] });
  expect(onApplied).toHaveBeenCalled();
});

test("closing the sheet without adding anything leaves the row waiting", async () => {
  const { getByTestId } = render(<RecordInboxCard petId={3} />);
  fireEvent.press(getByTestId("record-inbox-row-11"));
  await waitFor(() => expect(mockReview).toHaveBeenCalled());

  await mockReview.mock.calls.at(-1)[0].onClose();

  const patches = global.fetch.mock.calls.filter((c) => c[1]?.method === "PATCH");
  expect(patches).toHaveLength(0);
});

describe("a document that arrived by mail and has not been read yet", () => {
  const PENDING = { ...ROW, id: 12, status: "pending", source: "email", record_count: 0, source_detail: "vet@clinic.example" };

  beforeEach(() => {
    mockQueryResult = { data: { imports: [PENDING] } };
  });

  test("says so instead of claiming a count it does not have", () => {
    const { getByText } = render(<RecordInboxCard petId={3} />);
    expect(getByText("Arrived by email — open to have it read")).toBeTruthy();
  });

  test("opening it has it read first, then shows what was read", async () => {
    global.fetch = jest.fn((url, init) => {
      if (String(url).endsWith("/read")) {
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ import: { id: 12, status: "review", record_count: 2 } }) });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ import: { ...PENDING, proposal: { docType: "lab_report", records: {} } } }),
      });
    });

    const { getByTestId } = render(<RecordInboxCard petId={3} />);
    fireEvent.press(getByTestId("record-inbox-row-12"));

    await waitFor(() => expect(mockReview).toHaveBeenCalled());
    const read = global.fetch.mock.calls.find((c) => String(c[0]).endsWith("/read"));
    expect(read[1]).toMatchObject({ method: "POST", body: JSON.stringify({ aiConsent: true }) });
  });

  test("never read without this person's answer: the permission screen comes first", async () => {
    mockGetConsent.mockResolvedValue(null);
    const { getByTestId } = render(<RecordInboxCard petId={3} />);
    fireEvent.press(getByTestId("record-inbox-row-12"));

    await waitFor(() => expect(getByTestId("consent-allow")).toBeTruthy());
    expect(global.fetch).not.toHaveBeenCalled();

    fireEvent.press(getByTestId("consent-allow"));
    await waitFor(() => expect(global.fetch.mock.calls.some((c) => String(c[0]).endsWith("/read"))).toBe(true));
    expect(mockSetConsent).toHaveBeenCalledWith(7, true);
  });

  test("reading switched off: the file stays as it is and nothing is sent", async () => {
    mockGetConsent.mockResolvedValue("denied");
    const { getByTestId } = render(<RecordInboxCard petId={3} />);
    fireEvent.press(getByTestId("record-inbox-row-12"));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockReview).not.toHaveBeenCalled();
  });

  test("a document that said nothing usable is reported, and no empty sheet is opened", async () => {
    global.fetch = jest.fn((url) =>
      String(url).endsWith("/read")
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ import: { id: 12, status: "empty", record_count: 0 } }) })
        : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ import: PENDING }) }),
    );
    const { getByTestId } = render(<RecordInboxCard petId={3} />);
    fireEvent.press(getByTestId("record-inbox-row-12"));

    await waitFor(() => expect(Alert.alert).toHaveBeenCalled());
    expect(mockReview).not.toHaveBeenCalled();
  });
});
