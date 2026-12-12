import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Tag, ShoppingBag, MapPin, Globe, ImageIcon, Check, ChevronRight, Loader2 } from "lucide-react";
import {
  useProvider,
  useProviderServices,
  useShopProducts,
  useProviderLocations,
  useProviderPosts,
} from "../hooks/useProviders";
import { BOOKABLE_CAPS, SHOP_CAPS } from "../lib/storefrontTabs";
import { COLORS } from "../lib/colors";
import hubCopy from "../i18n/storeHub";
import { useProviderCopy } from "../i18n/lib/useProviderCopy";
import { plural } from "../i18n/lib/format";

// "Mi tienda" hub: everything customers see, in one place. The sidebar used to list Vidriera, Mi sitio web,
// Servicios, Productos and Ubicaciones as five separate items; now there is one, and this page shows each part as a
// big card with what is already done (real counts from the same endpoints those pages use) and a button to open it.
// A card appears only for what the business offers (services/locations for a business that takes bookings, products
// for a shop or pharmacy), like the sidebar did.

const siteKey = (providerId) => ["provider-site", String(providerId ?? "")]; // same cache entry as ProviderSite

async function getSite(providerId) {
  const res = await fetch(`/api/providers/${providerId}/site`);
  if (!res.ok) throw new Error(`site ${res.status}`);
  return res.json();
}

export default function StoreHub({ providerId }) {
  const { t, lang } = useProviderCopy(hubCopy);
  const { data: providerData } = useProvider(providerId);
  const caps = providerData?.provider?.capabilities ?? [];
  const bookable = caps.some((c) => BOOKABLE_CAPS.includes(c));
  const sells = caps.some((c) => SHOP_CAPS.includes(c));

  const services = useProviderServices(providerId);
  const products = useShopProducts(providerId, { enabled: sells });
  const locations = useProviderLocations(providerId);
  const posts = useProviderPosts(providerId);
  const site = useQuery({
    queryKey: siteKey(providerId),
    queryFn: () => getSite(providerId),
    enabled: providerId != null && providerId !== "",
  });

  const activeServices = (services.data ?? []).filter((s) => s.active !== false).length;
  const productCount = (products.data ?? []).length;
  const locationCount = (locations.data ?? []).length;
  const postCount = (posts.data ?? []).length;
  const hasCover = Boolean(providerData?.provider?.cover_image_url);
  const siteLive = site.data?.site?.status === "published";

  const cards = [
    bookable && {
      key: "services",
      Icon: Tag,
      href: "/provider/services",
      loading: services.isLoading,
      done: activeServices > 0,
      status: activeServices > 0 ? plural(t.services.count, activeServices, lang) : t.services.empty,
    },
    sells && {
      key: "products",
      Icon: ShoppingBag,
      href: "/provider/shop",
      loading: products.isLoading,
      done: productCount > 0,
      status: productCount > 0 ? plural(t.products.count, productCount, lang) : t.products.empty,
    },
    {
      key: "locations",
      Icon: MapPin,
      href: "/provider/locations",
      loading: locations.isLoading,
      done: locationCount > 0,
      status: locationCount > 0 ? plural(t.locations.count, locationCount, lang) : t.locations.empty,
    },
    {
      key: "site",
      Icon: Globe,
      href: "/provider/site",
      loading: site.isLoading,
      done: siteLive,
      status: siteLive ? t.site.live : t.site.draft,
    },
    {
      key: "posts",
      Icon: ImageIcon,
      href: "#publicaciones",
      loading: posts.isLoading,
      done: hasCover || postCount > 0,
      status: postCount > 0 ? plural(t.posts.count, postCount, lang) : hasCover ? t.posts.coverOnly : t.posts.empty,
    },
  ].filter(Boolean);

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {cards.map((card) => (
        <HubCard key={card.key} card={card} title={t[card.key].title} body={t[card.key].body} open={t.open} />
      ))}
    </div>
  );
}

function HubCard({ card, title, body, open }) {
  const { Icon, href, loading, done, status } = card;
  const inner = (
    <>
      <div className="flex items-start gap-3">
        <div
          className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-xl"
          style={{ backgroundColor: COLORS.peach }}
        >
          <Icon className="h-5 w-5" style={{ color: COLORS.terracotta }} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold text-[#3B241B]">{title}</p>
          <p className="mt-0.5 text-sm text-[#7A6254]">{body}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <span
          className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sm font-semibold"
          style={done ? { backgroundColor: "#E5F4EC", color: "#1F7A4D" } : { backgroundColor: "#FFF1E2", color: "#B75D32" }}
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : done ? <Check className="h-3.5 w-3.5" /> : null}
          {loading ? "…" : status}
        </span>
        <span className="inline-flex items-center gap-1 text-sm font-bold" style={{ color: COLORS.terracotta }}>
          {open}
          <ChevronRight className="h-4 w-4" />
        </span>
      </div>
    </>
  );
  const cls =
    "block rounded-2xl border border-[#FFD9B3] bg-white p-4 transition-colors hover:border-[#FF6F61] hover:bg-[#FFFBF6]";
  return href.startsWith("#") ? (
    <a href={href} className={cls}>
      {inner}
    </a>
  ) : (
    <Link to={href} className={cls}>
      {inner}
    </Link>
  );
}
