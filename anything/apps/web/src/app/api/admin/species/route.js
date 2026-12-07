import sql from "@/app/api/utils/sql";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { adminOnly, functionExists } from "@/app/api/utils/adminOnly";
import { SPECIES_KEYS } from "@/lib/species";

// GET /api/admin/species — the console's "Pets by type": counts per species from app_admin_pets_by_species() (0177,
// SECURITY DEFINER with its own app_is_admin() check). Admin-only, counts only (no names, ids or content). Demo accounts
// are left out. Before 0177 is applied: { unavailable: true }, never a 500.
// → { species: [{ species, pets, owners, new_pets_30d, posts_30d, active_routines }], generated_at }

const COUNT_KEYS = ["pets", "owners", "new_pets_30d", "posts_30d", "active_routines"];

async function GET() {
  try {
    const denied = await adminOnly("overview.read");
    if (denied) return denied;
    if (!(await functionExists("public.app_admin_pets_by_species()"))) {
      return Response.json({ unavailable: true });
    }
    const rows = await sql`SELECT * FROM app_admin_pets_by_species()`;
    const species = rows
      .filter((row) => SPECIES_KEYS.includes(row.species))
      .map((row) => ({
        species: row.species,
        ...Object.fromEntries(COUNT_KEYS.map((key) => [key, Number(row[key]) || 0])),
      }));
    return Response.json({ species, generated_at: new Date().toISOString() });
  } catch (error) {
    console.error("[GET /api/admin/species] Error:", error.message);
    return Response.json({ error: "Failed to load pets by type" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
