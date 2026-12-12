// useUpload wiring for the photo downscale (perf audit 2026-10-23, F4.2): a big camera photo is resized BEFORE it is
// appended to the multipart body; non-images and small images are sent as picked.
import { renderHook, act } from "@testing-library/react-native";

const mockManipulate = jest.fn();
jest.mock("expo-image-manipulator", () => ({
  manipulateAsync: (...args) => mockManipulate(...args),
  SaveFormat: { JPEG: "jpeg", PNG: "png" },
}));

import useUpload, { UPLOAD_TIMEOUT_MS } from "./useUpload";

let sentParts;
beforeEach(() => {
  jest.spyOn(console, "log").mockImplementation(() => {});
  mockManipulate.mockReset();
  sentParts = [];
  global.FormData = class {
    append(key, value) {
      sentParts.push([key, value]);
    }
  };
  global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ url: "https://cdn/x.jpg", mimeType: "image/jpeg" }) }));
});

async function upload(asset) {
  const { result } = renderHook(() => useUpload());
  let res;
  await act(async () => {
    res = await result.current[0]({ reactNativeAsset: asset });
  });
  return res;
}

test("a full-resolution camera photo is shrunk before it is uploaded", async () => {
  mockManipulate.mockResolvedValue({ uri: "file:///tmp/small.jpg", width: 1080, height: 1440 });
  const res = await upload({ uri: "file:///cam/big.jpg", name: "big.jpg", width: 3024, height: 4032, mimeType: "image/jpeg", type: "image" });

  expect(res.url).toBe("https://cdn/x.jpg");
  expect(mockManipulate).toHaveBeenCalledTimes(1);
  expect(sentParts[0][1]).toMatchObject({ uri: "file:///tmp/small.jpg", type: "image/jpeg" });
});

test("a PDF or an already-small image goes up exactly as picked", async () => {
  await upload({ uri: "file:///d.pdf", name: "d.pdf", mimeType: "application/pdf" });
  await upload({ uri: "file:///s.jpg", name: "s.jpg", width: 800, height: 600, mimeType: "image/jpeg", type: "image" });

  expect(mockManipulate).not.toHaveBeenCalled();
  expect(sentParts[0][1]).toMatchObject({ uri: "file:///d.pdf", type: "application/pdf" });
  expect(sentParts[1][1]).toMatchObject({ uri: "file:///s.jpg" });
});

// R6-3-01: the trackers, the dog avatar and provider chat pass only { uri, name, mimeType } (no width/height), so the
// downscale above never ran for them and a 12 MP photo went up whole. The size is now read from the file first.
describe("an asset without width/height (most callers)", () => {
  const { Image } = require("react-native");
  let getSizeSpy;
  afterEach(() => getSizeSpy?.mockRestore());

  test("a big camera photo is still shrunk: its size is read from the file", async () => {
    getSizeSpy = jest.spyOn(Image, "getSize").mockImplementation((_uri, ok) => ok(3024, 4032));
    mockManipulate.mockResolvedValue({ uri: "file:///tmp/small.jpg", width: 1080, height: 1440 });
    await upload({ uri: "file:///cam/vomit.jpg", name: "vomit_1.jpg", mimeType: "image/jpeg" });

    expect(getSizeSpy).toHaveBeenCalledWith("file:///cam/vomit.jpg", expect.any(Function), expect.any(Function));
    expect(mockManipulate).toHaveBeenCalledWith("file:///cam/vomit.jpg", [{ resize: { height: 1440 } }], expect.any(Object));
    expect(sentParts[0][1]).toMatchObject({ uri: "file:///tmp/small.jpg", type: "image/jpeg" });
  });

  test("a size that cannot be read leaves the photo exactly as picked", async () => {
    getSizeSpy = jest.spyOn(Image, "getSize").mockImplementation((_uri, _ok, fail) => fail(new Error("no")));
    await upload({ uri: "file:///cam/p.jpg", name: "p.jpg", mimeType: "image/jpeg" });

    expect(mockManipulate).not.toHaveBeenCalled();
    expect(sentParts[0][1]).toMatchObject({ uri: "file:///cam/p.jpg" });
  });

  test("a PDF or a video is never probed", async () => {
    getSizeSpy = jest.spyOn(Image, "getSize");
    await upload({ uri: "file:///d.pdf", name: "d.pdf", mimeType: "application/pdf" });
    await upload({ uri: "file:///v.mp4", name: "v.mp4", mimeType: "video/mp4" });
    expect(getSizeSpy).not.toHaveBeenCalled();
    expect(mockManipulate).not.toHaveBeenCalled();
  });
});

// R6-3-05: a picked file already known to be over the server's 25 MB cap is refused before minutes of upload.
test("a file the picker reports as over 25 MB is refused before uploading (tooLarge); a 413 says the same", async () => {
  const res = await upload({ uri: "file:///scan.pdf", name: "scan.pdf", mimeType: "application/pdf", size: 30 * 1024 * 1024 });
  expect(res).toMatchObject({ tooLarge: true });
  expect(global.fetch).not.toHaveBeenCalled();

  const ok = await upload({ uri: "file:///small.pdf", name: "small.pdf", mimeType: "application/pdf", size: 2 * 1024 * 1024 });
  expect(ok.url).toBe("https://cdn/x.jpg");

  global.fetch = jest.fn(async () => ({ ok: false, status: 413, text: async () => "" }));
  jest.spyOn(console, "error").mockImplementation(() => {});
  expect(await upload({ uri: "file:///x.pdf", name: "x.pdf", mimeType: "application/pdf" })).toMatchObject({ tooLarge: true });
});

test("a private file the picker reports as over 10 MB is refused before uploading", async () => {
  const { result } = renderHook(() => useUpload());
  let res;
  await act(async () => {
    res = await result.current[0]({
      reactNativeAsset: { uri: "file:///scan.pdf", name: "scan.pdf", mimeType: "application/pdf", size: 12 * 1024 * 1024 },
      visibility: "private",
      petId: 3,
    });
  });
  expect(res).toMatchObject({ tooLarge: true });
  expect(global.fetch).not.toHaveBeenCalled();
});

test("a PDF the server refuses for safety comes back with its code", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 422,
    text: async () => JSON.stringify({ error: "This PDF can't be accepted", code: "pdf_active_content" }),
  }));
  const res = await upload({ uri: "file:///lab.pdf", name: "lab.pdf", mimeType: "application/pdf", size: 1000 });
  expect(res).toMatchObject({ code: "pdf_active_content" });
});

test("a big photo that is shrunk below the cap still uploads (the picker size is the original's)", async () => {
  mockManipulate.mockResolvedValue({ uri: "file:///tmp/small.jpg", width: 1080, height: 1440 });
  const res = await upload({ uri: "file:///cam/huge.jpg", name: "huge.jpg", width: 6000, height: 8000, fileSize: 30 * 1024 * 1024, mimeType: "image/jpeg", type: "image" });
  expect(res.url).toBe("https://cdn/x.jpg");
  expect(sentParts[0][1]).toMatchObject({ uri: "file:///tmp/small.jpg" });
});

test("if resizing fails the original photo is still uploaded", async () => {
  mockManipulate.mockRejectedValue(new Error("out of memory"));
  const res = await upload({ uri: "file:///cam/big.jpg", name: "big.jpg", width: 3024, height: 4032, mimeType: "image/jpeg", type: "image" });

  expect(res.url).toBe("https://cdn/x.jpg");
  expect(sentParts[0][1]).toMatchObject({ uri: "file:///cam/big.jpg" });
});

test("the document downscale option is applied (2200 px long edge) for a big paperwork photo", async () => {
  mockManipulate.mockResolvedValue({ uri: "file:///tmp/doc.jpg", width: 2200, height: 1650 });
  const { result } = renderHook(() => useUpload());
  await act(async () => {
    await result.current[0]({
      reactNativeAsset: { uri: "file:///cam/doc.jpg", name: "doc.jpg", width: 4032, height: 3024, mimeType: "image/jpeg" },
      downscale: { maxEdge: 2200, quality: 0.8 },
      visibility: "private",
      petId: 3,
    });
  });
  expect(mockManipulate).toHaveBeenCalledWith(
    "file:///cam/doc.jpg",
    [{ resize: { width: 2200 } }],
    { compress: 0.8, format: "jpeg" },
  );
});

describe("upload deadline", () => {
  afterEach(() => jest.useRealTimers());

  test("an upload is NOT aborted at the 15 s first-party deadline, but is at its own longer one", async () => {
    jest.useFakeTimers();
    let signal;
    global.fetch = jest.fn((_url, init) => {
      signal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => reject(new Error("Aborted")));
      });
    });
    const { result } = renderHook(() => useUpload());
    let res;
    const pending = act(async () => {
      res = await result.current[0]({
        reactNativeAsset: { uri: "file:///big.pdf", name: "big.pdf", mimeType: "application/pdf" },
      });
    });

    await jest.advanceTimersByTimeAsync(20_000);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false); // would have been true under the 15 s default

    await jest.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS);
    await pending;
    expect(signal.aborted).toBe(true);
    expect(res).toEqual({ error: "Aborted" });
  });

  test("the deadline timer is cleared once the upload answers", async () => {
    jest.useFakeTimers();
    const { result } = renderHook(() => useUpload());
    const before = jest.getTimerCount();
    await act(async () => {
      await result.current[0]({
        reactNativeAsset: { uri: "file:///s.pdf", name: "s.pdf", mimeType: "application/pdf" },
      });
    });
    // Whatever else the test renderer schedules, no 120 s deadline timer may outlive the request.
    await jest.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS - 1);
    expect(jest.getTimerCount()).toBeLessThanOrEqual(before);
  });
});

// Direct-to-storage (utils/directUpload): when the server offers it, the photo is not sent as multipart at all.
describe("direct-to-storage", () => {
  const direct = require("./directUpload");
  afterEach(() => jest.restoreAllMocks());

  test("a direct answer is used as the upload's answer; no multipart post", async () => {
    jest.spyOn(direct, "tryDirectUpload").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ url: "https://cdn/direct.jpg", mimeType: "image/jpeg" }),
    });
    const res = await upload({ uri: "file:///s.jpg", name: "s.jpg", width: 800, height: 600, mimeType: "image/jpeg" });
    expect(res.url).toBe("https://cdn/direct.jpg");
    expect(sentParts).toHaveLength(0);
    expect(global.fetch.mock.calls.filter(([u]) => u === "/api/upload")).toHaveLength(0);
  });

  test("not available (null): the classic multipart upload runs", async () => {
    jest.spyOn(direct, "tryDirectUpload").mockResolvedValue(null);
    const res = await upload({ uri: "file:///s.jpg", name: "s.jpg", width: 800, height: 600, mimeType: "image/jpeg" });
    expect(res.url).toBe("https://cdn/x.jpg");
    expect(sentParts[0][1]).toMatchObject({ uri: "file:///s.jpg" });
  });

  test("a direct verdict (video too long) reaches the caller like the classic one", async () => {
    jest.spyOn(direct, "tryDirectUpload").mockResolvedValue({
      ok: false,
      status: 413,
      text: async () => JSON.stringify({ code: "video_too_long" }),
    });
    jest.spyOn(console, "error").mockImplementation(() => {});
    const res = await upload({ uri: "file:///v.mov", name: "v.mov", mimeType: "video/quicktime" });
    expect(res.error).toMatch(/video_too_long/);
    expect(sentParts).toHaveLength(0);
  });
});
