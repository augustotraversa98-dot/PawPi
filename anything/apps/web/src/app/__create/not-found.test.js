// @vitest-environment node
import { describe, it, expect } from "vitest";
import { loader } from "./not-found.tsx";

// An unknown URL must answer HTTP 404, not 200 with an empty page (a "soft 404" search engines may index).
describe("not-found route", () => {
  it("answers 404", async () => {
    const res = await loader({ params: { "*": "no-such-page" } });
    expect(res.init?.status).toBe(404);
    expect(res.data.path).toBe("/no-such-page");
  });
});
