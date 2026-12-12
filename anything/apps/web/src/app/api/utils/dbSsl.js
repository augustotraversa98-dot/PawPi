// How the app's database connections use TLS. One definition for the three clients (porsager in sql.js, and the two
// node-postgres pools behind Auth.js in __create/index.ts and src/auth.js).
//
// Until now every connection ENCRYPTED but never CHECKED the server's certificate (porsager ssl:'require', pg
// rejectUnauthorized:false). Encrypted is good against someone listening, but someone able to sit in the network path
// between Railway (us-east4) and Supabase (sa-east-1) could present their own certificate and read or change everything
// the app sends, password hashes included. Supabase signs its database certificates with its own CA, so checking needs
// that CA, which is not in Node's default list.
//
//   DATABASE_CA_CERT    the Supabase CA certificate (Dashboard → Project Settings → Database → SSL configuration →
//                       Download certificate), pasted as-is (real newlines or literal \n both work). When set, every
//                       connection checks the server's certificate against it and refuses anything else.
//   DATABASE_SSL=disable no TLS at all: only for the local/embedded Postgres used in tests and local runs.
// Neither set → the previous behaviour (encrypted, not checked), so nothing changes until the CA is added.

function caFrom(env) {
  const raw = env.DATABASE_CA_CERT;
  if (typeof raw !== 'string' || !raw.includes('BEGIN CERTIFICATE')) return null;
  return raw.replace(/\\n/g, '\n');
}

/** For porsager (`postgres({ ssl })`). */
export function porsagerSsl(env = process.env) {
  if (env.DATABASE_SSL === 'disable') return false;
  const ca = caFrom(env);
  return ca ? { ca, rejectUnauthorized: true } : 'require';
}

/** For node-postgres (`new Pool({ ssl })`). */
export function pgPoolSsl(env = process.env) {
  if (env.DATABASE_SSL === 'disable') return false;
  const ca = caFrom(env);
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
}

/** Whether the server certificate is being checked (for the boot log line). */
export const databaseCertificateChecked = (env = process.env) => env.DATABASE_SSL !== 'disable' && caFrom(env) !== null;
