// The sign-in token must be PROVEN to be in the Keychain: write -> read back -> compare, one retry on a
// miss, and when it still fails keep the user signed in (memory) and report it — never crash, never
// leave an unhandled rejection (that is what took iOS 26 down).
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';
import { persistAuth, __resetPersistAuthForTests } from './persistAuth';
import { useAuthStore } from './store';
import { authKey, secureStoreOptions } from './secureStore';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afu',
}));
jest.mock('@/utils/queryClient', () => ({ queryClient: { clear: jest.fn() } }));
jest.mock('./sessionCleanup', () => ({
  ...jest.requireActual('./sessionCleanup'),
  cleanUpAfterIdentityChange: jest.fn(),
}));
const mockTrack = jest.fn();
jest.mock('@/telemetry/track', () => ({ track: (...a) => mockTrack(...a) }));

const AUTH = { jwt: 'aaa.bbb.ccc', user: { id: 7 } };
const STORED = JSON.stringify(AUTH);
const diag = () => mockTrack.mock.calls.filter(([n]) => n === 'auth_diag').map(([, p]) => p.kind);

// AppState: capture the foreground listener so a test can "bring the app back".
let appStateListeners = [];
const bringToForeground = async (state = 'active') => {
  for (const fn of [...appStateListeners]) fn(state);
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  jest.clearAllMocks();
  __resetPersistAuthForTests();
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((type, fn) => {
    appStateListeners.push(fn);
    return { remove: () => (appStateListeners = appStateListeners.filter((f) => f !== fn)) };
  });
  SecureStore.setItemAsync.mockResolvedValue(undefined);
  SecureStore.deleteItemAsync.mockResolvedValue(undefined);
  SecureStore.getItemAsync.mockResolvedValue(STORED);
  useAuthStore.setState({ auth: null });
});

test('writes with the pinned Keychain options, reads back with the SAME ones, and reports ok', async () => {
  await expect(persistAuth(AUTH)).resolves.toBe('ok');

  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(authKey, STORED, secureStoreOptions);
  expect(SecureStore.getItemAsync).toHaveBeenCalledWith(authKey, secureStoreOptions);
  expect(diag()).toEqual(['keychain_ok']);
});

test('a read-back MISMATCH triggers exactly one retry; a retry that sticks is reported as retried_ok', async () => {
  SecureStore.getItemAsync.mockResolvedValueOnce(null).mockResolvedValueOnce(STORED);

  await expect(persistAuth(AUTH)).resolves.toBe('retried_ok');

  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
  expect(diag()).toEqual(['keychain_retried_ok']);
});

test('a mismatch that persists after the retry is reported (keychain_readback_mismatch) and does not throw', async () => {
  SecureStore.getItemAsync.mockResolvedValue('something-else');

  await expect(persistAuth(AUTH)).resolves.toBe('readback_mismatch');

  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2); // one retry, not more
  expect(diag()).toEqual(['keychain_readback_mismatch']);
});

test('a Keychain WRITE failure retries once, then reports keychain_write_failed without crashing', async () => {
  SecureStore.setItemAsync.mockRejectedValue(new Error('errSecInteractionNotAllowed'));

  await expect(persistAuth(AUTH)).resolves.toBe('write_failed');

  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled();
  expect(diag()).toEqual(['keychain_write_failed']);
});

test('a SYNCHRONOUS throw from the native module is contained too', async () => {
  SecureStore.setItemAsync.mockImplementation(() => {
    throw new Error('TurboModule rethrow');
  });

  await expect(persistAuth(AUTH)).resolves.toBe('write_failed');
  expect(diag()).toEqual(['keychain_write_failed']);
});

test('no token, id or email ever reaches telemetry', async () => {
  SecureStore.setItemAsync.mockRejectedValue(new Error('boom'));
  await persistAuth(AUTH);
  const sent = JSON.stringify(mockTrack.mock.calls);
  expect(sent).not.toContain('aaa.bbb.ccc');
  expect(sent).not.toContain('"id"');
});

test('a retry never resurrects a session the user already left', async () => {
  SecureStore.getItemAsync.mockResolvedValue(null); // mismatch…
  await expect(persistAuth(AUTH, { isCurrent: () => false })).resolves.toBe('superseded');

  expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1); // …but no retry
  // signed out meanwhile -> make sure the Keychain does not keep the session
  expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(authKey, secureStoreOptions);
});

describe('one more try when the app comes back to the foreground', () => {
  test('both tries failed: the write is tried again on the next foreground and the recovery is reported', async () => {
    SecureStore.setItemAsync.mockRejectedValueOnce(new Error('locked')).mockRejectedValueOnce(new Error('locked'));

    await expect(persistAuth(AUTH)).resolves.toBe('write_failed');
    expect(appStateListeners).toHaveLength(1);

    await bringToForeground('background'); // not a foreground: nothing happens yet
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);

    await bringToForeground('active');
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(3);
    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(authKey, STORED, secureStoreOptions);
    expect(diag()).toEqual(['keychain_write_failed', 'keychain_saved_on_resume']);
    expect(appStateListeners).toHaveLength(0); // one-shot
  });

  test('a foreground try that fails again stays quiet (the failure was already reported) and does not loop', async () => {
    SecureStore.setItemAsync.mockRejectedValue(new Error('locked'));

    await persistAuth(AUTH);
    await bringToForeground();
    await bringToForeground();

    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(3);
    expect(diag()).toEqual(['keychain_write_failed']);
    expect(appStateListeners).toHaveLength(0);
  });

  test('no foreground retry for a session the user left in the meantime', async () => {
    SecureStore.setItemAsync.mockRejectedValueOnce(new Error('x')).mockRejectedValueOnce(new Error('x'));
    let current = true;

    await persistAuth(AUTH, { isCurrent: () => current });
    current = false; // signed out / switched account
    await bringToForeground();

    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2);
    expect(diag()).toEqual(['keychain_write_failed']);
  });

  test('a successful save never waits for the foreground', async () => {
    await persistAuth(AUTH);
    expect(AppState.addEventListener).not.toHaveBeenCalled();
  });

  test('a newer failed session replaces the older pending retry (one listener, newest token)', async () => {
    const NEWER = { jwt: 'ddd.eee.fff', user: { id: 7 } };
    SecureStore.setItemAsync
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('x'))
      .mockRejectedValueOnce(new Error('x'));
    SecureStore.getItemAsync.mockResolvedValue(JSON.stringify(NEWER));

    await persistAuth(AUTH);
    await persistAuth(NEWER);
    expect(appStateListeners).toHaveLength(1);

    await bringToForeground();
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(5);
    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(authKey, JSON.stringify(NEWER), secureStoreOptions);
  });
});

test('every auth_diag kind the app sends is one the telemetry registry accepts (else it is silently dropped)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { AUTH_DIAG_KINDS } = require('@/telemetry/registry');
  const dir = __dirname;
  const sent = new Set();
  for (const f of fs.readdirSync(dir)) {
    if (!/\.(js|jsx)$/.test(f) || /\.test\./.test(f)) continue;
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/trackAuthDiag\(\s*'([a-z0-9_]+)'/g)) sent.add(m[1]);
  }
  expect(sent.size).toBeGreaterThan(3);
  expect([...sent].filter((k) => !AUTH_DIAG_KINDS.includes(k))).toEqual([]);
});

describe('through the real store', () => {
  test('setAuth stays signed in (memory) when the Keychain keeps failing, and does not throw or reject', async () => {
    SecureStore.setItemAsync.mockRejectedValue(new Error('denied'));
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);

    expect(() => useAuthStore.getState().setAuth(AUTH)).not.toThrow();
    expect(useAuthStore.getState().auth).toMatchObject(AUTH);

    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(diag()).toEqual(['keychain_write_failed']);
    expect(useAuthStore.getState().auth).toMatchObject(AUTH);
  });

  test('signing out right after signing in wins: the retry is skipped and the Keychain ends up empty', async () => {
    SecureStore.getItemAsync.mockResolvedValue(null);
    useAuthStore.getState().setAuth(AUTH);
    useAuthStore.getState().setAuth(null);

    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(1);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
    expect(useAuthStore.getState().auth).toBeNull();
  });
});
