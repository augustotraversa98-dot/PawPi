// Migration runner for the integration harness (RLS R0 / Phase C).
//
// Deliberately vitest-free: globalSetup.ts runs in a different context where
// importing `vitest` (for inject) throws, so the migration logic lives here,
// apart from db.ts (which is the test-side helper that uses inject()).

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Sql } from 'postgres';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// test/integration -> web -> apps -> anything -> repo root -> supabase/migrations
export const MIGRATIONS_DIR = path.resolve(
  __dirname,
  '../../../../../supabase/migrations',
);

/**
 * Apply every supabase/migrations/*.sql in ascending filename order. The files
 * are plain idempotent DDL (no functions / dollar-quoting / psql meta-commands),
 * so each whole file executes in one porsager simple-query call (multi-statement
 * is supported when no parameters are bound). Fails loudly, naming the file.
 */
export async function runMigrations(sql: Sql): Promise<string[]> {
  // Only ever apply properly-numbered migrations (NNNN_*.sql). This deliberately
  // excludes non-migration .sql files that live alongside them — e.g. the
  // copy-paste `TEMPLATE.sql` (the secure-migration pattern) and any stray
  // verify_*.sql — so dropping a helper file into supabase/migrations/ can never
  // be silently executed against the harness DB.
  const files = (await readdir(MIGRATIONS_DIR))
    .filter((f) => /^\d{4}_.*\.sql$/.test(f))
    .sort();
  if (files.length === 0) {
    throw new Error(`No .sql migrations found in ${MIGRATIONS_DIR}`);
  }
  for (const file of files) {
    const text = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    try {
      await sql.unsafe(text);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Migration ${file} failed: ${message}`);
    }
  }
  return files;
}

/**
 * Put the NEWEST notification type list back. Several files re-apply an older migration on the shared cluster, and each
 * one rewrites notifications_type_check with the list it knew, dropping every type added later. Call this after doing
 * that (or before relying on a recent type). It reads the last migration that defines the constraint and runs exactly
 * that drop + add, nothing else from the file.
 */
export async function restoreLatestNotificationTypes(sql: Sql): Promise<string> {
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();
  const START = 'alter table notifications drop constraint if exists notifications_type_check';
  const END = ']::text[]));';
  for (const file of [...files].reverse()) {
    const text = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    const start = text.lastIndexOf(START);
    if (start < 0) continue;
    const end = text.indexOf(END, start);
    if (end < 0) continue;
    await sql.unsafe(text.slice(start, end + END.length));
    return file;
  }
  throw new Error('No migration defines notifications_type_check');
}
