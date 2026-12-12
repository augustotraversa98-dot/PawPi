import { auth } from "@/auth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { resolvePetLogOwner } from "@/app/api/utils/petLogAccess";
import { canUseSmartEntry } from "@/app/api/utils/smartEntry/access";
import { isSmartEntryEnabled, smartEntryDisabledResponse } from "@/app/api/utils/smartEntry/config";
import { readKnownTopics } from "@/app/api/utils/smartEntry/knownRead";

// GET /api/smart-entry/known?petId=…&today=YYYY-MM-DD → { topics: { rabies: { known, last, due, reminder }, food: { known, count }, … } }
// What is already on file for each guided Quick add topic, so guided mode asks only what is missing and someone who joined a pet
// with a code hears what the other person already filled in. Same gate as /parse (the pet's owner or a family member; a caregiver
// is read-only and gets no guided mode). Reads only, each table in its own savepoint: a table missing on an older database reads
// as "nothing on file" instead of failing the whole answer.

const readToday = (value) => (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : new Date().toISOString().slice(0, 10));

const known = withRequestContext(async (request) => {
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const petId = url.searchParams.get("petId");
  const today = readToday(url.searchParams.get("today"));

  const callerId = await resolveUserId(session.user.id);
  const gate = await resolvePetLogOwner(callerId, petId);
  if (gate.error) return Response.json({ error: gate.error }, { status: gate.status });
  if (!(await canUseSmartEntry(callerId))) return Response.json({ error: "Quick add isn't available for this account" }, { status: 403 });

  const topics = await readKnownTopics({ petId, anchor: gate.ownerUserId, today });
  return Response.json({ topics });
});

async function GET(request) {
  if (!isSmartEntryEnabled()) return smartEntryDisabledResponse();
  try {
    return await known(request);
  } catch (error) {
    console.error(`[smart-entry] known failed (${error?.name || "Error"}${error?.code ? ` ${error.code}` : ""})`);
    return Response.json({ error: "Something went wrong" }, { status: 500 });
  }
}

export { GET };
