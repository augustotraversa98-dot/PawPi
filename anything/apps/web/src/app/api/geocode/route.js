import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { withRateLimit } from "@/app/api/utils/rateLimit";
import { geocodeAddress } from "@/app/api/utils/geocode";

// POST /api/geocode { address, lang } → { result: { lat, lng, label } | null }
// Used by the business panel's location form: when a vet finishes typing an address, we find it on the
// map so clients get a working "open in Google Maps / Apple Maps" link and the place shows up in
// near-me search. Signed-in only and rate limited (it calls a shared free service, see utils/geocode).
async function POST(request) {
  const session = await auth();
  if (!session?.user?.id) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const address = typeof body?.address === "string" ? body.address : "";
  if (!address.trim()) {
    return Response.json({ error: "address is required" }, { status: 400 });
  }
  const result = await geocodeAddress(address, { lang: body?.lang });
  return Response.json({ result });
}

const wrappedPOST = withRequestContext(withRateLimit("geocode", POST));
export { wrappedPOST as POST };
