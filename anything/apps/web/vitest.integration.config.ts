import { defineConfig } from 'vitest/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Heap ceiling (MB) for the single test fork. Default 6144 = the whole suite in one process; CI shards it and passes less. */
function forkHeapMb(): number {
  const n = Number(process.env.PAWPI_INTEGRATION_FORK_HEAP_MB);
  return Number.isInteger(n) && n >= 512 ? n : 6144;
}

// SEPARATE project from the fast mocked unit suite (vitest.config.ts). This one
// runs the real-Postgres integration tests (RLS R0 / Phase C) against a
// throwaway embedded Postgres booted in test/integration/globalSetup.ts.
//
// `npm test` (the unit suite) stays the required PR gate and never starts a DB.
// `npm run test:integration` runs this. The two never overlap: the unit config
// only globs src/** + ../../shared/**, while these tests live under test/.
export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['test/integration/**/*.integration.test.ts'],
    globalSetup: ['./test/integration/globalSetup.ts'],
    // One shared DB with TRUNCATE-based isolation between tests, so run files
    // sequentially in a single process — no cross-file races on the data.
    fileParallelism: false,
    pool: 'forks',
    // ALL ~140 files run in this ONE forked process (see above), and each imports the whole route graph, so its heap only
    // grows over the run. With the Node default (~4 GB on a 16 GB runner) the CI job died near the end with "FATAL ERROR:
    // Ineffective mark-compacts near heap limit ... JavaScript heap out of memory" (PR #749, and main after #748). Give the
    // fork explicit headroom; this is a ceiling, not a reservation.
    // CI runs the suite as 4 sequential shards and lowers this through PAWPI_INTEGRATION_FORK_HEAP_MB (.github/workflows/ci.yml).
    poolOptions: { forks: { singleFork: true, execArgv: [`--max-old-space-size=${forkHeapMb()}`] } },
    // First run may extract the Postgres binary; give boot + migrations room.
    testTimeout: 30_000,
    // The process-wide auth->profile id cache (utils/requestIdentity) is off here: these tests reseed the same
    // auth ids with different profile ids between cases. Its own suite turns it on explicitly.
    // LUCKY_ROLLOUT_PCT=0: the daily "lucky" draw (utils/dailyAllowance.js) is a hash of (user, today), so with the default 10%
    // a test user would be lucky (4 items instead of 1 photo + 1 video) on some days only. Pin it; a test that needs a lucky
    // user sets it itself.
    env: { IDENTITY_CACHE_TTL_MS: '0', LUCKY_ROLLOUT_PCT: '0' },
    hookTimeout: 120_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  esbuild: {
    jsx: 'automatic',
  },
  cacheDir: './.vitest-integration',
});
