// R6-1-05: browse queries send an area (~110 m), never the exact GPS fix.
import { coarseCoord, coarseLocation } from "./coarseLocation";

const mockFetch = jest.fn();
jest.mock("@tanstack/react-query", () => ({
  useQuery: (opts) => opts,
  useMutation: (opts) => opts,
  useQueryClient: () => ({}),
}));
jest.mock("@/utils/appAlert", () => ({ alertError: jest.fn(), alertText: jest.fn() }));

beforeEach(() => {
  mockFetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({ reports: [], walks: [] }) });
  global.fetch = mockFetch;
});

test("rounds to 3 decimals, keeps sign, refuses empty values", () => {
  expect(coarseCoord(-34.603722)).toBe(-34.604);
  expect(coarseCoord(-58.381592)).toBe(-58.382);
  expect(coarseCoord("12.3456")).toBe(12.346);
  expect(coarseCoord(null)).toBeNull();
  expect(coarseCoord(undefined)).toBeNull();
  expect(coarseCoord("")).toBeNull();
  expect(coarseCoord("abc")).toBeNull();
  expect(coarseLocation(null)).toBeNull();
  expect(coarseLocation({ lat: null, lng: null })).toBeNull(); // never (0,0)
  expect(coarseLocation({ lat: -34.603722, lng: -58.381592 })).toEqual({ lat: -34.604, lng: -58.382 });
});

test("Lost & Found near-me browse sends the rounded area, not the GPS fix", async () => {
  const { useLostReports } = require("@/hooks/useLostFound");
  const q = useLostReports({ lat: -34.6037221, lng: -58.3815929 });
  await q.queryFn();
  const url = mockFetch.mock.calls[0][0];
  expect(url).toContain("lat=-34.604");
  expect(url).toContain("lng=-58.382");
  expect(url).not.toContain("6037221");
  expect(JSON.stringify(q.queryKey)).not.toContain("6037221");
});

test("Lost & Found without a location browses everything (no 0,0)", async () => {
  const { useLostReports } = require("@/hooks/useLostFound");
  await useLostReports(null).queryFn();
  expect(mockFetch.mock.calls[0][0]).not.toContain("lat=");
});

test("social-walk discovery sends the rounded area, not the GPS fix", async () => {
  const { useSocialWalks } = require("@/hooks/useSocialWalks");
  const q = useSocialWalks("nearby_pets", false, { location: { lat: 40.7127753, lng: -74.0059728 } });
  await q.queryFn();
  const url = mockFetch.mock.calls[0][0];
  expect(url).toContain("lat=40.713");
  expect(url).toContain("lng=-74.006");
  expect(url).not.toContain("7127753");
});
