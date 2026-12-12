// Direct-to-storage upload: start → PUT straight to storage → complete. Anything that fails BEFORE the server judged
// the file answers null, so useUpload falls back to the classic POST /api/upload.
const mockTask = { uploadAsync: jest.fn(), cancelAsync: jest.fn(async () => {}) };
const mockCreateUploadTask = jest.fn(() => mockTask);
const mockGetInfo = jest.fn();
jest.mock("expo-file-system/legacy", () => ({
  createUploadTask: (...a) => mockCreateUploadTask(...a),
  getInfoAsync: (...a) => mockGetInfo(...a),
  FileSystemUploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
}));

import { tryDirectUpload } from "./directUpload";

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const SIGNED = {
  key: "incoming/42/0b0e5a3c-6d1f-4c1e-9a7b-2f4d5e6a7b8c.jpg",
  uploadUrl: "https://sb.example.co/storage/v1/object/upload/sign/media-incoming/x?token=t",
  method: "PUT",
  headers: { "content-type": "image/jpeg", "x-upsert": "false" },
};
const ASSET = { uri: "file:///tmp/p.jpg", fileName: "p.jpg", mimeType: "image/jpeg", size: 1234 };

beforeEach(() => {
  jest.clearAllMocks();
  mockTask.uploadAsync.mockResolvedValue({ status: 200, body: "{}" });
  global.fetch = jest.fn(async (url) =>
    url === "/api/upload/direct" ? json(200, SIGNED) : json(200, { url: "https://cdn/x.jpg", mimeType: "image/jpeg" }),
  );
});

test("the happy path: start, PUT the file from disk with the server's headers, complete", async () => {
  const res = await tryDirectUpload(ASSET);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ url: "https://cdn/x.jpg", mimeType: "image/jpeg" });
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toEqual({ mimeType: "image/jpeg", filename: "p.jpg", size: 1234 });
  expect(mockCreateUploadTask).toHaveBeenCalledWith(SIGNED.uploadUrl, "file:///tmp/p.jpg", {
    httpMethod: "PUT",
    uploadType: 0,
    headers: SIGNED.headers,
  });
  expect(global.fetch.mock.calls[1][0]).toBe("/api/upload/direct/complete");
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toEqual({ key: SIGNED.key });
});

test("a private upload names the pet on both calls", async () => {
  await tryDirectUpload({ ...ASSET, isPrivate: true, petId: 3 });
  expect(JSON.parse(global.fetch.mock.calls[0][1].body)).toMatchObject({ visibility: "private", petId: 3 });
  expect(JSON.parse(global.fetch.mock.calls[1][1].body)).toMatchObject({ key: SIGNED.key, visibility: "private", petId: 3 });
});

test("switched off (start 404): null, nothing PUT", async () => {
  global.fetch = jest.fn(async () => json(404, { code: "direct_off" }));
  expect(await tryDirectUpload(ASSET)).toBeNull();
  expect(mockCreateUploadTask).not.toHaveBeenCalled();
});

test("the PUT fails or throws: null, complete never called", async () => {
  mockTask.uploadAsync.mockResolvedValueOnce({ status: 400, body: "nope" });
  expect(await tryDirectUpload(ASSET)).toBeNull();
  mockTask.uploadAsync.mockRejectedValueOnce(new Error("network"));
  expect(await tryDirectUpload(ASSET)).toBeNull();
  expect(global.fetch.mock.calls.filter(([u]) => u === "/api/upload/direct/complete")).toHaveLength(0);
});

test("complete 5xx or 404: null (the classic route tries); a 413 verdict is returned as-is", async () => {
  global.fetch = jest.fn(async (url) => (url === "/api/upload/direct" ? json(200, SIGNED) : json(502, {})));
  expect(await tryDirectUpload(ASSET)).toBeNull();
  global.fetch = jest.fn(async (url) => (url === "/api/upload/direct" ? json(200, SIGNED) : json(404, { code: "upload_missing" })));
  expect(await tryDirectUpload(ASSET)).toBeNull();
  global.fetch = jest.fn(async (url) =>
    url === "/api/upload/direct" ? json(200, SIGNED) : json(413, { code: "video_too_long" }),
  );
  expect((await tryDirectUpload(ASSET)).status).toBe(413);
});

test("no known size: read from the file; unreadable or not a file:// uri → null", async () => {
  mockGetInfo.mockResolvedValueOnce({ exists: true, size: 777 });
  await tryDirectUpload({ ...ASSET, size: null });
  expect(JSON.parse(global.fetch.mock.calls[0][1].body).size).toBe(777);

  global.fetch.mockClear();
  mockGetInfo.mockRejectedValueOnce(new Error("no"));
  expect(await tryDirectUpload({ ...ASSET, size: null })).toBeNull();
  expect(await tryDirectUpload({ ...ASSET, uri: "content://media/1" })).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});

test("a stalled PUT is cancelled after the deadline", async () => {
  jest.useFakeTimers();
  let resolve;
  mockTask.uploadAsync.mockReturnValueOnce(new Promise((r) => (resolve = r)));
  const pending = tryDirectUpload(ASSET);
  for (let i = 0; i < 20 && !mockTask.uploadAsync.mock.calls.length; i++) await Promise.resolve();
  expect(mockTask.uploadAsync).toHaveBeenCalled();
  jest.advanceTimersByTime(120_000);
  expect(mockTask.cancelAsync).toHaveBeenCalled();
  resolve(null);
  jest.useRealTimers();
  expect(await pending).toBeNull();
});
