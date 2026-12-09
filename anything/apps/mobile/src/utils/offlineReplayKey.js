// Header that carries one offline-queued save's id, on its first attempt and on every replay. The server applies a
// given key once (anything/apps/web/src/app/api/utils/offlineReplay.js). Kept in its own tiny module so the fetch
// wrapper can read it without loading the outbox.
export const REPLAY_KEY_HEADER = "x-pawpi-replay-key";
