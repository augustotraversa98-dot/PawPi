// A paid route (Quick add voice, AI document reading) answering 403 with X-PawPi-Required: email-verification opens the
// "Confirm your email" sheet; the caller still gets the 403 untouched. Any other 403 leaves the sheet closed.
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'after-first-unlock-this-device-only',
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

import * as SecureStore from 'expo-secure-store';
import { fetch as expoFetch } from 'expo/fetch';
import fetchToWeb from './fetch';
import useEmailVerificationStore from '@/store/emailVerificationStore';
import { resetCachedAuthForTests } from '@/utils/auth/tokenCache';
import { closeLaunchGate, __resetLaunchGateForTests } from '@/utils/auth/sessionLaunchGate';

const forbidden = (headers, body = { code: 'email_unverified' }) => {
  const res = {
    ok: false,
    status: 403,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    json: jest.fn(async () => body),
  };
  res.clone = () => ({ ...res, json: async () => body });
  return res;
};

beforeEach(() => {
  jest.clearAllMocks();
  resetCachedAuthForTests();
  __resetLaunchGateForTests();
  closeLaunchGate();
  useEmailVerificationStore.getState().hide();
  process.env.EXPO_PUBLIC_BASE_URL = 'https://pawpi-production.up.railway.app';
  SecureStore.getItemAsync.mockResolvedValue(JSON.stringify({ jwt: 'test-jwt', user: { id: 'u1' } }));
});

test('the email-verification 403 opens the sheet and is handed back to the caller', async () => {
  expoFetch.mockResolvedValueOnce(
    forbidden({ 'content-type': 'application/json', 'x-pawpi-required': 'email-verification' }),
  );
  const res = await fetchToWeb('/api/smart-entry/parse', { method: 'POST' });
  expect(res.status).toBe(403);
  expect(useEmailVerificationStore.getState().open).toBe(true);
  await expect(res.json()).resolves.toMatchObject({ code: 'email_unverified' });
});

test('an ordinary 403 leaves the sheet closed', async () => {
  expoFetch.mockResolvedValueOnce(forbidden({ 'content-type': 'application/json' }, { error: 'Forbidden' }));
  await fetchToWeb('/api/smart-entry/parse', { method: 'POST' });
  expect(useEmailVerificationStore.getState().open).toBe(false);
});
