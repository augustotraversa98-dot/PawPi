import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const userState = vi.hoisted(() => ({ user: null, loading: false }));
vi.mock("@/utils/useUser", () => ({ default: () => userState }));
vi.mock("@/components/brand/BrandLockup", () => ({ default: () => null }));

import ClinicLinkPage from "./page";
import { CLINIC_LINK_COPY } from "@/lib/clinicLink/copy";

const t = CLINIC_LINK_COPY.es;
const request = (over = {}) => ({
  request_id: 7,
  clinic_name: "Huellas",
  patient_name: "Coco",
  species: "dog",
  asked_at: "2026-12-17T12:00:00Z",
  same_name: [{ pet_id: 9000, name: "Coco" }],
  pets: [{ pet_id: 9000, name: "Coco" }],
  ...over,
});
const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(data) });

let fetchMock;
const sent = (n) => [fetchMock.mock.calls[n][0], JSON.parse(fetchMock.mock.calls[n][1].body)];
beforeEach(() => {
  userState.user = { id: 20 };
  userState.loading = false;
  window.history.replaceState(null, "", "/vincular?lang=es");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("answering a clinic that asks to link a pet", () => {
  it("says which clinic asks and for which patient, and links the pet the family names", async () => {
    fetchMock.mockReturnValueOnce(answer(200, { requests: [request()] }));
    render(<ClinicLinkPage />);

    expect(await screen.findByText("Huellas atiende a un perro que se llama Coco")).toBeInTheDocument();
    expect(screen.getByText(t.explain)).toBeInTheDocument();
    // One pet of that name: it is already chosen, so accepting is one press.
    expect(screen.getByRole("radio", { name: "Coco" })).toBeChecked();

    fetchMock.mockReturnValueOnce(answer(200, { accepted: true, pet_id: 9000, provider_id: 2 }));
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1)).toEqual(["/api/clinic-link-requests", { request_id: 7, accept: true, pet_id: 9000 }]);
    expect(await screen.findByRole("status")).toHaveTextContent("Coco quedó vinculada a Coco");
  });

  it("asks which one when the family has two of that name, and sends the one they pick", async () => {
    fetchMock.mockReturnValueOnce(
      answer(200, {
        requests: [
          request({
            same_name: [{ pet_id: 9000, name: "Coco" }, { pet_id: 9001, name: "Coco" }],
            pets: [{ pet_id: 9000, name: "Coco" }, { pet_id: 9001, name: "Coco" }, { pet_id: 9002, name: "Laika" }],
          }),
        ],
      }),
    );
    render(<ClinicLinkPage />);

    expect(await screen.findByText(t.which)).toBeInTheDocument();
    // Nothing is chosen for them, so nothing can be linked by a stray tap.
    expect(screen.getByRole("button", { name: t.accept })).toBeDisabled();
    fireEvent.click(screen.getAllByRole("radio")[1]);
    fetchMock.mockReturnValueOnce(answer(200, { accepted: true, pet_id: 9001 }));
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1)[1]).toMatchObject({ pet_id: 9001 });
  });

  it("declines without naming a pet, and says the clinic keeps its own records", async () => {
    fetchMock.mockReturnValueOnce(answer(200, { requests: [request()] }));
    render(<ClinicLinkPage />);
    await screen.findByRole("button", { name: t.decline });

    fetchMock.mockReturnValueOnce(answer(200, { accepted: false }));
    fireEvent.click(screen.getByRole("button", { name: t.decline }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1)[1]).toEqual({ request_id: 7, accept: false });
    expect(await screen.findByRole("status")).toHaveTextContent(t.declined);
  });

  it("explains a refusal in the family's words and leaves the request to answer again", async () => {
    fetchMock.mockReturnValueOnce(answer(200, { requests: [request()] }));
    render(<ClinicLinkPage />);
    await screen.findByRole("button", { name: t.accept });

    fetchMock.mockReturnValueOnce(answer(409, { code: "clinic_link_pet_taken" }));
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    expect(await screen.findByText(t.taken)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.accept })).toBeEnabled();
  });

  it("asks a signed-out visitor to sign in, and asks the database for nothing", async () => {
    userState.user = null;
    render(<ClinicLinkPage />);
    expect(await screen.findByText(t.signedOut.title)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t.signedOut.signIn })).toHaveAttribute(
      "href",
      "/account/signin?callbackUrl=%2Fvincular",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says plainly when there is nothing to answer", async () => {
    fetchMock.mockReturnValueOnce(answer(200, { requests: [] }));
    render(<ClinicLinkPage />);
    expect(await screen.findByText(t.none.title)).toBeInTheDocument();
  });
});
