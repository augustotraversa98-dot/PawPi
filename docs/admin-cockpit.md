# Admin Cockpit (`/cockpit`)

One page on the admin console with the headline numbers of every tool PawPi runs on, so the daily check needs no other
login. Each block links to its tool for the detail.

| Block | Source | What it shows |
|---|---|---|
| Is PawPi up? | this server | version (commit), environment, uptime, database answer time |
| | Grafana | alert rules firing / pending, and the names of those that need you |
| | Cloudflare | requests in the last 24 h, share of 5xx, cache share, threats blocked |
| PawPi today | PawPi's DB (`/api/admin/overview`, `/api/admin/voice-usage`) | new accounts, open reports, pending business requests, AssemblyAI credit |
| App usage | PostHog (`PawPi core`) | active installs 24 h / 7 d / 30 d, language, activation steps |
| Claude | PostHog `$ai_generation` events | spend 24 h / 7 d / month, calls, slowest 5%, failures, spend by feature |
| Open a tool | links | PostHog, Grafana, Railway (PawPi's own service), Cloudflare, Claude Console, Supabase, AssemblyAI, GitHub Actions, App Store Connect, Play Console, Mercado Pago |

Code: `anything/apps/web/src/app/cockpit/`, `src/app/api/admin/cockpit/route.js`, `src/app/api/utils/cockpit.js`.
Admin-only (`overview.read`), served only on the admin host. Outside tools are read **server-side** (the console's CSP
never allows another origin and the browser never holds a token) and cached for 5 minutes (30 seconds when a tool answered with an error, so a fixed key shows up quickly).

## Turning each tool on (Railway variables, no build)

Every tool is optional. Without its variables the block says **Not connected** and still links out. Use **read-only**
keys only, and set them yourself in Railway (never paste them in a chat or a PR).

| Tool | Variables | How to make the key |
|---|---|---|
| PostHog | `POSTHOG_PERSONAL_API_KEY` | PostHog → Settings → Personal API keys → New key. Scope: **Query: Read** only. Organization/project: PawPi (395750). |
| | `POSTHOG_PROJECT_ID`, `POSTHOG_APP_HOST`, `POSTHOG_DASHBOARD_ID` (optional) | Defaults: `395750`, `https://eu.posthog.com`, `1206050`. |
| Grafana | `GRAFANA_READ_TOKEN` | Grafana → Administration → Service accounts → Add, role **Viewer** (not "No basic role": that is refused) → Add token (starts with `glsa_`). |
| | `GRAFANA_URL` (required) | Your stack's address, e.g. `https://<stack>.grafana.net` (Grafana → top-left, or the browser address bar). |
| Cloudflare | `CLOUDFLARE_ANALYTICS_TOKEN` + `CLOUDFLARE_ZONE_ID` | Cloudflare → My Profile → API Tokens → Create custom token: **Zone · Analytics · Read**, zone `pawpi.info` only. Zone ID: the zone's Overview page, right column. |
| Claude | none | Spend comes from PostHog's `$ai_generation` events (the server's call metadata, no prompts). The Claude Console stays the bill. |
| Railway | none | Railway sets `RAILWAY_PROJECT_ID` / `RAILWAY_SERVICE_ID` / `RAILWAY_ENVIRONMENT_ID`, so the link opens PawPi's service. |

A refused key shows "The key was refused" on its block; the key, and any text from the tool, is never shown or logged.

## Limits

- Claude spend reads 0 until `$ai_generation` events reach PostHog (needs `POSTHOG_PROJECT_TOKEN` on Railway, already set).
- PostHog numbers count anonymous installs, not accounts; activation steps count installs that reached each step in 30
  days (not a strict ordered funnel: open the PostHog insight for that).
- To stop a tool, remove its variable: nothing else depends on it.
