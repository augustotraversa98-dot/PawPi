import { expect, it } from "vitest";
import { bookingOrigin } from "./bookingOrigin";

it("tells the app, which signs with a token, from the website", () => {
  const request = (headers) => new Request("https://x.test", { headers });
  expect(bookingOrigin(request({ authorization: "Bearer abc" }))).toBe("pawpi_app");
  expect(bookingOrigin(request({ cookie: "s=1" }))).toBe("pawpi_web");
});
