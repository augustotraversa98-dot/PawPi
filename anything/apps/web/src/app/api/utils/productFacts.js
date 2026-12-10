import sql from "@/app/api/utils/sql";
import { withSavepoint } from "@/app/api/utils/requestContext";
import { SPECIES_KEYS } from "@/lib/species";

// Searchable product facts added by migration 0184: brand + which pets a product is for. Shared by the shop-products
// create (POST) and edit (PATCH) routes.
//
// Saved in a SEPARATE statement inside a savepoint so the rest of the product save never depends on 0184: before the
// migration is applied the facts are skipped (undefined_column) and the product still saves.

const UNDEFINED_COLUMN = "42703";

/**
 * Read brand / species from a request body.
 * @returns {{ error: string } | { facts: { brand?: string|null, species?: string[] } }} — a key is present only when
 *          the body set it (so a PATCH without it leaves the stored value alone). Blank brand = clear it.
 */
export function readProductFacts(body) {
  const facts = {};
  if (body?.brand !== undefined) {
    if (body.brand !== null && typeof body.brand !== "string") return { error: "brand must be text" };
    const brand = typeof body.brand === "string" ? body.brand.trim().replace(/\s+/g, " ") : "";
    if (brand.length > 80) return { error: "brand must be 80 characters or fewer" };
    facts.brand = brand || null;
  }
  if (body?.species !== undefined) {
    const list = body.species ?? [];
    if (!Array.isArray(list) || list.some((s) => !SPECIES_KEYS.includes(s))) {
      return { error: `species must be a list of: ${SPECIES_KEYS.join(", ")}` };
    }
    facts.species = [...new Set(list)];
  }
  return { facts };
}

/** Store the facts on one product of one shop. Returns { brand, species } as saved, or null when not saved. */
export async function saveProductFacts(productId, providerId, facts) {
  if (!facts || (facts.brand === undefined && facts.species === undefined)) return null;
  try {
    const rows = await withSavepoint(
      () => sql`
        UPDATE shop_products
        SET
          brand = CASE WHEN ${facts.brand !== undefined} THEN ${facts.brand ?? null} ELSE brand END,
          species = CASE WHEN ${facts.species !== undefined} THEN ${facts.species ?? []}::text[] ELSE species END
        WHERE id = ${productId} AND provider_id = ${providerId}
        RETURNING brand, species
      `,
    );
    return rows[0] ?? null;
  } catch (e) {
    if (e?.code === UNDEFINED_COLUMN) return null;
    throw e;
  }
}
