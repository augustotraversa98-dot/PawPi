// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The server entry cannot be imported in a unit test (it opens the pool and starts Hono), so the properties that the host
// split depends on are pinned against its text: where the gate sits in the middleware order, and that no auth cookie is
// given a Domain (a Domain would share the session between www and the admin host).
const entry = readFileSync(resolve(__dirname, '../../../../__create/index.ts'), 'utf8');
const at = (needle) => {
  const i = entry.indexOf(needle);
  expect(i, `${needle} is in __create/index.ts`).toBeGreaterThan(-1);
  return i;
};

describe('__create/index.ts middleware order', () => {
  it('runs the admin host gate after the security headers and before everything that serves a response', () => {
    const headers = at("hostAwareSecurityHeaders({ dev: import.meta.env.DEV })");
    const gate = at("app.use('*', adminHostGate())");
    expect(gate).toBeGreaterThan(headers);
    for (const later of [
      "app.use('*', blockProbePaths())",
      "app.use('*', agentDiscovery())",
      "app.use('/api/*', originGuard())",
      'initAuthConfig(',
      "app.use('/api/auth/*'",
      "app.use('/api/*', sessionGuard())",
      'app.route(API_BASENAME, api)',
      'createHonoServer(',
    ]) {
      expect(at(later), later).toBeGreaterThan(gate);
    }
  });

  it('runs the admin console guard + sign-in right after the gate, before everything else that answers', () => {
    const gate = at("app.use('*', adminHostGate())");
    const guard = at("app.use('*', adminConsoleAuth({ verifyCredentials: verifyEmailPassword, onEvent:");
    expect(guard).toBeGreaterThan(gate);
    for (const later of [
      "app.use('*', blockProbePaths())",
      "app.use('/api/*', originGuard())",
      'initAuthConfig(',
      "app.use('/api/auth/*'",
      'app.route(API_BASENAME, api)',
      'createHonoServer(',
    ]) {
      expect(at(later), later).toBeGreaterThan(guard);
    }
  });

  it('gives no auth cookie a Domain, so the session stays on the host that issued it', () => {
    const cookies = entry.slice(at('cookies: (() => {'), at('providers: ['));
    expect(cookies).not.toMatch(/\bdomain\s*:/i);
    expect(cookies).toContain('isAdminHostRequest(');
  });
});
