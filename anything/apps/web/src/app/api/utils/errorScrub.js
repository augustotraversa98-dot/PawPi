// Last line of defence against error-based probing: no /api error answer may carry database or server internals.
//
// Error-based SQL injection and schema discovery work by sending a malformed value, reading the error the server
// returns ('column "x" does not exist', 'invalid input syntax for type integer', 'duplicate key value violates unique
// constraint "user_profiles_username_key"', a stack trace with file paths), adjusting, and repeating. PawPi's routes
// already answer generic messages (app.onError returns "Internal server error"; route catches return their own copy),
// and every query is parameterised. This middleware makes that a guarantee instead of a convention: it reads every
// /api JSON answer with a 4xx/5xx status and, if any message in it looks like a Postgres / driver / Node internal,
// replaces that message with a generic one and logs the original server-side (with the request's traceId) only.
//
// It changes nothing else: friendly route messages ("Pet not found", "That handle is taken"), codes, and every 2xx
// answer pass through untouched. Bodies over 64 KB are not inspected (errors are small).

const MAX_INSPECT_BYTES = 64 * 1024;

// Text that only ever comes from the database, the driver or the runtime — never from PawPi's own copy.
export const LEAK_PATTERNS = [
  /\b(?:relation|column|table|function|constraint|schema|operator|type|index|sequence|role|database|extension|trigger|policy)\s+"[^"]+"\s+(?:does not exist|already exists|is ambiguous)/i,
  /\bcolumn\s+[\w."]+\s+(?:does not exist|of relation)/i,
  /violates\s+(?:foreign key|unique|check|not-null|exclusion)\s+constraint/i,
  /\bnull value in column\b/i,
  /duplicate key value/i,
  /syntax error at or near/i,
  /syntax error at end of input/i,
  /invalid input (?:syntax|value) for/i,
  /\bout of range for type\b/i,
  /\bvalue too long for type\b/i,
  /\bpermission denied for\b/i,
  /\bnew row violates row-level security\b/i,
  /\brow-level security policy\b/i,
  /current transaction is aborted/i,
  /\bcould not (?:serialize access|connect to server|translate host name)\b/i,
  /\bdeadlock detected\b/i,
  /\bcanceling statement due to\b/i,
  /\bSQLSTATE\b/,
  /\bpg_[a-z_]+\b.*\b(?:does not exist|denied)\b/i,
  /\bcannot cast type\b/i,
  /\boperator does not exist\b/i,
  /\bthere is no parameter \$\d+/i,
  /\bbind message supplies\b/i,
  /\bECONN(?:REFUSED|RESET)\b|\bETIMEDOUT\b|\bENOTFOUND\b|\bEAI_AGAIN\b/,
  /\bat\s+(?:async\s+)?\S*\s*\(?(?:file:\/\/)?\/[^\s)]+\.(?:m?js|ts|tsx|jsx|cjs):\d+(?::\d+)?\)?/, // stack frame
  /\/(?:node_modules|app\/build|build\/server)\//,
  /\b(?:TypeError|ReferenceError|SyntaxError|RangeError):\s/,
  /Cannot read propert(?:y|ies) of (?:undefined|null)/i,
  /\bis not a function\b/,
];

// Keys whose values are never shown to a person and only ever carry internals.
const INTERNAL_KEYS = new Set(['stack', 'stacktrace', 'sql', 'query', 'hint', 'detail', 'where', 'internalQuery', 'routine', 'schema_name', 'table_name', 'column_name', 'constraint_name', 'file', 'line']);

export const GENERIC_CLIENT_ERROR = 'The request could not be completed.';
export const GENERIC_SERVER_ERROR = 'Internal server error';

/** Does this string look like a database / driver / runtime internal? */
export function looksLeaky(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  return LEAK_PATTERNS.some((re) => re.test(text));
}

/**
 * Return a scrubbed copy of a JSON error body, or null when nothing needed changing.
 * Strings that look leaky become the generic message; internal-only keys are dropped.
 */
export function scrubErrorBody(body, status) {
  const generic = status >= 500 ? GENERIC_SERVER_ERROR : GENERIC_CLIENT_ERROR;
  let changed = false;
  const walk = (value, depth) => {
    if (depth > 6) return value;
    if (typeof value === 'string') {
      if (looksLeaky(value)) {
        changed = true;
        return generic;
      }
      return value;
    }
    if (Array.isArray(value)) return value.map((v) => walk(v, depth + 1));
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, v] of Object.entries(value)) {
        if (INTERNAL_KEYS.has(key)) {
          changed = true;
          continue;
        }
        out[key] = walk(v, depth + 1);
      }
      return out;
    }
    return value;
  };
  const result = walk(body, 0);
  return changed ? result : null;
}

/** Hono middleware for /api/*. Register it early so it wraps every route and app.onError's answer. */
export function errorScrub() {
  return async (c, next) => {
    await next();
    const res = c.res;
    if (!res || res.status < 400) return;
    const type = res.headers.get('content-type') || '';
    if (!type.includes('application/json')) return;
    const length = Number(res.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_INSPECT_BYTES) return;

    let text;
    try {
      text = await res.clone().text();
    } catch {
      return;
    }
    if (text.length > MAX_INSPECT_BYTES) return;
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return;
    }
    const scrubbed = scrubErrorBody(body, res.status);
    if (!scrubbed) return;

    // The original stays in the server log only (the console override tags it with the traceId).
    console.error(`[errorScrub] removed internals from a ${res.status} on ${c.req.method} ${c.req.routePath || 'unmatched'}:`, text.slice(0, 2000));
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    c.res = undefined;
    c.res = new Response(JSON.stringify(scrubbed), { status: res.status, headers });
  };
}
