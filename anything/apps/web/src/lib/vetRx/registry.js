// The registry adapter: the ONLY place that knows how to talk to SENASA's SIGTRAZAVET. Everything else (routes,
// panel, DB) speaks PawPi's neutral RVE payload (./rve.js buildRvePayload) and the small interface below.
//
//   interface RegistryClient {
//     mode: "mock" | "live"
//     submit(payload, { idempotencyKey }) → { status: "accepted" | "submitted" | "rejected", externalId?, errorCode?, errorMessage?, raw }
//     getStatus(externalId)               → same shape
//     cancel(externalId, { reason })      → { status: "cancelled" | "rejected", errorCode?, errorMessage?, raw }
//   }
//
// FEATURE FLAG — SIGTRAZAVET_MODE (read on every call, never cached):
//   unset / "off"  → no client; the panel hides "Send to SENASA". This is production today.
//   "mock"         → mockSigtrazavetClient: deterministic fake codes prefixed MOCK-, for staging and demos.
//                    Refused when NODE_ENV=production unless SIGTRAZAVET_ALLOW_MOCK_IN_PROD=1, so a fake code
//                    can never reach a real owner by accident.
//   "live"         → liveSigtrazavetClient: NOT IMPLEMENTED. SENASA has published no API. When it does, fill in
//                    the three methods below (endpoint, auth, field mapping) and nothing else in PawPi changes.
//
// ASSUMPTIONS for "live" (docs/sigtrazavet-readiness.md): access is through ARCA with the vet's CUIT + Clave
// Fiscal (Res. 654 Art. 17). An integration will most likely need either ARCA web-service auth (WSAA certificate +
// token/sign, as other ARCA-hosted services use) or a per-vet delegation. Both are guesses until SENASA says.

export const REGISTRY = "sigtrazavet";

export class RegistryNotAvailableError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** "off" | "mock" | "live" from the environment. Unknown values are "off". */
export function registryMode(env = process.env) {
  const raw = String(env.SIGTRAZAVET_MODE ?? "").trim().toLowerCase();
  if (raw === "mock") {
    if (env.NODE_ENV === "production" && env.SIGTRAZAVET_ALLOW_MOCK_IN_PROD !== "1") return "off";
    return "mock";
  }
  if (raw === "live") return "live";
  return "off";
}

// FNV-1a: a stable, dependency-free hash so the same prescription always gets the same mock code.
function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).toUpperCase().padStart(7, "0");
}

/**
 * A stand-in for SIGTRAZAVET that behaves like a registry: it validates the payload the way SENASA is expected to
 * (Art. 18 fields present), returns a CUVE-like code, is idempotent on the key, and can cancel.
 */
export function createMockSigtrazavetClient() {
  const byKey = new Map();
  const byId = new Map();
  return {
    mode: "mock",
    async submit(payload, { idempotencyKey }) {
      if (byKey.has(idempotencyKey)) return byKey.get(idempotencyKey);
      const item = payload?.items?.[0] ?? {};
      const problems = [];
      if (!payload?.prescriber?.cuit) problems.push("prescriber.cuit");
      if (!item.name) problems.push("items[0].name");
      if (!item.senasaRegistration && !item.gtin) problems.push("items[0].senasaRegistration|gtin");
      if (payload?.type === "companion" && !payload?.owner?.docNumber) problems.push("owner.docNumber");
      let result;
      if (problems.length) {
        result = {
          status: "rejected",
          errorCode: "MOCK_MISSING_FIELDS",
          errorMessage: `Missing: ${problems.join(", ")}`,
          raw: { mock: true, problems },
        };
      } else {
        const externalId = `MOCK-${fnv1a(idempotencyKey)}`;
        result = { status: "accepted", externalId, raw: { mock: true, cuve: externalId } };
        byId.set(externalId, result);
      }
      byKey.set(idempotencyKey, result);
      return result;
    },
    async getStatus(externalId) {
      return byId.get(externalId) ?? { status: "accepted", externalId, raw: { mock: true } };
    },
    async cancel(externalId) {
      const result = { status: "cancelled", externalId, raw: { mock: true } };
      byId.set(externalId, result);
      return result;
    },
  };
}

/** The real client. Every method throws until SENASA publishes the integration spec. */
export function createLiveSigtrazavetClient(/* env = process.env */) {
  const notYet = async () => {
    // TODO(SIGTRAZAVET): endpoint, auth (ARCA/WSAA?), and the mapping from pawpi.rve.v1 to SENASA's schema.
    throw new RegistryNotAvailableError(
      "registry_not_implemented",
      "SIGTRAZAVET has not published an integration API yet",
    );
  };
  return { mode: "live", submit: notYet, getStatus: notYet, cancel: notYet };
}

let mockSingleton = null;

/** The client for the current mode, or null when the flag is off. */
export function getRegistryClient(env = process.env) {
  const mode = registryMode(env);
  if (mode === "mock") {
    mockSingleton ??= createMockSigtrazavetClient();
    return mockSingleton;
  }
  if (mode === "live") return createLiveSigtrazavetClient(env);
  return null;
}
