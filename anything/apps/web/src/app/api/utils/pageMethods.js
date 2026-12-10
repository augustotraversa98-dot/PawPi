// 405 for a request that tries to change something on a website page (POST, PUT, PATCH, DELETE to "/", "/privacy", ...).
//
// Why: no page has a React Router `action` (forms post to /api/*), so React Router answers such a request with 405 AND
// logs it as an error ('You made a POST request to "/" but did not provide an action for route "root"'). Bots post to
// "/" all day, which buried real errors. This answers the same 405 here, quietly, before React Router sees it.
//
// Registered in __create/index.ts after every middleware that answers a non-GET request outside /api itself (the
// admin console's /signin and /signout, the MCP server at /mcp) and before the static-file and React Router handlers.
// /api/* is never touched: the API routes and apiNotFound.js answer there. OPTIONS passes (CORS preflights).
export const PAGE_METHOD_NOT_ALLOWED_BODY = 'Method Not Allowed';

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// True when `method` on `pathname` (the URL path, e.g. c.req.path) would reach a page that cannot take it.
export function isPageWriteRequest(method, pathname) {
  if (READ_METHODS.has(String(method).toUpperCase())) return false;
  if (typeof pathname !== 'string') return false;
  return !(pathname === '/api' || pathname.startsWith('/api/'));
}

// Hono middleware. Fixed body, nothing from the request echoed or logged.
export function rejectPageWrites() {
  return (c, next) =>
    isPageWriteRequest(c.req.method, c.req.path)
      ? c.text(PAGE_METHOD_NOT_ALLOWED_BODY, 405, { Allow: 'GET, HEAD' })
      : next();
}
