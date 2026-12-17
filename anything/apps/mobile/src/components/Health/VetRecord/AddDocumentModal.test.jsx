// Ticket 2.41 + AI-2 (night-run 2026-08-18d) — owner adds a Vet Record document: pick a photo +
// name → upload → POST /api/vet-record/documents → refetch → THEN read it (AI-1 /extract) and, per
// outcome, show "Reading…", a dormant/empty status, or the review sheet. Native deps are mocked;
// the review sheet is stubbed so this file focuses on the upload + extract-routing behavior.
// Reading needs the person's permission (utils/aiDocConsent): the first block below runs as someone
// who already allowed it; the "permission gate" block covers never asked / Not now / switched off.

import React from "react";
import { render, fireEvent, waitFor, act } from "@testing-library/react-native";

const mockUpload = jest.fn();
const mockLaunch = jest.fn();
const mockCamera = jest.fn();
const mockPickFile = jest.fn();
const mockInvalidate = jest.fn();
jest.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }));

let mockUserId;
jest.mock("@/utils/auth/store", () => ({
  useAuthStore: (selector) => selector({ auth: { user: { id: mockUserId } } }),
}));
jest.mock("@/constants/legal", () => ({
  PRIVACY_POLICY_URL: "https://www.pawpi.info/privacy",
}));
const mockResolveMedia = jest.fn((value) => Promise.resolve(value));
jest.mock("@/utils/privateMedia", () => ({
  resolvePrivateMediaUrl: (...args) => mockResolveMedia(...args),
}));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
// Resolve dotted i18n keys against the real English resources so assertions read English.
jest.mock("react-i18next", () => {
  const en = require("@/i18n/locales/en.json");
  const resolve = (key) =>
    key.split(".").reduce((o, k) => (o == null ? o : o[k]), en);
  return {
    useTranslation: () => ({
      t: (key) => {
        const v = resolve(key);
        return typeof v === "string" ? v : key;
      },
    }),
  };
});
jest.mock("lucide-react-native", () =>
  new Proxy({}, { get: () => () => null }),
);
const mockPerms = { library: { granted: true }, camera: { granted: true } };
jest.mock("expo-image-picker", () => ({
  MediaTypeOptions: { Images: "Images" },
  requestMediaLibraryPermissionsAsync: () => Promise.resolve(mockPerms.library),
  requestCameraPermissionsAsync: () => Promise.resolve(mockPerms.camera),
  launchImageLibraryAsync: (...args) => mockLaunch(...args),
  launchCameraAsync: (...args) => mockCamera(...args),
}));
jest.mock("expo-document-picker", () => ({
  getDocumentAsync: (...args) => mockPickFile(...args),
}));
const mockResolveSize = jest.fn();
jest.mock("@/utils/downscaleImageAsset", () => ({
  DOCUMENT_UPLOAD_OPTIONS: { maxEdge: 2200, quality: 0.8 },
  resolveImageSize: (...args) => mockResolveSize(...args),
}));
jest.mock("@/utils/useUpload", () => ({
  useUpload: () => [mockUpload, { loading: false }],
}));
jest.mock("@/components/DateField", () => () => null);
jest.mock("@/components/KeyboardAwareScrollView", () => {
  const { ScrollView } = require("react-native");
  return (props) => <ScrollView {...props} />;
});
jest.mock("@/utils/dateUtils", () => ({
  getLocalPostDateString: () => "2026-06-18",
}));
// Stub the review sheet — its own behavior is covered in ReviewProposalModal.test.jsx.
jest.mock("./ReviewProposalModal", () => {
  const { Text } = require("react-native");
  return {
    ReviewProposalModal: ({ visible }) =>
      visible ? <Text testID="review-open">review</Text> : null,
  };
});

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Linking } from "react-native";
import { AddDocumentModal } from "./AddDocumentModal";
import { aiDocConsentKey, getAiDocConsent, setAiDocConsent } from "@/utils/aiDocConsent";
import { DOCUMENT_UPLOAD_OPTIONS } from "@/utils/downscaleImageAsset";

// Route the two fetches by URL; the extract response is set per-test.
let extractResponse;
const wireFetch = () => {
  global.fetch = jest.fn((url) => {
    if (url === "/api/vet-record/documents/extract") return extractResponse;
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
  });
};

// Fill the form and save, picking the paperwork via the given source button (default: library
// photo). `pickResult` overrides what that picker resolves with.
async function fillAndSave({
  source = "doc-choose-photo",
  mock = mockLaunch,
  pickResult = { canceled: false, assets: [{ uri: "file:///paper.jpg" }] },
} = {}) {
  mock.mockResolvedValue(pickResult);
  mockUpload.mockResolvedValue({ url: "https://cdn/paper.jpg" });
  const onSaved = jest.fn();
  const onClose = jest.fn();
  const utils = render(
    <AddDocumentModal visible petId={3} onClose={onClose} onSaved={onSaved} />,
  );
  fireEvent.changeText(
    utils.getByPlaceholderText("e.g. Rabies certificate"),
    "Labwork",
  );
  await waitFor(() => fireEvent.press(utils.getByTestId(source)));
  fireEvent.press(utils.getByText("Save document"));
  return { ...utils, onSaved, onClose };
}

beforeEach(async () => {
  mockUserId = 7;
  await AsyncStorage.clear();
  await AsyncStorage.setItem(aiDocConsentKey(7), "granted");
  mockResolveMedia.mockClear();
  mockUpload.mockReset();
  mockLaunch.mockReset();
  mockCamera.mockReset();
  mockPickFile.mockReset();
  mockResolveSize.mockReset();
  mockResolveSize.mockResolvedValue({});
  extractResponse = Promise.resolve({ status: 503, ok: false });
  wireFetch();
});

test("renders the add-document form", () => {
  render(
    <AddDocumentModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />,
  );
});

test("uploads + POSTs the document with the owner fields, then refetches", async () => {
  const { onSaved } = await fillAndSave();
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(mockUpload).toHaveBeenCalled();
  const docCall = global.fetch.mock.calls.find(
    (c) => c[0] === "/api/vet-record/documents",
  );
  expect(docCall).toBeTruthy();
  const body = JSON.parse(docCall[1].body);
  expect(body).toMatchObject({
    petId: 3,
    name: "Labwork",
    fileUrl: "https://cdn/paper.jpg",
    documentDate: "2026-06-18",
    category: "vaccine",
  });
  // Then it calls the extract route with the stored file URL.
  await waitFor(() =>
    expect(
      global.fetch.mock.calls.some(
        (c) => c[0] === "/api/vet-record/documents/extract",
      ),
    ).toBe(true),
  );
});

test("dormant extract (503) → honest 'not switched on yet' status", async () => {
  extractResponse = Promise.resolve({ status: 503, ok: false });
  const { getByText } = await fillAndSave();
  await waitFor(() => expect(getByText("Saved to Documents")).toBeTruthy());
});

test("empty proposal → 'we saved your file' status", async () => {
  extractResponse = Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ proposal: { docType: "other", records: {} } }),
  });
  const { getByText } = await fillAndSave();
  await waitFor(() => expect(getByText("File saved")).toBeTruthy());
});

test("a proposal with records → opens the review sheet and dismisses this sheet", async () => {
  extractResponse = Promise.resolve({
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        proposal: {
          docType: "vaccination_card",
          records: { vaccinations: [{ name: "Rabies" }] },
        },
      }),
  });
  const { getByTestId, onClose } = await fillAndSave();
  await waitFor(() => expect(getByTestId("review-open")).toBeTruthy());
  expect(onClose).toHaveBeenCalled();
});

test("picking a PDF uploads + reads it as application/pdf (not a fake jpg)", async () => {
  const { onSaved } = await fillAndSave({
    source: "doc-choose-file",
    mock: mockPickFile,
    pickResult: {
      canceled: false,
      assets: [
        { uri: "file:///rabies.pdf", name: "rabies.pdf", mimeType: "application/pdf" },
      ],
    },
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());

  // The upload keeps the real PDF name + mimeType.
  const asset = mockUpload.mock.calls[0][0].reactNativeAsset;
  expect(asset).toMatchObject({
    uri: "file:///rabies.pdf",
    name: "rabies.pdf",
    mimeType: "application/pdf",
  });

  // The extract call receives mimeType application/pdf so the AI reads it as a PDF.
  await waitFor(() =>
    expect(
      global.fetch.mock.calls.some(
        (c) => c[0] === "/api/vet-record/documents/extract",
      ),
    ).toBe(true),
  );
  const extractCall = global.fetch.mock.calls.find(
    (c) => c[0] === "/api/vet-record/documents/extract",
  );
  expect(JSON.parse(extractCall[1].body)).toMatchObject({
    mimeType: "application/pdf",
    filename: "rabies.pdf",
  });
});

test("taking a photo with the camera fills the paperwork", async () => {
  const { onSaved } = await fillAndSave({
    source: "doc-take-photo",
    mock: mockCamera,
    pickResult: {
      canceled: false,
      assets: [{ uri: "file:///snap.jpg", mimeType: "image/jpeg" }],
    },
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(mockCamera).toHaveBeenCalled();
  expect(mockUpload.mock.calls[0][0].reactNativeAsset.uri).toBe("file:///snap.jpg");
});

test("a big library photo is handed to the upload with its pixel size + the document downscale", async () => {
  const { onSaved } = await fillAndSave({
    pickResult: {
      canceled: false,
      assets: [{ uri: "file:///big.jpg", mimeType: "image/jpeg", width: 4032, height: 3024 }],
    },
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());

  const call = mockUpload.mock.calls[0][0];
  expect(call.reactNativeAsset).toMatchObject({ uri: "file:///big.jpg", width: 4032, height: 3024 });
  expect(call.downscale).toEqual(DOCUMENT_UPLOAD_OPTIONS);
  expect(call).toMatchObject({ visibility: "private", petId: 3 });
});

test("an image picked as a file (no size from the picker) has its size resolved so it is still downscaled", async () => {
  mockResolveSize.mockResolvedValue({ width: 4032, height: 3024 });
  const { onSaved } = await fillAndSave({
    source: "doc-choose-file",
    mock: mockPickFile,
    pickResult: {
      canceled: false,
      assets: [{ uri: "file:///scan.jpg", name: "scan.jpg", mimeType: "image/jpeg" }],
    },
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());

  expect(mockResolveSize).toHaveBeenCalledWith("file:///scan.jpg");
  expect(mockUpload.mock.calls[0][0].reactNativeAsset).toMatchObject({ width: 4032, height: 3024 });
});

test("a PDF is never size-resolved", async () => {
  const { onSaved } = await fillAndSave({
    source: "doc-choose-file",
    mock: mockPickFile,
    pickResult: {
      canceled: false,
      assets: [{ uri: "file:///r.pdf", name: "r.pdf", mimeType: "application/pdf" }],
    },
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(mockResolveSize).not.toHaveBeenCalled();
});

test("if saving the document row fails, a retry reuses the stored file instead of uploading a second copy", async () => {
  const Alert = require("react-native").Alert;
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  let docCalls = 0;
  global.fetch = jest.fn((url) => {
    if (url === "/api/vet-record/documents") {
      docCalls += 1;
      return docCalls === 1
        ? Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) })
        : Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    }
    return extractResponse;
  });
  const { onSaved, getByText } = await fillAndSave();
  await waitFor(() => expect(Alert.alert).toHaveBeenCalled()); // first attempt fails visibly
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(onSaved).not.toHaveBeenCalled();

  fireEvent.press(getByText("Save document"));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(mockUpload).toHaveBeenCalledTimes(1); // no second upload
  expect(docCalls).toBe(2);
});

describe("permission gate before a document is sent to Anthropic", () => {
  const extractCalls = () =>
    global.fetch.mock.calls.filter((c) => c[0] === "/api/vet-record/documents/extract");

  beforeEach(async () => {
    await AsyncStorage.clear(); // never asked
  });

  test("never asked: the file is saved, the permission screen shows, nothing is sent", async () => {
    const utils = await fillAndSave();
    await waitFor(() => expect(utils.getByText("Let PawPi read your documents?")).toBeTruthy());
    expect(utils.getByText(/sent to Anthropic/)).toBeTruthy();
    expect(utils.getByText(/change this anytime in Settings/)).toBeTruthy();
    expect(utils.onSaved).toHaveBeenCalled();
    expect(
      global.fetch.mock.calls.some((c) => c[0] === "/api/vet-record/documents"),
    ).toBe(true);
    expect(extractCalls()).toHaveLength(0);
    expect(mockResolveMedia).not.toHaveBeenCalled(); // not even a signed link is made
    expect(await getAiDocConsent(7)).toBeNull();
  });

  test("Allow: remembers it for this user and reads with aiConsent: true", async () => {
    const utils = await fillAndSave();
    await waitFor(() => utils.getByTestId("ai-doc-consent-allow"));
    fireEvent.press(utils.getByTestId("ai-doc-consent-allow"));
    await waitFor(() => expect(extractCalls()).toHaveLength(1));
    expect(JSON.parse(extractCalls()[0][1].body)).toMatchObject({
      petId: 3,
      url: "https://cdn/paper.jpg",
      aiConsent: true,
    });
    expect(await getAiDocConsent(7)).toBe("granted");
    expect(await getAiDocConsent(8)).toBeNull();
  });

  test("Not now: nothing is sent, the screen says it was not read, and the choice is remembered", async () => {
    const utils = await fillAndSave();
    await waitFor(() => utils.getByTestId("ai-doc-consent-not-now"));
    fireEvent.press(utils.getByTestId("ai-doc-consent-not-now"));
    await waitFor(() => expect(utils.getByText(/PawPi didn't read this file/)).toBeTruthy());
    await waitFor(async () => expect(await getAiDocConsent(7)).toBe("denied"));
    expect(extractCalls()).toHaveLength(0);
    expect(mockResolveMedia).not.toHaveBeenCalled();
    fireEvent.press(utils.getByTestId("doc-status-done"));
    expect(utils.onClose).toHaveBeenCalled();
  });

  test("switched off earlier: saved without asking again and without sending", async () => {
    await setAiDocConsent(7, false);
    const utils = await fillAndSave();
    await waitFor(() => expect(utils.getByText(/PawPi didn't read this file/)).toBeTruthy());
    expect(utils.queryByTestId("ai-doc-consent")).toBeNull();
    expect(utils.onSaved).toHaveBeenCalled();
    expect(extractCalls()).toHaveLength(0);
  });

  test("another user's permission on this phone does not count", async () => {
    await setAiDocConsent(8, true);
    const utils = await fillAndSave();
    await waitFor(() => expect(utils.getByTestId("ai-doc-consent")).toBeTruthy());
    expect(extractCalls()).toHaveLength(0);
  });

  test("closing the permission screen is not permission", async () => {
    const utils = await fillAndSave();
    await waitFor(() => utils.getByTestId("ai-doc-consent"));
    fireEvent.press(utils.getByLabelText("Close"));
    expect(utils.onClose).toHaveBeenCalled();
    expect(extractCalls()).toHaveLength(0);
    expect(await getAiDocConsent(7)).toBeNull();
  });

  test("closing the sheet while the save is still running sends nothing", async () => {
    await setAiDocConsent(7, true);
    let finishSave;
    global.fetch = jest.fn((url) => {
      if (url === "/api/vet-record/documents") {
        return new Promise((resolve) => {
          finishSave = resolve;
        });
      }
      return extractResponse;
    });
    const utils = await fillAndSave();
    await waitFor(() => expect(finishSave).toBeDefined());
    fireEvent.press(utils.getByLabelText("Close"));
    finishSave({ ok: true, json: () => Promise.resolve({}) });
    await waitFor(() => expect(utils.onSaved).toHaveBeenCalled());
    await new Promise((resolve) => setImmediate(resolve));
    expect(extractCalls()).toHaveLength(0);
  });

  test("the permission screen links to the Privacy Policy", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    const utils = await fillAndSave();
    await waitFor(() => utils.getByTestId("ai-doc-consent-privacy"));
    fireEvent.press(utils.getByTestId("ai-doc-consent-privacy"));
    expect(open).toHaveBeenCalledWith("https://www.pawpi.info/privacy");
    open.mockRestore();
  });
});

// Android dialogs show at most 3 buttons: the chooser keeps camera / library / file and is cancelable
// (Back or a tap outside), instead of a 4th "Cancel" button Android silently dropped.
test("Android: the file chooser has the 3 choices and can be cancelled with Back", () => {
  const { Platform, Alert } = require("react-native");
  const originalOS = Platform.OS;
  Platform.OS = "android";
  try {
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    Alert.alert.mockClear();
    const { getByTestId } = render(
      <AddDocumentModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />,
    );
    fireEvent.press(getByTestId("pick-document-photo"));
    const [, , buttons, options] = Alert.alert.mock.calls[0];
    expect(buttons).toHaveLength(3);
    expect(buttons.map((b) => b.text)).toEqual(["Take a photo", "Choose a photo", "Choose a file (PDF or image)"]);
    expect(options).toEqual({ cancelable: true });
  } finally {
    Platform.OS = originalOS;
  }
});

// F-17 (Android QA): Back / the X on a form that already holds a picked file or a typed name used to
// drop it silently. Now it asks first; an untouched form closes at once.
describe("discard guard", () => {
  const { Alert, Modal } = require("react-native");
  beforeEach(() => {
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    Alert.alert.mockClear();
  });
  afterEach(() => Alert.alert.mockRestore());

  test("an untouched form closes on Back without asking", () => {
    const onClose = jest.fn();
    const utils = render(<AddDocumentModal visible petId={3} onClose={onClose} onSaved={jest.fn()} />);
    utils.UNSAFE_getAllByType(Modal)[0].props.onRequestClose();
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  test("a typed name asks before discarding; Discard closes", () => {
    const onClose = jest.fn();
    const utils = render(<AddDocumentModal visible petId={3} onClose={onClose} onSaved={jest.fn()} />);
    fireEvent.changeText(utils.getByPlaceholderText("e.g. Rabies certificate"), "Labwork");
    utils.UNSAFE_getAllByType(Modal)[0].props.onRequestClose();
    expect(onClose).not.toHaveBeenCalled();
    const [title, , buttons] = Alert.alert.mock.calls.at(-1);
    expect(title).toBe("Discard changes?");
    fireEvent.press(utils.getByTestId("add-document-close"));
    expect(onClose).not.toHaveBeenCalled();
    buttons.find((b) => b.style === "destructive").onPress();
    expect(onClose).toHaveBeenCalled();
  });
});

// Night run 2 (R2-E): two taps on Save in the same frame upload the file once.
test("a same-frame double tap on Save uploads once", async () => {
  mockLaunch.mockResolvedValue({ canceled: false, assets: [{ uri: "file:///paper.jpg" }] });
  mockUpload.mockReturnValue(new Promise(() => {}));
  const utils = render(<AddDocumentModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />);
  fireEvent.changeText(utils.getByPlaceholderText("e.g. Rabies certificate"), "Labwork");
  await waitFor(() => fireEvent.press(utils.getByTestId("doc-choose-photo")));
  await waitFor(() => expect(utils.getByText("Save document")).toBeTruthy());
  const save = utils.UNSAFE_root.findAll(
    (n) => n.props.testID === "doc-save" && typeof n.props.onPress === "function",
  )[0];
  await act(async () => {
    save.props.onPress();
    save.props.onPress();
  });
  expect(mockUpload).toHaveBeenCalledTimes(1);
});

// ── Night 7: R6-3-06 (file over the 25 MB cap) ──
describe("night 7 size guard", () => {
  const { Alert } = require("react-native");
  let alertSpy;
  beforeEach(() => {
    wireFetch();
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => alertSpy.mockRestore());

  test("a picked file over 25 MB passes its size to the upload and says it is too big", async () => {
    mockPickFile.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///scan.pdf", name: "scan.pdf", mimeType: "application/pdf", size: 40 * 1024 * 1024 }],
    });
    mockUpload.mockResolvedValue({ error: "Upload failed: File too large.", tooLarge: true });
    const utils = render(<AddDocumentModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.changeText(utils.getByPlaceholderText("e.g. Rabies certificate"), "Scan");
    await waitFor(() => fireEvent.press(utils.getByTestId("doc-choose-file")));
    fireEvent.press(utils.getByText("Save document"));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(mockUpload.mock.calls[0][0].reactNativeAsset.size).toBe(40 * 1024 * 1024);
    expect(alertSpy.mock.calls[0][1]).toBe("That file is over 10 MB. Choose a smaller one or take a photo of it.");
  });
});

// A PDF the server refuses for safety (locked, or with scripts / attached files) says why and suggests a photo.
describe("refused PDF", () => {
  const { Alert } = require("react-native");
  let alertSpy;
  beforeEach(() => {
    wireFetch();
    alertSpy = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  });
  afterEach(() => alertSpy.mockRestore());

  test.each([
    ["pdf_locked", "This PDF is password-protected, so PawPi can't check it. Take a photo of it instead."],
    ["pdf_active_content", "For your safety, PawPi doesn't take PDFs with scripts or attached files. Take a photo of it instead."],
  ])("%s → its own message", async (code, message) => {
    mockPickFile.mockResolvedValue({
      canceled: false,
      assets: [{ uri: "file:///lab.pdf", name: "lab.pdf", mimeType: "application/pdf", size: 200 * 1024 }],
    });
    mockUpload.mockResolvedValue({ error: `Upload failed: ${code}`, code });
    const utils = render(<AddDocumentModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.changeText(utils.getByPlaceholderText("e.g. Rabies certificate"), "Lab");
    await waitFor(() => fireEvent.press(utils.getByTestId("doc-choose-file")));
    fireEvent.press(utils.getByText("Save document"));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    expect(alertSpy.mock.calls[0][1]).toBe(message);
  });
});

// Camera / photos refused for good (Android "don't ask again", iOS after one refusal): the system prompt never shows
// again, so an OK-only alert left the vet-record "Take a photo" / "Choose a photo" dead on every tap. It now offers
// the phone's settings; while the prompt can still be shown, the plain explanation stays (the next tap asks again).
describe("permission refused", () => {
  const { Platform, Alert, Linking } = require("react-native");
  let originalOS;
  beforeEach(() => {
    originalOS = Platform.OS;
    Platform.OS = "android";
    jest.spyOn(Alert, "alert").mockImplementation(() => {});
    Alert.alert.mockClear();
  });
  afterEach(() => {
    Platform.OS = originalOS;
    Alert.alert.mockRestore();
    mockPerms.camera = { granted: true };
    mockPerms.library = { granted: true };
  });

  const choose = async (label) => {
    const utils = render(<AddDocumentModal visible petId={3} onClose={jest.fn()} onSaved={jest.fn()} />);
    fireEvent.press(utils.getByTestId("pick-document-photo"));
    const [, , choices] = Alert.alert.mock.calls[0];
    Alert.alert.mockClear();
    await act(async () => {
      await choices.find((b) => b.text === label).onPress();
    });
    return utils;
  };

  test("camera blocked: explains and Open settings opens the phone's settings", async () => {
    const openSettings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    mockPerms.camera = { granted: false, canAskAgain: false };
    await choose("Take a photo");
    expect(mockCamera).not.toHaveBeenCalled();
    const [title, , buttons] = Alert.alert.mock.calls[0];
    expect(title).toBe("Camera access needed");
    const settings = buttons.find((b) => b.text === "Open settings");
    settings.onPress();
    expect(openSettings).toHaveBeenCalled();
    openSettings.mockRestore();
  });

  test("photos blocked: explains with Open settings", async () => {
    mockPerms.library = { granted: false, canAskAgain: false };
    await choose("Choose a photo");
    expect(mockLaunch).not.toHaveBeenCalled();
    const [title, , buttons] = Alert.alert.mock.calls[0];
    expect(title).toBe("Permission needed");
    expect(buttons.map((b) => b.text)).toContain("Open settings");
  });

  test("camera refused but askable again: plain explanation, no settings detour", async () => {
    mockPerms.camera = { granted: false, canAskAgain: true };
    await choose("Take a photo");
    expect(Alert.alert.mock.calls[0][0]).toBe("Camera access needed");
    expect(Alert.alert.mock.calls[0][2]).toBeUndefined();
  });
});
