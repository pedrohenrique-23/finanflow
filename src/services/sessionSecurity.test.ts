import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INACTIVITY_TIMEOUT_MS,
  SESSION_LAST_ACTIVITY_KEY,
  SESSION_USER_KEY,
  StorageLike,
  clearSessionStorage,
  isSessionInactive,
  purgeLegacyPersistentAuth,
  readSessionUser,
  touchSessionActivity,
  writeSessionUser,
} from './sessionSecurity.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    get length() {
      return map.size;
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
  };
}

test('isSessionInactive checks inactivity threshold accurately', () => {
  const base = 1_700_000_000_000;
  assert.equal(isSessionInactive(null, base), false);
  assert.equal(isSessionInactive(base, base + INACTIVITY_TIMEOUT_MS - 1), false);
  assert.equal(isSessionInactive(base, base + INACTIVITY_TIMEOUT_MS), true);
  assert.equal(isSessionInactive(base, base + INACTIVITY_TIMEOUT_MS + 60_000), true);
});

test('readSessionUser keeps active user across page refresh and expires inactive session', () => {
  const sessionStore = createMemoryStorage();
  const base = 1_700_000_000_000;
  const sampleUser = { id: 'user-1', email: 'pedro@example.com', displayName: 'Pedro' };

  writeSessionUser(sessionStore, sampleUser, base);

  // Within timeout (e.g. 10 minutes later): stays logged in
  const active = readSessionUser<typeof sampleUser>(sessionStore, base + 10 * 60 * 1000);
  assert.deepEqual(active, { user: sampleUser, expired: false });

  // After 30 minutes of inactivity (e.g. PC sleep or restored tab): expires and clears session
  const expired = readSessionUser<typeof sampleUser>(sessionStore, base + INACTIVITY_TIMEOUT_MS);
  assert.deepEqual(expired, { user: null, expired: true });
  assert.equal(sessionStore.getItem(SESSION_USER_KEY), null);
  assert.equal(sessionStore.getItem(SESSION_LAST_ACTIVITY_KEY), null);
});

test('touchSessionActivity throttles rapid events and updates after throttle window', () => {
  const sessionStore = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  assert.equal(touchSessionActivity(sessionStore, t0, 15_000), t0);
  // 5 seconds later: throttled, timestamp stays at t0
  assert.equal(touchSessionActivity(sessionStore, t0 + 5_000, 15_000), t0);
  // 16 seconds later: updated
  assert.equal(touchSessionActivity(sessionStore, t0 + 16_000, 15_000), t0 + 16_000);
  assert.equal(sessionStore.getItem(SESSION_LAST_ACTIVITY_KEY), String(t0 + 16_000));
});

test('purgeLegacyPersistentAuth removes only persistent auth keys and keeps app cache', () => {
  const localStore = createMemoryStorage({
    [SESSION_USER_KEY]: '{"id":"user-1"}',
    'sb-krlijnvhfeoggrhxamdn-auth-token': '{"access_token":"jwt"}',
    'sb-krlijnvhfeoggrhxamdn-auth-token-code-verifier': 'verifier',
    'finanflow_cloud_merged_user-1': 'true',
    'finanflow_data_user-1_cards': '[]',
    finanflow_supabase_url: 'https://example.supabase.co',
  });

  purgeLegacyPersistentAuth(localStore);

  assert.equal(localStore.getItem(SESSION_USER_KEY), null);
  assert.equal(localStore.getItem('sb-krlijnvhfeoggrhxamdn-auth-token'), null);
  assert.equal(localStore.getItem('sb-krlijnvhfeoggrhxamdn-auth-token-code-verifier'), null);
  assert.equal(localStore.getItem('finanflow_cloud_merged_user-1'), 'true');
  assert.equal(localStore.getItem('finanflow_data_user-1_cards'), '[]');
  assert.equal(localStore.getItem('finanflow_supabase_url'), 'https://example.supabase.co');
});

test('clearSessionStorage clears both sessionStorage and legacy localStorage auth', () => {
  const sessionStore = createMemoryStorage({
    [SESSION_USER_KEY]: '{"id":"user-1"}',
    [SESSION_LAST_ACTIVITY_KEY]: '1700000000000',
  });
  const localStore = createMemoryStorage({
    [SESSION_USER_KEY]: '{"id":"user-1"}',
    'sb-abc-auth-token': 'secret',
  });

  clearSessionStorage(sessionStore, localStore);

  assert.equal(sessionStore.getItem(SESSION_USER_KEY), null);
  assert.equal(sessionStore.getItem(SESSION_LAST_ACTIVITY_KEY), null);
  assert.equal(localStore.getItem(SESSION_USER_KEY), null);
  assert.equal(localStore.getItem('sb-abc-auth-token'), null);
});
