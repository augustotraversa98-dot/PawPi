// A failing photo picker / camera / upload / permission request must say so (friendly, localized),
// never stay silent and never show the native English error. Night run 2026-12-02.
import { Alert, Platform } from "react-native";
import { withFriendlyError } from "./withFriendlyError";

const originalOS = Platform.OS;
afterEach(() => {
  Platform.OS = originalOS;
  jest.restoreAllMocks();
});

describe.each(["ios", "android"])("withFriendlyError on %s", (os) => {
  beforeEach(() => {
    Platform.OS = os;
    jest.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("passes arguments and results through when nothing fails", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const wrapped = withFriendlyError(async (a, b) => a + b);
    await expect(wrapped(2, 3)).resolves.toBe(5);
    expect(alert).not.toHaveBeenCalled();
  });

  it("a rejection shows the friendly message, not the native text, and does not throw", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
    const wrapped = withFriendlyError(async () => {
      throw new Error("Missing camera permission (E_NO_CAMERA)");
    });
    await expect(wrapped()).resolves.toBeUndefined();
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, body] = alert.mock.calls[0];
    expect(`${title} ${body}`).not.toMatch(/camera permission|E_NO_CAMERA/);
    expect(body).toMatch(/try again/i);
  });
});
