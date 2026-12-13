import { auth } from "@/auth";
import { resolveUserId } from "@/app/api/utils/currentUser";
import { requireProviderRole, ProviderAuthError, ALL_PROVIDER_ROLES } from "@/app/api/utils/providerAuth";
import { withRequestContext } from "@/app/api/utils/requestContext";
import { loadSiteForProvider } from "@/lib/sites/load";
import { renderSiteHtml } from "@/lib/sites/render";
import { loadOpenSlots } from "@/lib/sites/openSlots";
import { SITE_URL, appStoreUrl } from "@/lib/brand/tokens";

// GET /api/providers/[id]/site/preview?lang=es|en — the business's site rendered from its CURRENT data, draft or
// live, for the panel's preview (shown in a sandboxed srcdoc frame). Any active staff. Never indexed or cached.
async function GET(request, { params }) {
  try {
    const session = await auth();
    if (!session?.user?.id) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const userId = await resolveUserId(session.user.id);
    if (userId === null) return Response.json({ error: "User profile not found" }, { status: 404 });
    await requireProviderRole(params.id, userId, ALL_PROVIDER_ROLES);

    const model = await loadSiteForProvider(params.id);
    if (!model) return Response.json({ error: "Provider not found" }, { status: 404 });

    const lang = new URL(request.url).searchParams.get("lang") === "en" ? "en" : "es";
    let openSlots = null;
    try {
      openSlots = (await loadOpenSlots([{ id: model.provider.id, time_zone: model.provider.time_zone }])).get(Number(model.provider.id)) ?? null;
    } catch (error) {
      console.error("[GET /api/providers/[id]/site/preview] open slots failed:", error?.message);
    }
    const html = renderSiteHtml(model, {
      openSlots,
      lang,
      url: `${SITE_URL}/sitio/${model.provider.slug}`,
      bookUrl: appStoreUrl(lang),
      preview: true,
    });
    return new Response(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  } catch (e) {
    if (e instanceof ProviderAuthError) return Response.json({ error: e.message }, { status: e.status ?? 403 });
    console.error("[GET /api/providers/[id]/site/preview] Error:", e?.message);
    return Response.json({ error: "Failed to render the preview" }, { status: 500 });
  }
}

const wrappedGET = withRequestContext(GET);
export { wrappedGET as GET };
