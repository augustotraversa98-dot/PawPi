import { useEffect } from "react";
import { isPublicPath } from "@/lib/home/meta";

// Browser half of the cookieless web analytics (lib/telemetry/webPageview.js). On each public page view, sends one
// small beacon to our own origin. No cookies, no localStorage, no third-party script: a random session id lives in
// sessionStorage only for this tab. Skipped when Global Privacy Control or Do Not Track is on.
const KEY = "pawpi_web_sid";
const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];

/** A random UUIDv7 (time-ordered, which PostHog uses to build sessions). */
export function uuidv7(now = Date.now(), rand = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const b = rand(16);
  const ms = BigInt(now);
  for (let i = 0; i < 6; i++) b[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6] & 0x0f) | 0x70;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function trackingDeclined(nav) {
  return Boolean(nav && (nav.globalPrivacyControl === true || nav.doNotTrack === "1"));
}

function sessionId() {
  try {
    let sid = window.sessionStorage.getItem(KEY);
    if (!sid) {
      sid = uuidv7();
      window.sessionStorage.setItem(KEY, sid);
    }
    return sid;
  } catch {
    return null;
  }
}

export function usePublicPageview(pathname, search) {
  useEffect(() => {
    try {
      if (typeof window === "undefined" || !pathname || !isPublicPath(pathname)) return;
      if (trackingDeclined(window.navigator) || typeof window.navigator.sendBeacon !== "function") return;
      const sid = sessionId();
      if (!sid) return;
      const params = new URLSearchParams(search || "");
      const utm = {};
      for (const k of UTM_KEYS) if (params.get(k)) utm[k] = params.get(k);
      const body = JSON.stringify({
        sid,
        path: pathname,
        ref: document.referrer || "",
        utm,
        lang: params.get("lang") || "",
      });
      window.navigator.sendBeacon("/api/telemetry/pageview", new Blob([body], { type: "application/json" }));
    } catch {
      // analytics must never break a page
    }
  }, [pathname, search]);
}
