# Traffic spike runbook (influencer day, launch day, attack)

Written after the overnight hardening pass of 2026-12-11. Every number below was measured on a **local copy** of the
stack (production build of the web app + the real migrations in an embedded Postgres), never against production. A
small TCP proxy added 60 ms each way between the app and Postgres to imitate production, where the app runs in
Railway **us-east4** and the database in Supabase **sa-east-1**. Absolute numbers on Railway's 8 vCPU will differ; the
shape (what saturates first) is the point.

## What saturates first: the database connection pool

Every API request runs in one database transaction and holds one pooled connection for all of it (RLS identity,
`withRequestContext`). With the cross-region delay, one home-screen read holds its connection for about 200 ms, so
an instance with porsager's default 10 connections serves at most ~50 requests a second. Beyond that, requests wait in
the client-side queue.

Home-screen mix (`/api/posts`, `/api/feed/suggestions`, `/api/notifications`, `/api/pets`, `/api/posts/streak`),
`REQUEST_SINGLE_FLIGHT=on` (as production), 150 people using the app at the same moment, one instance:

| DB_POOL_MAX | requests / s | median wait | 95th percentile |
|---|---|---|---|
| 10 (today) | 41 | 4.0 s | 6.2 s |
| 25 | 87 | 1.6 s | 3.4 s |
| 40 | 134 | 1.0 s | 2.2 s |

For reference: one person alone gets ~250 ms; without `REQUEST_SINGLE_FLIGHT` the same 150 people waited ~13 s.

### How to raise capacity (in this order)

1. **Check the Supavisor pool size first.** Supabase → Project Settings → Database → Connection pooling → *Pool
   Size*. The app uses session mode (port 5432), where every app connection holds one database connection. The sum of
   `DB_POOL_MAX` across all web instances, plus the cron services (1–2 each while running), plus a few for the dashboard
   and migrations, must stay **below** that pool size, and the pool size below `max_connections` (60 on the current
   compute). Over the limit, the pooler refuses new connections and requests fail instead of waiting.
2. **Raise `DB_POOL_MAX`** on the Railway service *PawPi* (1–50; default 10). Example with one instance and a pool size
   of 40: `DB_POOL_MAX=30`.
3. **More instances** (Railway → PawPi → Settings → Replicas) only help once the pooler has room for
   `replicas × DB_POOL_MAX`. Two instances also mean a crash or deploy never takes the app fully down. Railway bills
   by use, so an idle second replica costs little.
4. **Bigger database compute** raises `max_connections` and the pool size together, if 1–3 are not enough.
5. The real long-term fix for per-request latency is the distance: the database and the app in the same region.

## Sign-in floods and password-guessing botnets

Local test: 40 concurrent password guesses, each from a different random address (a botnet), for 15 s.

- The rest of the app stayed responsive (health probe p95 went from 4 ms to 14 ms).
- Sign-ins are capped by password hashing (argon2 runs on Node's 4-thread pool): ~21 attempts a second per instance,
  each taking ~2 s under that load. Real people signing in during an attack wait those seconds too.
- The per-account limit (10 / 15 min, 30 / 6 h; `authThrottle.js`) stops guessing at any one account, and since
  PR #1161 it also counts JSON-bodied attempts.
- On Railway's 8 vCPU, `UV_THREADPOOL_SIZE=8` on the PawPi service roughly doubles hashing throughput (it could not be
  measured here: the test machine has 4 cores).

## Paid AI / voice endpoints

Every paid call (Claude, AssemblyAI, document reading) is capped per account and by one shared daily bucket per feature
(`rateLimit.js`, `*_all_daily`), checked before the call. The shared buckets are spread over 16 counter rows so a burst
does not queue on one locked row. The caps bound the worst day's spend whatever the traffic.

## Uploads

Uploads no longer hold a database connection while bytes move (PR #1163), so many people posting photos or videos at
once cannot starve the pool. The server still buffers each upload in memory (up to 45 MB for a video): 20 simultaneous
video uploads is about 1 GB of the instance's 8 GB. If video moments grow, move to direct-to-Storage signed uploads.

## How to rerun the local test

The scripts used are small and not committed (they need a local test account); the recipe:

1. Boot an embedded Postgres with the migrations (`test/integration/migrate.ts`, as `globalSetup.ts` does).
2. `react-router build`, then start `build/server/index.js` with `DATABASE_URL` pointing at it, `DATABASE_SSL=disable`.
3. Optionally put a TCP proxy that delays each chunk 60 ms between the app and Postgres.
4. Sign up a throwaway account on that local server, then fire concurrent `fetch` loops with its bearer token.

Never point a load test at `www.pawpi.info` or the Railway domain.
