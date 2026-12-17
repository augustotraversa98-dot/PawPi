import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const userState = vi.hoisted(() => ({ user: null, loading: false }));
const signOut = vi.hoisted(() => vi.fn());
vi.mock("@/utils/useUser", () => ({ default: () => userState }));
vi.mock("@/utils/useAuth", () => ({ default: () => ({ signOut }) }));
vi.mock("@/components/brand/BrandLockup", () => ({ default: () => null }));

import ClinicInvitePage, { INVITE_STORAGE_KEY } from "./page";
import { CLINIC_INVITE_COPY } from "@/lib/clinicInvite/copy";
import { isPrivateLinkPath } from "@/lib/home/meta";
import { isVisitorLangPath } from "@/lib/publicPet/lang";

const TOKEN = "t".repeat(43);
const t = CLINIC_INVITE_COPY.es;
const invite = (over = {}) => ({
  clinic_name: "Vet Patitas Felices",
  sender_name: "Augusto",
  expires_at: "2027-01-10T12:00:00Z",
  email_hint: "a***@example.com",
  needs_email_code: false,
  pets: [{ patient_id: 5, name: "Mango", species: "dog", same_name: [] }],
  ...over,
});
const answer = (status, data) => Promise.resolve({ ok: status < 300, status, json: () => Promise.resolve(data) });
const done = { ok: true, provider_id: 3, clinic_name: "Vet Patitas Felices", pets: [{ pet_id: 9, name: "Mango", created: true }] };

let fetchMock;
const sent = (n) => [fetchMock.mock.calls[n][0], JSON.parse(fetchMock.mock.calls[n][1].body)];
beforeEach(() => {
  userState.user = { id: 3, email: "ana@example.com" };
  window.sessionStorage.clear();
  window.history.replaceState(null, "", `/invitacion?lang=es#${TOKEN}`);
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("the clinic invitation page", () => {
  it("shows who invites and for which pet, and keeps the secret out of the address and the page", async () => {
    userState.user = null;
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite({ needs_email_code: null }) }));
    render(<ClinicInvitePage />);
    expect(await screen.findByText("Vet Patitas Felices tiene lista la historia de Mango")).toBeInTheDocument();
    expect(sent(0)).toEqual(["/api/clinic-invites/preview", { token: TOKEN }]);
    expect(window.location.href).not.toContain(TOKEN);
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(screen.getByRole("link", { name: t.signUp })).toHaveAttribute("href", "/account/signup?callbackUrl=%2Finvitacion");
    expect(screen.queryByRole("button", { name: t.accept })).toBeNull();
    expect(window.sessionStorage.getItem(INVITE_STORAGE_KEY)).toBe(TOKEN); // back from sign-up, it goes on
  });

  it("accepts, then shares only after a yes", async () => {
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite() })).mockReturnValueOnce(answer(200, done));
    render(<ClinicInvitePage />);
    expect(await screen.findByText(/ana@example.com/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    expect(await screen.findByText("Mango ya está en tu PawPi")).toBeInTheDocument();
    expect(sent(1)).toEqual(["/api/clinic-invites/accept", { token: TOKEN, choices: {} }]);
    expect(window.sessionStorage.getItem(INVITE_STORAGE_KEY)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReturnValueOnce(answer(201, { grant: {} }));
    fireEvent.click(screen.getByRole("button", { name: t.share.yes }));
    expect(await screen.findByText("Compartido con Vet Patitas Felices.")).toBeInTheDocument();
    expect(sent(2)).toEqual([
      "/api/care-access/grants",
      { petId: 9, providerId: 3, sections: ["profile", "vet_notes", "vaccines", "files", "lab_results"], expiry: "until_revoked" },
    ]);
  });

  it("asks once about all the pets, and says so when one could not be shared", async () => {
    const pets = [{ pet_id: 9, name: "Mango" }, { pet_id: 10, name: "Luna" }];
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite() })).mockReturnValueOnce(answer(200, { ...done, pets }));
    render(<ClinicInvitePage />);
    fireEvent.click(await screen.findByRole("button", { name: t.accept }));
    const yes = await screen.findAllByRole("button", { name: t.share.yes });
    expect(yes).toHaveLength(1);
    fetchMock.mockReturnValueOnce(answer(201, {})).mockReturnValueOnce(answer(500, {}));
    fireEvent.click(yes[0]);
    expect(await screen.findByText(t.share.failed)).toBeInTheDocument();
    expect([sent(2)[1].petId, sent(3)[1].petId]).toEqual([9, 10]);
  });

  it("'not now' shares nothing", async () => {
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite() })).mockReturnValueOnce(answer(200, done));
    render(<ClinicInvitePage />);
    fireEvent.click(await screen.findByRole("button", { name: t.accept }));
    fireEvent.click(await screen.findByRole("button", { name: t.share.no }));
    expect(screen.getByText(t.share.notShared)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("asks whether it is the same Mango before it can be accepted", async () => {
    const pets = [{ patient_id: 5, name: "Mango", same_name: [{ pet_id: 77, name: "Mango" }] }];
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite({ pets }) })).mockReturnValueOnce(answer(200, done));
    render(<ClinicInvitePage />);
    expect(await screen.findByRole("button", { name: t.accept })).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: "Sí, es mi Mango" }));
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(sent(1)[1].choices).toEqual({ 5: "77" });
  });

  it("another mailbox: sends the digits, refuses wrong ones and goes on with the right ones", async () => {
    fetchMock
      .mockReturnValueOnce(answer(200, { invite: invite({ needs_email_code: true }) }))
      .mockReturnValueOnce(answer(200, { sent: true }))
      .mockReturnValueOnce(answer(400, { code: "clinic_invite_confirm_wrong" }))
      .mockReturnValueOnce(answer(200, done));
    render(<ClinicInvitePage />);
    expect(await screen.findByText(/a\*\*\*@example.com/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: t.accept })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: t.confirmSend }));
    fireEvent.change(await screen.findByLabelText(t.confirmLabel), { target: { value: "111111" } });
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t.errors.confirm_wrong);
    fireEvent.change(screen.getByLabelText(t.confirmLabel), { target: { value: "222222" } });
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    expect(await screen.findByText("Mango ya está en tu PawPi")).toBeInTheDocument();
    expect(sent(3)[1].confirm).toBe("222222");
  });

  it("'not my pet' needs no account", async () => {
    userState.user = null;
    vi.stubGlobal("confirm", () => true);
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite() })).mockReturnValueOnce(answer(200, { ok: true }));
    render(<ClinicInvitePage />);
    fireEvent.click(await screen.findByRole("button", { name: t.notMine }));
    expect(await screen.findByText(t.notMineDone.title)).toBeInTheDocument();
    expect(sent(1)).toEqual(["/api/clinic-invites/decline", { token: TOKEN }]);
  });

  it("without a link, takes the typed code", async () => {
    window.history.replaceState(null, "", "/invitacion?lang=es");
    fetchMock.mockReturnValueOnce(answer(200, { invite: invite() }));
    render(<ClinicInvitePage />);
    fireEvent.change(screen.getByLabelText(t.noLink.title), { target: { value: "abcd-efgh-jkmn" } });
    fireEvent.click(screen.getByRole("button", { name: t.noLink.open }));
    expect(await screen.findByRole("button", { name: t.accept })).toBeInTheDocument();
    expect(sent(0)[1]).toEqual({ code: "ABCD-EFGH-JKMN" });
  });

  it.each(["invalid", "expired", "revoked", "used", "already_yours"])("says what happened when it is %s", async (why) => {
    fetchMock.mockReturnValueOnce(answer(410, { code: `clinic_invite_${why}` }));
    render(<ClinicInvitePage />);
    expect(await screen.findByText(t.errors[why][0])).toBeInTheDocument();
    expect(window.sessionStorage.getItem(INVITE_STORAGE_KEY)).toBeNull();
  });

  it("a busy server does not lose the link", async () => {
    fetchMock.mockReturnValueOnce(answer(500, {})).mockReturnValueOnce(answer(200, { invite: invite() }));
    render(<ClinicInvitePage />);
    fireEvent.click(await screen.findByRole("button", { name: t.errors.retry }));
    expect(await screen.findByRole("button", { name: t.accept })).toBeInTheDocument();
  });

  it("is a private page in the visitor's language, with the same words in both", () => {
    expect(isPrivateLinkPath("/invitacion")).toBe(true);
    expect(isVisitorLangPath("/invitacion")).toBe(true);
    const keys = (node, at = "") =>
      Object.entries(node).flatMap(([k, v]) => (v && typeof v === "object" ? keys(v, `${at}${k}.`) : [`${at}${k}`]));
    expect(keys(CLINIC_INVITE_COPY.en)).toEqual(keys(CLINIC_INVITE_COPY.es));
  });

  it("invited by WhatsApp, asks for the end of the phone and sends no email", async () => {
    fetchMock
      .mockReturnValueOnce(answer(200, { invite: invite({ needs_phone_digits: true, email_hint: null }) }))
      .mockReturnValueOnce(answer(400, { code: "clinic_invite_phone_wrong" }))
      .mockReturnValueOnce(answer(200, done));
    render(<ClinicInvitePage />);
    const digits = await screen.findByLabelText(/últimos 4 números/);
    const accept = screen.getByRole("button", { name: t.accept });
    expect(accept).toBeDisabled();
    expect(screen.queryByRole("button", { name: t.confirmSend })).toBeNull();
    fireEvent.change(digits, { target: { value: "1234" } });
    fireEvent.click(accept);
    expect(await screen.findByRole("alert")).toHaveTextContent(t.errors.phone_wrong);
    fireEvent.change(digits, { target: { value: "5555" } });
    fireEvent.click(screen.getByRole("button", { name: t.accept }));
    expect(await screen.findByText("Mango ya está en tu PawPi")).toBeInTheDocument();
    expect(sent(2)).toEqual(["/api/clinic-invites/accept", { token: TOKEN, choices: {}, confirm: "5555" }]);
  });
});
