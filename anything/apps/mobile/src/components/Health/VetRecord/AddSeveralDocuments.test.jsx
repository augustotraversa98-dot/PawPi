// "Add several" (0220): a stack of old paperwork in one go. What this pins down is the friction promise — the button
// opens the picker and asks NOTHING per file (no name, no category, no date), every file keeps its own name, each one
// is stored and saved before it is read, and the AI permission is asked once for the whole stack, never per file.

import React from "react";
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
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));
jest.mock("@/components/ui", () => {
  const { TouchableOpacity } = require("react-native");
  return { PressableScale: (props) => <TouchableOpacity {...props} /> };
});

const mockGetDocument = jest.fn();
jest.mock("expo-document-picker", () => ({ getDocumentAsync: (...a) => mockGetDocument(...a) }));

const mockUpload = jest.fn();
jest.mock("@/utils/useUpload", () => ({ useUpload: () => [mockUpload, { loading: false }] }));
jest.mock("@/utils/downscaleImageAsset", () => ({
  DOCUMENT_UPLOAD_OPTIONS: {},
  resolveImageSize: jest.fn(async () => ({ width: 100, height: 100 })),
}));
jest.mock("@/utils/privateMedia", () => ({ resolvePrivateMediaUrl: jest.fn(async (k) => `https://signed/${k}`) }));
jest.mock("@/utils/dateUtils", () => ({ getLocalPostDateString: () => "2026-12-17" }));
jest.mock("@/utils/withFriendlyError", () => ({ withFriendlyError: (fn) => fn }));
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
        <Text testID="consent-allow" onPress={onAllow}>
          allow
        </Text>
        <Text testID="consent-not-now" onPress={onNotNow}>
          not now
        </Text>
      </>
    );
  },
}));

import { AddSeveralDocuments, documentNameFrom } from "./AddSeveralDocuments";

const FILES = [
  { uri: "file:///a.pdf", name: "Rabies 2024.pdf", mimeType: "application/pdf", size: 1000 },
  { uri: "file:///b.jpg", name: "Lab sheet.jpg", mimeType: "image/jpeg", size: 2000 },
];

const calls = (path, method) =>
  global.fetch.mock.calls.filter((c) => c[0] === path && (!method || c[1]?.method === method));

beforeEach(() => {
  mockInvalidate.mockReset();
  mockSetConsent.mockClear();
  mockGetConsent.mockReset().mockResolvedValue("granted");
  mockGetDocument.mockReset().mockResolvedValue({ canceled: false, assets: FILES });
  mockUpload.mockReset().mockResolvedValue({ key: "pets/3/doc.pdf", mimeType: "application/pdf" });
  global.fetch = jest.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ document: { id: 5 } }) }));
});

describe("documentNameFrom", () => {
  it("is the file's own name without its extension", () => {
    expect(documentNameFrom("Rabies 2024.pdf")).toBe("Rabies 2024");
    expect(documentNameFrom("/tmp/x/Lab sheet.jpeg")).toBe("Lab sheet");
    expect(documentNameFrom("")).toBe("Document");
  });
});

test("the button opens the picker able to take several files, and asks nothing else", async () => {
  const { getByTestId } = render(<AddSeveralDocuments petId={3} />);
  fireEvent.press(getByTestId("add-several-documents"));

  await waitFor(() => expect(mockGetDocument).toHaveBeenCalled());
  expect(mockGetDocument).toHaveBeenCalledWith(expect.objectContaining({ multiple: true }));
});

test("every picked file is stored, saved under its own name, and parked to be read", async () => {
  const { getByTestId } = render(<AddSeveralDocuments petId={3} onSaved={jest.fn()} />);
  fireEvent.press(getByTestId("add-several-documents"));

  await waitFor(() => expect(calls("/api/vet-record/imports", "POST")).toHaveLength(2));
  expect(mockUpload).toHaveBeenCalledTimes(2);

  const saved = calls("/api/vet-record/documents", "POST").map((c) => JSON.parse(c[1].body));
  expect(saved.map((b) => b.name)).toEqual(["Rabies 2024", "Lab sheet"]);
  // The file is in Documents before anything is read, so a failed read can never lose it.
  expect(saved.every((b) => b.fileUrl === "pets/3/doc.pdf")).toBe(true);

  const parked = calls("/api/vet-record/imports", "POST").map((c) => JSON.parse(c[1].body));
  expect(parked[0]).toMatchObject({ petId: 3, documentId: 5, aiConsent: true, filename: "Rabies 2024.pdf" });
  expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ["vet-record-imports"] });
});

test("permission is asked once for the whole stack, and nothing is read before it is answered", async () => {
  mockGetConsent.mockResolvedValue(null);
  const { getByTestId } = render(<AddSeveralDocuments petId={3} />);
  fireEvent.press(getByTestId("add-several-documents"));

  await waitFor(() => expect(getByTestId("consent-allow")).toBeTruthy());
  expect(calls("/api/vet-record/imports", "POST")).toHaveLength(0);
  expect(mockGetConsent).toHaveBeenCalledTimes(1);

  fireEvent.press(getByTestId("consent-allow"));
  await waitFor(() => expect(calls("/api/vet-record/imports", "POST")).toHaveLength(2));
  expect(mockSetConsent).toHaveBeenCalledWith(7, true);
});

test("\"not now\": every file is still stored and saved, and none of them is read", async () => {
  mockGetConsent.mockResolvedValue(null);
  const { getByTestId } = render(<AddSeveralDocuments petId={3} />);
  fireEvent.press(getByTestId("add-several-documents"));

  await waitFor(() => expect(getByTestId("consent-not-now")).toBeTruthy());
  fireEvent.press(getByTestId("consent-not-now"));

  await waitFor(() => expect(calls("/api/vet-record/documents", "POST")).toHaveLength(2));
  expect(calls("/api/vet-record/imports", "POST")).toHaveLength(0);
  expect(mockSetConsent).toHaveBeenCalledWith(7, false);
});

test("reading is switched off for this person: the files are saved, nothing is sent to be read", async () => {
  mockGetConsent.mockResolvedValue("denied");
  const { getByTestId } = render(<AddSeveralDocuments petId={3} />);
  fireEvent.press(getByTestId("add-several-documents"));

  await waitFor(() => expect(calls("/api/vet-record/documents", "POST")).toHaveLength(2));
  expect(calls("/api/vet-record/imports", "POST")).toHaveLength(0);
});

test("a cancelled picker does nothing at all", async () => {
  mockGetDocument.mockResolvedValue({ canceled: true, assets: [] });
  const { getByTestId } = render(<AddSeveralDocuments petId={3} />);
  fireEvent.press(getByTestId("add-several-documents"));

  await waitFor(() => expect(mockGetDocument).toHaveBeenCalled());
  expect(mockUpload).not.toHaveBeenCalled();
  expect(global.fetch).not.toHaveBeenCalled();
});
