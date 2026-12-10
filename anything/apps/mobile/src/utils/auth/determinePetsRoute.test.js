import { determinePetsRoute } from "./determinePetsRoute";

describe("determinePetsRoute — the EntryPoint gate's three outcomes", () => {
  it("200 + empty array → genuinely new user → onboarding", () => {
    expect(determinePetsRoute({ ok: true, status: 200, pets: [] })).toEqual({
      action: "onboarding",
      destination: "/onboarding",
    });
  });

  it("200 + pets → existing user → home", () => {
    expect(
      determinePetsRoute({ ok: true, status: 200, pets: [{ id: 1 }] }),
    ).toEqual({ action: "home", destination: "/(tabs)" });
  });

  it("business account (staff, no pets) → Business home, NOT pet onboarding", () => {
    expect(
      determinePetsRoute({
        ok: true,
        status: 200,
        pets: [],
        providers: [{ id: 10, name: "Clinic" }],
      }),
    ).toEqual({ action: "business", destination: "/business" });
  });

  it("non-staff account (no pets, no providers) → normal pet onboarding", () => {
    expect(
      determinePetsRoute({ ok: true, status: 200, pets: [], providers: [] }),
    ).toEqual({ action: "onboarding", destination: "/onboarding" });
  });

  it("BOTH staff AND a pet owner → keep the pet app (home), never Business home here", () => {
    // A both-role account still lands in the pet app; Business home is reached from the More menu.
    expect(
      determinePetsRoute({
        ok: true,
        status: 200,
        pets: [{ id: 1 }],
        providers: [{ id: 10 }],
      }),
    ).toEqual({ action: "home", destination: "/(tabs)" });
  });

  it("a failed/absent providers read never blocks the pet flow (degrades to onboarding)", () => {
    // providers undefined (fetch failed / not run) with empty pets → still onboarding, never business.
    expect(determinePetsRoute({ ok: true, status: 200, pets: [] })).toEqual({
      action: "onboarding",
      destination: "/onboarding",
    });
  });

  it("401 (expired/invalid token) → clear session → login, never onboarding", () => {
    expect(determinePetsRoute({ ok: false, status: 401 })).toEqual({
      action: "login",
      destination: "/welcome",
      clearSession: true,
    });
  });

  it("403 (forbidden) → clear session → login", () => {
    expect(determinePetsRoute({ ok: false, status: 403 })).toEqual({
      action: "login",
      destination: "/welcome",
      clearSession: true,
    });
  });

  it("network error / timeout → retry state, never onboarding", () => {
    expect(determinePetsRoute({ networkError: true })).toEqual({
      action: "error",
    });
  });

  it("non-auth server failure (500) → retry state, never onboarding", () => {
    expect(determinePetsRoute({ ok: false, status: 500 })).toEqual({
      action: "error",
    });
  });

  it("never routes a non-200 to onboarding (no duplicate-pet trap)", () => {
    for (const status of [401, 403, 500, 502, 503]) {
      const result = determinePetsRoute({ ok: false, status });
      expect(result.action).not.toBe("onboarding");
    }
    expect(determinePetsRoute({ networkError: true }).action).not.toBe(
      "onboarding",
    );
  });
});

describe("determinePetsRoute — pets already known this session (launch hardening)", () => {
  it("empty 200 but pets are KNOWN → home, never onboarding (a transient read must not eject an owner)", () => {
    expect(
      determinePetsRoute({ ok: true, status: 200, pets: [], knownPets: [{ id: 7 }] }),
    ).toEqual({ action: "home", destination: "/(tabs)" });
  });

  it("empty 200 but pets are KNOWN beats the business branch too", () => {
    expect(
      determinePetsRoute({
        ok: true,
        status: 200,
        pets: [],
        providers: [{ id: 1 }],
        knownPets: [{ id: 7 }],
      }),
    ).toEqual({ action: "home", destination: "/(tabs)" });
  });

  it("nothing known + empty 200 → a new user still reaches onboarding (fail-open for new accounts)", () => {
    for (const knownPets of [undefined, null, []]) {
      expect(determinePetsRoute({ ok: true, status: 200, pets: [], knownPets })).toEqual({
        action: "onboarding",
        destination: "/onboarding",
      });
    }
  });

  it("known pets never mask a real failure: 401 still logs out, 5xx still retries", () => {
    expect(determinePetsRoute({ ok: false, status: 401, knownPets: [{ id: 7 }] }).action).toBe("login");
    expect(determinePetsRoute({ ok: false, status: 500, knownPets: [{ id: 7 }] }).action).toBe("error");
    expect(determinePetsRoute({ networkError: true, knownPets: [{ id: 7 }] }).action).toBe("error");
  });
});

// Family sharing: a partner whose ONLY dog is one shared with them (family / caregiver) has a non-empty list, so the launch gate sends them into
// the app. The wizard would create a second row for the same real dog.
describe("determinePetsRoute — a person whose only dog is SHARED with them", () => {
  const sharedOnly = [
    { id: 7, name: "Luna", is_shared: true, access_role: "family", owner_display: { full_name: "Sam" } },
  ];

  it.each(["family", "caregiver"])("a shared-only %s goes to the app, never to onboarding", (role) => {
    const pets = [{ ...sharedOnly[0], access_role: role }];
    expect(determinePetsRoute({ ok: true, status: 200, pets })).toEqual({ action: "home", destination: "/(tabs)" });
  });

  it("shared-only also beats the business branch (a vet who is also a caregiver for a friend's dog keeps the pet app)", () => {
    expect(determinePetsRoute({ ok: true, status: 200, pets: sharedOnly, providers: [{ id: 1 }] })).toEqual({
      action: "home",
      destination: "/(tabs)",
    });
  });

  it("a person with NO dog at all (own or shared) still gets onboarding", () => {
    expect(determinePetsRoute({ ok: true, status: 200, pets: [] })).toEqual({
      action: "onboarding",
      destination: "/onboarding",
    });
  });

  it("access that was just lost, with a transient empty answer, is not a reason to onboard a person this session knows had a dog", () => {
    expect(determinePetsRoute({ ok: true, status: 200, pets: [], knownPets: sharedOnly })).toEqual({
      action: "home",
      destination: "/(tabs)",
    });
  });
});

describe("determinePetsRoute — offline launch keeps an onboarded owner signed in (TestFlight build 43)", () => {
  it("no connection + onboarding done on this phone → straight into the app, session kept", () => {
    const r = determinePetsRoute({ networkError: true, onboarded: true });
    expect(r).toEqual({ action: "home", destination: "/(tabs)", offline: true });
    expect(r.clearSession).toBeUndefined();
  });
  it("server unreachable (5xx) + onboarded → into the app too", () => {
    expect(determinePetsRoute({ ok: false, status: 503, onboarded: true }).action).toBe("home");
  });
  it("not onboarded on this phone → the retry screen, never onboarding", () => {
    expect(determinePetsRoute({ networkError: true }).action).toBe("error");
    expect(determinePetsRoute({ networkError: true, onboarded: false }).action).toBe("error");
  });
  it("a dead session still signs out even when onboarded", () => {
    expect(determinePetsRoute({ ok: false, status: 401, onboarded: true })).toMatchObject({ action: "login", clearSession: true });
  });
});
