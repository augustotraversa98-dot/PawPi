import { MapPin, ExternalLink } from "lucide-react";
import { googleMapsUrl, appleMapsUrl } from "@/lib/mapLinks";

// A small, keyless map of where a location's pin sits, plus "open in Google Maps / Apple Maps" links.
// The map is a few OpenStreetMap tiles laid out as plain <img>s (allowed by our CSP's img-src; no script,
// no frame, no API key) with the point in the centre and the required "© OpenStreetMap" credit.
// OSM's tile policy asks for a Referer, so each tile sends just our origin even though the page itself
// sends none.

const TILE = 256;
const ZOOM = 16;

// lat/lng → global pixel position at ZOOM (Web Mercator).
export function worldPixel(lat, lng, zoom = ZOOM) {
  const scale = TILE * 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const rad = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
  return { x, y };
}

export default function AddressMapPreview({ lat, lng, address, name, copy, height = 150, showMap = true }) {
  const latN = Number(lat);
  const lngN = Number(lng);
  const given = (v) => v != null && String(v).trim() !== "";
  const hasPin = given(lat) && given(lng) && Number.isFinite(latN) && Number.isFinite(lngN);
  const google = googleMapsUrl({ lat: hasPin ? latN : null, lng: hasPin ? lngN : null, address });
  const apple = appleMapsUrl({ lat: hasPin ? latN : null, lng: hasPin ? lngN : null, address, name });
  if (!google) return null;

  let tiles = null;
  if (hasPin && showMap) {
    const { x, y } = worldPixel(latN, lngN);
    const cx = Math.floor(x / TILE);
    const cy = Math.floor(y / TILE);
    const max = 2 ** ZOOM;
    // A 3×3 block around the centre tile, shifted so the point lands in the middle of the box.
    const offX = x - (cx - 1) * TILE;
    const offY = y - (cy - 1) * TILE;
    const cells = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        const tx = (((cx + dx) % max) + max) % max;
        const ty = cy + dy;
        if (ty < 0 || ty >= max) continue;
        cells.push(
          <img
            key={`${dx}:${dy}`}
            src={`https://tile.openstreetmap.org/${ZOOM}/${tx}/${ty}.png`}
            alt=""
            width={TILE}
            height={TILE}
            referrerPolicy="origin"
            draggable={false}
            className="absolute max-w-none select-none"
            style={{ left: (dx + 1) * TILE, top: (dy + 1) * TILE }}
          />,
        );
      }
    }
    tiles = (
      <div
        className="relative overflow-hidden rounded-xl border-2 border-[#FFD9B3] bg-[#FFF7EF]"
        style={{ height }}
        data-testid="address-map-preview"
      >
        <div
          className="absolute"
          style={{
            width: TILE * 3,
            height: TILE * 3,
            left: `calc(50% - ${offX}px)`,
            top: `calc(50% - ${offY}px)`,
          }}
          aria-hidden="true"
        >
          {cells}
        </div>
        <MapPin
          aria-hidden="true"
          className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-full drop-shadow"
          style={{ color: "#FF6F61", fill: "#FFF7EF" }}
          strokeWidth={2.5}
        />
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className="absolute bottom-0 right-0 rounded-tl-md bg-white/80 px-1.5 py-0.5 text-[10px] text-[#7A6254]"
        >
          {copy.mapCredit}
        </a>
      </div>
    );
  }

  const linkCls =
    "inline-flex items-center gap-1.5 rounded-lg border border-[#FFD9B3] bg-[#FFF7EF] px-2.5 py-1.5 text-xs font-semibold text-[#7A6254] hover:border-[#FF6F61]";
  return (
    <div className="space-y-2">
      {tiles}
      <div className="flex flex-wrap gap-2">
        <a href={google} target="_blank" rel="noopener noreferrer" className={linkCls}>
          <ExternalLink className="h-3.5 w-3.5" />
          {copy.openGoogle}
        </a>
        {apple && (
          <a href={apple} target="_blank" rel="noopener noreferrer" className={linkCls}>
            <ExternalLink className="h-3.5 w-3.5" />
            {copy.openApple}
          </a>
        )}
      </div>
    </div>
  );
}
