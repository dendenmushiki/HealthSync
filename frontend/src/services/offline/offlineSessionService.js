const KEY = 'hs_offline_session';
const PIN_LOCK_PREFIX = 'hs_offline_pin_required:';
const ACTIVE_SESSION_PREFIX = 'hs_offline_session_active:';
const TAB_SESSION_PREFIX = 'hs_offline_tab_session:';
const LAST_ACTIVITY_PREFIX = 'hs_offline_last_activity:';
export const OFFLINE_PIN_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

function accountKey(prefix, userId) {
  const ownerId = String(userId ?? '').trim();
  if (!ownerId) throw new Error('A valid account is required for offline session state.');
  return `${prefix}${ownerId}`;
}

function getNavigationType() {
  if (typeof window === 'undefined') return 'navigate';
  return window.performance?.getEntriesByType?.('navigation')?.[0]?.type || 'navigate';
}

export function createOfflineSession({ userId, role, deviceId }) {
  const ownerId = String(userId ?? '').trim();
  const accountRole = typeof role === 'string' ? role.trim() : '';
  const device = typeof deviceId === 'string' ? deviceId.trim() : '';
  if (!ownerId || !accountRole || !device) {
    throw new Error('A valid account, role, and authorized device are required for offline authorization.');
  }
  const activeDevice = localStorage.getItem('hs_offline_device_id');
  if (activeDevice && activeDevice !== device) {
    throw new Error('Offline authorization does not match this device.');
  }
  if (!activeDevice) localStorage.setItem('hs_offline_device_id', device);
  const data = { version: 2, userId: ownerId, role: accountRole, deviceId: device, createdAt: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(data));
  return data;
}

export function getOfflineSession() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return null;
  try {
    const obj = JSON.parse(raw);
    if (!obj || obj.version !== 2 || !obj.userId || typeof obj.role !== 'string' ||
        typeof obj.deviceId !== 'string' || !Number.isFinite(obj.createdAt)) return null;
    return obj;
  } catch (error) {
    return null;
  }
}

export function clearOfflineSession() {
  const session = getOfflineSession();
  if (session) {
    localStorage.removeItem(accountKey(ACTIVE_SESSION_PREFIX, session.userId));
    sessionStorage.removeItem(accountKey(TAB_SESSION_PREFIX, session.userId));
    sessionStorage.removeItem(accountKey(LAST_ACTIVITY_PREFIX, session.userId));
  }
  localStorage.removeItem(KEY);
}

export function isOfflinePinRequired(userId) {
  return localStorage.getItem(accountKey(PIN_LOCK_PREFIX, userId)) === 'true';
}

export function setOfflinePinRequired(userId, required) {
  const key = accountKey(PIN_LOCK_PREFIX, userId);
  if (required) localStorage.setItem(key, 'true');
  else localStorage.removeItem(key);
}

export function shouldRequirePinOnSessionStart(
  userId,
  hasRestorableSessionUnlock,
  navigationType = getNavigationType()
) {
  const wasActive = localStorage.getItem(accountKey(ACTIVE_SESSION_PREFIX, userId)) === 'true';
  const sameTabRefresh = navigationType === 'reload' &&
    sessionStorage.getItem(accountKey(TAB_SESSION_PREFIX, userId)) === 'true' &&
    hasRestorableSessionUnlock;
  return !sameTabRefresh && (wasActive || !hasRestorableSessionUnlock);
}

export function markOfflineSessionActive(userId) {
  localStorage.setItem(accountKey(ACTIVE_SESSION_PREFIX, userId), 'true');
  sessionStorage.setItem(accountKey(TAB_SESSION_PREFIX, userId), 'true');
  recordOfflineSessionActivity(userId);
}

export function getLastOfflineActivity(userId) {
  const timestamp = Number(sessionStorage.getItem(accountKey(LAST_ACTIVITY_PREFIX, userId)));
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : null;
}

export function recordOfflineSessionActivity(userId, timestamp = Date.now()) {
  sessionStorage.setItem(accountKey(LAST_ACTIVITY_PREFIX, userId), String(timestamp));
}

export function isOfflineSessionIdleExpired(userId, now = Date.now()) {
  const lastActivity = getLastOfflineActivity(userId);
  return lastActivity !== null && now - lastActivity >= OFFLINE_PIN_IDLE_TIMEOUT_MS;
}

const offlineSessionService = {
  createOfflineSession,
  getOfflineSession,
  clearOfflineSession,
  isOfflinePinRequired,
  setOfflinePinRequired,
  shouldRequirePinOnSessionStart,
  markOfflineSessionActive,
  getLastOfflineActivity,
  recordOfflineSessionActivity,
  isOfflineSessionIdleExpired,
};

export default offlineSessionService;
