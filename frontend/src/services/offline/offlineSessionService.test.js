import {
  clearOfflineSession,
  createOfflineSession,
  getOfflineSession,
  isOfflineSessionIdleExpired,
  isOfflinePinRequired,
  markOfflineSessionActive,
  OFFLINE_PIN_IDLE_TIMEOUT_MS,
  recordOfflineSessionActivity,
  shouldRequirePinOnSessionStart,
  setOfflinePinRequired,
} from './offlineSessionService';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

test('creates an account- and role-scoped offline authorization grant', () => {
  const grant = createOfflineSession({ userId: 7, role: 'bhw', deviceId: 'device-7' });

  expect(grant).toEqual({
    version: 2,
    userId: '7',
    role: 'bhw',
    deviceId: 'device-7',
    createdAt: expect.any(Number),
  });
  expect(getOfflineSession()).toEqual(grant);
});

test('keeps authorization valid after long periods without an expiry', () => {
  const grant = createOfflineSession({ userId: 7, role: 'bhw', deviceId: 'device-7' });
  localStorage.setItem('hs_offline_session', JSON.stringify({
    ...grant,
    createdAt: Date.now() - 60 * 24 * 60 * 60 * 1000,
  }));

  expect(getOfflineSession()).toEqual(expect.objectContaining({ deviceId: 'device-7' }));
});

test('rejects incomplete grants without silently deleting persisted authorization metadata', () => {
  expect(() => createOfflineSession({ userId: 7, role: '' })).toThrow('valid account, role');
  const legacyGrant = JSON.stringify({
    userId: '7',
    role: 'bhw',
    createdAt: Date.now() - 1000,
    expiresAt: Date.now() - 1,
  });
  localStorage.setItem('hs_offline_session', legacyGrant);

  expect(getOfflineSession()).toBeNull();
  expect(localStorage.getItem('hs_offline_session')).toBe(legacyGrant);
});

test('clears only offline authorization metadata', () => {
  createOfflineSession({ userId: 7, role: 'bhw', deviceId: 'device-7' });
  localStorage.setItem('hs_token', 'server-token');

  clearOfflineSession();

  expect(getOfflineSession()).toBeNull();
  expect(localStorage.getItem('hs_token')).toBe('server-token');
});

test('stores inactivity PIN requirements per account and clears only the requested account', () => {
  setOfflinePinRequired(7, true);
  setOfflinePinRequired(8, true);

  expect(isOfflinePinRequired(7)).toBe(true);
  expect(isOfflinePinRequired(8)).toBe(true);

  setOfflinePinRequired(7, false);

  expect(isOfflinePinRequired(7)).toBe(false);
  expect(isOfflinePinRequired(8)).toBe(true);
});

test('requires a PIN when an active session is reopened in a new tab or after a crash', () => {
  markOfflineSessionActive(7);

  expect(shouldRequirePinOnSessionStart(7, true, 'navigate')).toBe(true);
});

test('does not require a PIN on a same-tab refresh with a restorable unlock', () => {
  markOfflineSessionActive(7);

  expect(shouldRequirePinOnSessionStart(7, true, 'reload')).toBe(false);
});

test('preserves the five-minute inactivity deadline across same-tab refreshes', () => {
  const lastActivity = Date.now() - 10_000;
  recordOfflineSessionActivity(7, lastActivity);

  expect(isOfflineSessionIdleExpired(7, lastActivity + OFFLINE_PIN_IDLE_TIMEOUT_MS - 1)).toBe(false);
  expect(isOfflineSessionIdleExpired(7, lastActivity + OFFLINE_PIN_IDLE_TIMEOUT_MS)).toBe(true);
});

test('clears lifecycle markers when offline authorization is removed', () => {
  createOfflineSession({ userId: 7, role: 'bhw', deviceId: 'device-7' });
  markOfflineSessionActive(7);

  clearOfflineSession();

  expect(shouldRequirePinOnSessionStart(7, true, 'navigate')).toBe(false);
});
