export const SESSION_USER_KEY = 'finanflow_current_user';
export const SESSION_LAST_ACTIVITY_KEY = 'finanflow_last_activity_at';
export const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutos
export const ACTIVITY_THROTTLE_MS = 15 * 1000; // 15 segundos
export const INACTIVITY_CHECK_INTERVAL_MS = 30 * 1000; // 30 segundos
export const SESSION_EXPIRED_MESSAGE =
  'Sua sessão foi encerrada após 30 minutos de inatividade por segurança.';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export function getLastActivityTimestamp(sessionStore: StorageLike): number | null {
  try {
    const raw = sessionStore.getItem(SESSION_LAST_ACTIVITY_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function isSessionInactive(
  lastActivityAt: number | null,
  now: number = Date.now(),
  timeoutMs: number = INACTIVITY_TIMEOUT_MS
): boolean {
  if (lastActivityAt === null || !Number.isFinite(lastActivityAt)) {
    return false;
  }
  return now - lastActivityAt >= timeoutMs;
}

export function touchSessionActivity(
  sessionStore: StorageLike,
  now: number = Date.now(),
  throttleMs: number = ACTIVITY_THROTTLE_MS
): number {
  const prev = getLastActivityTimestamp(sessionStore);
  if (prev !== null && throttleMs > 0 && now - prev < throttleMs) {
    return prev;
  }
  try {
    sessionStore.setItem(SESSION_LAST_ACTIVITY_KEY, String(now));
  } catch {}
  return now;
}

export function purgeLegacyPersistentAuth(localStore: StorageLike): void {
  try {
    localStore.removeItem(SESSION_USER_KEY);
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStore.length; i += 1) {
      const k = localStore.key(i);
      if (k && /^sb-.*-auth-token/.test(k)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      localStore.removeItem(k);
    }
  } catch {}
}

export function readSessionUser<T>(
  sessionStore: StorageLike,
  now: number = Date.now(),
  timeoutMs: number = INACTIVITY_TIMEOUT_MS
): { user: T | null; expired: boolean } {
  try {
    const raw = sessionStore.getItem(SESSION_USER_KEY);
    if (!raw) {
      return { user: null, expired: false };
    }

    const lastActivity = getLastActivityTimestamp(sessionStore);
    if (isSessionInactive(lastActivity, now, timeoutMs)) {
      sessionStore.removeItem(SESSION_USER_KEY);
      sessionStore.removeItem(SESSION_LAST_ACTIVITY_KEY);
      return { user: null, expired: true };
    }

    const parsed = JSON.parse(raw) as T;
    if (lastActivity === null) {
      sessionStore.setItem(SESSION_LAST_ACTIVITY_KEY, String(now));
    }
    return { user: parsed, expired: false };
  } catch {
    return { user: null, expired: false };
  }
}

export function writeSessionUser<T>(
  sessionStore: StorageLike,
  user: T,
  now: number = Date.now()
): void {
  try {
    sessionStore.setItem(SESSION_USER_KEY, JSON.stringify(user));
    if (getLastActivityTimestamp(sessionStore) === null) {
      sessionStore.setItem(SESSION_LAST_ACTIVITY_KEY, String(now));
    }
  } catch {}
}

export function clearSessionStorage(
  sessionStore: StorageLike,
  localStore?: StorageLike
): void {
  try {
    sessionStore.removeItem(SESSION_USER_KEY);
    sessionStore.removeItem(SESSION_LAST_ACTIVITY_KEY);
  } catch {}
  if (localStore) {
    purgeLegacyPersistentAuth(localStore);
  }
}
