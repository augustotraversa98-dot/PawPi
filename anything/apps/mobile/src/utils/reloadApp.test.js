const mockReloadAsync = jest.fn();
jest.mock("expo-updates", () => ({ reloadAsync: (...a) => mockReloadAsync(...a) }));
const mockDevReload = jest.fn();
jest.mock("react-native", () => ({ DevSettings: { reload: (...a) => mockDevReload(...a) } }));

import { reloadApp } from "./reloadApp";

beforeEach(() => {
  mockReloadAsync.mockReset();
  mockDevReload.mockReset();
});

test("reloads through expo-updates in a release build", async () => {
  mockReloadAsync.mockResolvedValue(undefined);
  await expect(reloadApp()).resolves.toBe(true);
  expect(mockDevReload).not.toHaveBeenCalled();
});

test("falls back to DevSettings.reload in development (expo-updates rejects there)", async () => {
  mockReloadAsync.mockRejectedValue(new Error("ERR_UPDATES_DISABLED"));
  await expect(reloadApp()).resolves.toBe(true);
  expect(mockDevReload).toHaveBeenCalledTimes(1);
});

test("never throws when no reload path is available", async () => {
  mockReloadAsync.mockRejectedValue(new Error("nope"));
  mockDevReload.mockImplementation(() => {
    throw new Error("unavailable");
  });
  await expect(reloadApp()).resolves.toBe(false);
});
