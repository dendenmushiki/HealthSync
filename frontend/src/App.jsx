import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AuthProvider, AuthContext } from './context/AuthContext';
import LoginPage from './pages/auth/LoginPage';
import OfflineUnlockScreen from './pages/auth/OfflineUnlockScreen';
import ForcePasswordChangePage from './pages/auth/ForcePasswordChangePage';
import ProtectedRoute from './components/layout/ProtectedRoute';
import OfflineSyncCoordinator from './components/common/OfflineSyncCoordinator';
import ResidentsPage from './pages/residents/ResidentsPage';
import ResidentForm from './pages/residents/ResidentForm';
import ResidentDetails from './pages/residents/ResidentDetails';
import ResidentMedicalRecords from './pages/residents/ResidentMedicalRecords';
import DashboardPage from './pages/dashboard/DashboardPage';
import AdminDashboardPage from './pages/admin/AdminDashboardPage';
import AdminSettingsPage from './pages/admin/AdminSettingsPage';
import HealthRecordsPage from './pages/health-records/HealthRecordsPage';
import HealthRecordDetailPage from './pages/health-records/HealthRecordDetailPage';
import NutritionRecordDetailPage from './pages/health-records/NutritionRecordDetailPage';
import SeniorCitizenDocumentPage from './pages/health-records/SeniorCitizenDocumentPage';
import NutritionPage from './pages/nutrition/NutritionPage';
import SeniorRegistryPage from './pages/senior-citizens/SeniorRegistryPage';
import AuditLogsPage from './pages/audit/AuditLogsPage';
import UserManagementPage from './pages/users/UserManagementPage';
import RoleGuard from './components/layout/RoleGuard';
import SyncStatus from './pages/SyncStatus';
import ReportsPage from './pages/reports/ReportsPage';
import { getProfilePhotoUrl } from './utils/profilePhoto';
import { getRoleLabel } from './utils/roleLabels';
import { formatRelativeTime } from './utils/dateUtils';
import api from './services/api/apiClient';
import {
  Accessibility,
  Activity,
  BarChart3,
  ClipboardList,
  Cloud,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  ScrollText,
  Settings,
  ServerOff,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import useSyncStatus, { SyncStatusProvider } from './services/offline/useSyncStatus';
import {
  getLastOfflineActivity,
  OFFLINE_PIN_IDLE_TIMEOUT_MS,
  getOfflineSession,
  recordOfflineSessionActivity,
} from './services/offline/offlineSessionService';
import { ThemeProvider } from './context/ThemeContext';
import ThemeToggle from './components/common/ThemeToggle';
import { LoginTransitionProvider, useLoginTransition } from './components/auth/LoginTransitionContext';
import './App.css';
import './nutrition.css';
import './pages/dashboard/Dashboard.css';
import './components/common/shared-components.css';
import './pages/residents/ResidentsPageResponsive.css';
import './pages/senior-citizens/SeniorRegistryResponsive.css';
import './pages/health-records/HealthRecordsResponsive.css';

const LAST_ROUTE_PREFIX = 'hs_last_visited_route:';

function isRestorableRoute(route) {
  if (typeof route !== 'string' || !route.startsWith('/') || route.startsWith('//')) return false;
  try {
    const parsed = new URL(route, window.location.origin);
    return parsed.origin === window.location.origin &&
      parsed.pathname !== '/login' &&
      !parsed.pathname.startsWith('/change-password');
  } catch (error) {
    return false;
  }
}

function getLastVisitedRoute(userId) {
  const route = localStorage.getItem(`${LAST_ROUTE_PREFIX}${userId}`);
  return isRestorableRoute(route) ? route : '';
}

const NotAuthorized = () => (
  <div className="container mt-4"><h3>Not authorized</h3><p>You do not have permission to view this page.</p></div>
);

const LegacyMedicalRecordRedirect = ({ recordType }) => {
  const { id } = useParams();
  return <Navigate to={`/residents/${id}/medical-records/${recordType}`} replace />;
};

const LegacyRecordEditRedirect = ({ recordType, sourceTable }) => {
  const { id } = useParams();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  if (searchParams.has('recordId')) searchParams.set('sourceTable', sourceTable);
  const search = searchParams.toString();
  return <Navigate to={`/residents/${id}/medical-records/${recordType}${search ? `?${search}` : ''}`} replace state={location.state} />;
};

const LegacyHealthRecordDetailRedirect = () => {
  const { sourceTable, recordId } = useParams();
  const location = useLocation();
  const type = {
    health_records: 'clinical',
    patient_clinical_records: 'clinical',
    child_health_records: 'child',
    child_records: 'child',
    maternal_records: 'maternal',
    immunization_records: 'immunization'
  }[sourceTable];
  if (!type) return <Navigate to="/health-records" replace />;
  return <Navigate to={`/health-records/${type}/${encodeURIComponent(`${sourceTable}-${recordId}`)}`} replace state={location.state} />;
};

const SidebarIcon = ({ name }) => {
  const icons = {
    dashboard: LayoutDashboard,
    residents: Users,
    senior: Accessibility,
    records: ClipboardList,
    nutrition: Activity,
    reports: BarChart3,
    sync: RefreshCw,
    settings: Settings,
    users: Users,
    audit: ScrollText,
    logout: LogOut,
  };
  const Icon = icons[name] || LayoutDashboard;
  return <Icon className="healthsync-nav-icon" size={19} strokeWidth={1.8} aria-hidden="true" />;
};

function App() {
  return (
    <AuthProvider>
      <Router>
        <AppContent />
      </Router>
    </AuthProvider>
  );
}

export function AppContent() {
  return (
    <ThemeProvider>
      <LoginTransitionProvider>
        <AppContentBody />
      </LoginTransitionProvider>
    </ThemeProvider>
  );
}

function AppContentBody() {
  const location = useLocation();
  const {
    user, loading, updateUser, offlineVaultReady, offlineVaultNeedsUnlock,
    offlineVaultMigrationRequired,
    unlockOfflineAccess,
    offlineVaultError, logout,
    sessionCleanupError,
  } = useContext(AuthContext);
  const isLoginRoute = location.pathname === '/login';
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);

  useEffect(() => {
    const updateNetworkState = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateNetworkState);
    window.addEventListener('offline', updateNetworkState);
    return () => {
      window.removeEventListener('online', updateNetworkState);
      window.removeEventListener('offline', updateNetworkState);
    };
  }, []);

  const offlineGrant = getOfflineSession();
  const offlineAuthorized = Boolean(offlineGrant && user &&
    String(offlineGrant.userId) === String(user.user_id) &&
    offlineGrant.role === user.role &&
    offlineGrant.deviceId === user.device_id &&
    offlineGrant.deviceId === localStorage.getItem('hs_offline_device_id') &&
    user.offline_pin_enrolled && !user.must_change_password && !user.offline_pin_setup_required);

  const userId = user?.user_id;
  useEffect(() => {
    if (userId === undefined || !offlineVaultReady) return;
    const route = `${location.pathname}${location.search}${location.hash}`;
    if (isRestorableRoute(route)) {
      localStorage.setItem(`${LAST_ROUTE_PREFIX}${userId}`, route);
    }
  }, [location.hash, location.pathname, location.search, offlineVaultReady, userId]);

  useEffect(() => {
    const requirePasswordChange = () => {
      if (user && !user.must_change_password) updateUser({ ...user, must_change_password: true });
    };
    window.addEventListener('healthsync:password-change-required', requirePasswordChange);
    return () => window.removeEventListener('healthsync:password-change-required', requirePasswordChange);
  }, [updateUser, user]);

  if (loading) return null;
  if (sessionCleanupError) return <main className="container py-5"><div className="alert alert-danger" role="alert">{sessionCleanupError}</div></main>;
  if (location.pathname === '/change-password') {
    return user ? <ForcePasswordChangePage /> : <Navigate to="/login" replace />;
  }
  if (user?.must_change_password || user?.offline_pin_setup_required) {
    return <Navigate to="/change-password" replace />;
  }
  const needsPinUnlock = Boolean(
    user && !offlineVaultReady && offlineVaultNeedsUnlock && (online || offlineAuthorized)
  );
  const needsOfflineLock = Boolean(
    user && !online && (!offlineAuthorized || !offlineVaultReady)
  );
  const showOfflineUnlock = needsPinUnlock || needsOfflineLock;
  const offlineUnlockScreen = showOfflineUnlock && (
    <OfflineUnlockScreen
      user={user}
      unlockOfflineAccess={unlockOfflineAccess}
      logout={logout}
      online={online}
      authorized={needsPinUnlock || offlineAuthorized}
      migrationRequired={needsPinUnlock && offlineVaultMigrationRequired}
      offlineVaultError={offlineVaultError}
      returnPath={getLastVisitedRoute(user.user_id)}
    />
  );
  if (showOfflineUnlock && isLoginRoute) return offlineUnlockScreen;

  if (isLoginRoute && user && offlineVaultReady) {
    const destination = getLastVisitedRoute(user.user_id) ||
      (user.role === 'admin' ? '/admin-dashboard' : '/dashboard');
    return <Navigate to={destination} replace />;
  }

  if (isLoginRoute) {
    return (
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <>
      <InactivityLockManager />
      <div
        className={showOfflineUnlock ? 'hs-lock-background' : undefined}
        aria-hidden={showOfflineUnlock || undefined}
        inert={showOfflineUnlock}
      >
        <AppShell />
      </div>
      {offlineUnlockScreen}
    </>
  );
}

export function InactivityLockManager() {
  const { user, offlineVaultReady, lockOfflineAccess } = useContext(AuthContext);
  const lastActivityRef = useRef(Date.now());
  const userId = user?.user_id;
  const pinEnrolled = Boolean(user?.offline_pin_enrolled);

  useEffect(() => {
    if (userId === undefined || !offlineVaultReady || !pinEnrolled) return undefined;
    let idleTimer;
    let locked = false;
    const checkInactivity = () => {
      if (locked) return;
      const remaining = OFFLINE_PIN_IDLE_TIMEOUT_MS - (Date.now() - lastActivityRef.current);
      if (remaining <= 0) {
        locked = true;
        lockOfflineAccess({ requirePin: true });
        return;
      }
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(checkInactivity, remaining);
    };
    const recordActivity = () => {
      if (Date.now() - lastActivityRef.current >= OFFLINE_PIN_IDLE_TIMEOUT_MS) {
        checkInactivity();
        return;
      }
      lastActivityRef.current = Date.now();
      recordOfflineSessionActivity(userId, lastActivityRef.current);
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(checkInactivity, OFFLINE_PIN_IDLE_TIMEOUT_MS);
    };
    const activityEvents = ['pointerdown', 'pointermove', 'keydown', 'touchstart', 'wheel', 'click'];
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkInactivity();
    };
    activityEvents.forEach((eventName) => window.addEventListener(eventName, recordActivity, { passive: true }));
    window.addEventListener('focus', checkInactivity);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const savedLastActivity = getLastOfflineActivity(userId);
    lastActivityRef.current = savedLastActivity || Date.now();
    if (savedLastActivity === null) {
      recordOfflineSessionActivity(userId, lastActivityRef.current);
    }
    idleTimer = window.setTimeout(
      checkInactivity,
      Math.max(0, OFFLINE_PIN_IDLE_TIMEOUT_MS - (Date.now() - lastActivityRef.current))
    );
    return () => {
      window.clearTimeout(idleTimer);
      activityEvents.forEach((eventName) => window.removeEventListener(eventName, recordActivity));
      window.removeEventListener('focus', checkInactivity);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [lockOfflineAccess, offlineVaultReady, pinEnrolled, userId]);

  return null;
}

function SessionSyncGuard() {
  const { user, lockOfflineAccess, lockForAccountSwitch } = useContext(AuthContext);
  const navigate = useNavigate();
  const userId = user?.user_id;

  useEffect(() => {
    if (!userId) return undefined;
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('healthsync-session') : null;
    const handleStorage = (event) => {
      if (event.key === 'hs_session_ended' && event.newValue) {
        lockForAccountSwitch();
        navigate('/login', { replace: true });
      }
    };
    const handleChannel = (event) => {
      if (event.data?.type === 'logout') {
        lockForAccountSwitch();
        navigate('/login', { replace: true });
      } else if (event.data?.type === 'lock') {
        lockOfflineAccess({ broadcast: false, requirePin: Boolean(event.data.requirePin) });
      } else if (event.data?.type === 'account-switch') {
        lockForAccountSwitch();
      }
    };
    window.addEventListener('storage', handleStorage);
    channel?.addEventListener('message', handleChannel);
    return () => {
      window.removeEventListener('storage', handleStorage);
      channel?.removeEventListener('message', handleChannel);
      channel?.close();
    };
  }, [lockForAccountSwitch, lockOfflineAccess, navigate, userId]);
  return null;
}

export default App;

function AppShell() {
  return (
    <SyncStatusProvider>
      <AppShellContent />
    </SyncStatusProvider>
  );
}

function AppShellContent() {
  const { user, logout } = useContext(AuthContext);
  const { reportDashboardReady } = useLoginTransition();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [profilePhotoLoadError, setProfilePhotoLoadError] = useState(false);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [syncPopoverOpen, setSyncPopoverOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [pendingDeviceRequests, setPendingDeviceRequests] = useState([]);
  const [deviceRequestsError, setDeviceRequestsError] = useState('');
  const [deviceRequestAction, setDeviceRequestAction] = useState('');
  const deviceRequestsFetchInFlight = useRef(false);
  const [notificationPreferences, setNotificationPreferences] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('hs_preferences') || '{}').notifications || {};
    } catch (error) {
      return {};
    }
  });
  const menuButtonRef = useRef(null);
  const sidebarRef = useRef(null);
  const accountMenuRef = useRef(null);
  const accountMenuButtonRef = useRef(null);
  const pageShellRef = useRef(null);
  const isAdmin = user?.role === 'admin';
  const unreadNotificationCount = notifications.filter((item) => !item.read).length;
  const notificationCount = unreadNotificationCount + pendingDeviceRequests.length;
  const isOfficial = user?.role === 'official' || user?.role === 'barangay_official';
  const closeNavigation = useCallback(() => setNavigationOpen(false), []);
  const syncHeaderState = useSyncStatus();
  const loadPendingDeviceRequests = useCallback(async () => {
    if (!isAdmin || !navigator.onLine || deviceRequestsFetchInFlight.current) return;
    deviceRequestsFetchInFlight.current = true;
    try {
      const response = await api.get('/users/pending-offline-device-requests');
      if (!response.data?.success || !Array.isArray(response.data.data)) {
        throw new Error(response.data?.message || 'Unable to load pending device requests.');
      }
      setPendingDeviceRequests(response.data.data);
      setDeviceRequestsError('');
    } catch (error) {
      console.error('Unable to load pending device requests.', error);
      setDeviceRequestsError(error.response?.data?.message || error.message || 'Unable to load pending device requests.');
    } finally {
      deviceRequestsFetchInFlight.current = false;
    }
  }, [isAdmin]);

  const handleDeviceRequestAction = async (request, action) => {
    const requestKey = `${request.user_id}:${request.device_id}`;
    setDeviceRequestAction(requestKey);
    setDeviceRequestsError('');
    try {
      const response = await api.post(
        `/users/${encodeURIComponent(request.user_id)}/offline-devices/${encodeURIComponent(request.device_id)}/${action}`
      );
      if (!response.data?.success) throw new Error(response.data?.message || `Unable to ${action} this device.`);
      setPendingDeviceRequests((current) => current.filter((item) => (
        String(item.user_id) !== String(request.user_id) || item.device_id !== request.device_id
      )));
      await loadPendingDeviceRequests();
    } catch (error) {
      console.error(`Unable to ${action} pending device request.`, error);
      setDeviceRequestsError(error.response?.data?.message || error.message || `Unable to ${action} this device.`);
    } finally {
      setDeviceRequestAction('');
    }
  };
  const syncConnectivity = syncHeaderState.connectivity || {
    state: syncHeaderState.online ? 'online' : 'offline',
    lastChecked: null,
    lastError: null,
  };
  const syncUnavailable = !syncHeaderState.online;
  const syncHeaderLabel = syncHeaderState.signInRequired
    ? 'Sign in to sync'
    : syncHeaderState.error
      ? 'Unlock to sync'
    : syncHeaderState.syncing
      ? `Syncing ${syncHeaderState.waiting}…`
      : syncConnectivity.state === 'server-unreachable'
        ? 'Can’t reach server'
        : syncUnavailable
          ? 'Offline'
          : syncHeaderState.waiting
            ? `${syncHeaderState.waiting} pending`
            : 'Online / Synced';
  const SyncStatusIcon = syncHeaderState.signInRequired
    ? RefreshCw
    : syncHeaderState.error
      ? WifiOff
    : syncHeaderState.syncing
      ? RefreshCw
      : syncConnectivity.state === 'server-unreachable'
        ? ServerOff
        : syncUnavailable ? WifiOff : Cloud;
  const handleLogout = useCallback(async () => {
    if (syncHeaderState.waiting > 0 &&
        !window.confirm(`${syncHeaderState.waiting} saved change${syncHeaderState.waiting === 1 ? '' : 's'} are still on this device. Sign out without syncing them? The changes will remain on this device.`)) {
      return;
    }
    closeNavigation();
    await logout();
  }, [closeNavigation, logout, syncHeaderState.waiting]);

  useEffect(() => {
    setProfilePhotoLoadError(false);
  }, [user?.profile_photo]);

  useEffect(() => {
    if (!user?.user_id) return;
    try {
      const storedNotifications = JSON.parse(localStorage.getItem(`hs_notifications_${user.user_id}`) || '[]');
      setNotifications(Array.isArray(storedNotifications) ? storedNotifications : []);
      const cached = JSON.parse(localStorage.getItem('hs_preferences') || '{}');
      setNotificationPreferences(cached.notifications || {});
    } catch (error) {
      setNotifications([]);
    }
  }, [user?.user_id]);

  useEffect(() => {
    if (user?.user_id) {
      localStorage.setItem(`hs_notifications_${user.user_id}`, JSON.stringify(notifications.slice(0, 20)));
    }
  }, [notifications, user?.user_id]);

  useEffect(() => {
    const handleOfflineQueue = (event) => navigate('/sync-status', { state: { queuedOperationId: event.detail?.offlineOperationId } });
    const handleOfflineNotification = () => handleNotification({
      detail: {
        category: 'offlineSyncAlerts',
        title: 'Changes queued for sync',
        description: 'Your changes are saved on this device and will synchronize when online.',
        id: `offline-${Date.now()}`,
        createdAt: new Date().toISOString(),
      },
    });
    const handleNotification = (event) => {
      const notification = event.detail;
      if (!user?.user_id || !notification?.category || notificationPreferences[notification.category] === false) return;
      setNotifications((current) => [{ ...notification, read: false }, ...current].slice(0, 20));
    };
    const handlePreferenceUpdate = (event) => {
      if (event.detail?.notifications) setNotificationPreferences(event.detail.notifications);
    };
    window.addEventListener('healthsync:offline-queued', handleOfflineQueue);
    window.addEventListener('healthsync:offline-queued', handleOfflineNotification);
    window.addEventListener('healthsync:notification', handleNotification);
    window.addEventListener('healthsync:preferences-updated', handlePreferenceUpdate);
    return () => {
      window.removeEventListener('healthsync:offline-queued', handleOfflineQueue);
      window.removeEventListener('healthsync:offline-queued', handleOfflineNotification);
      window.removeEventListener('healthsync:notification', handleNotification);
      window.removeEventListener('healthsync:preferences-updated', handlePreferenceUpdate);
    };
  }, [navigate, notificationPreferences, user?.user_id]);

  useEffect(() => {
    if (!user?.user_id || navigator.onLine || notificationPreferences.offlineSyncAlerts === false) return;
    setNotifications((current) => current.some((item) => item.id === 'offline-current')
      ? current
      : [{ id: 'offline-current', category: 'offlineSyncAlerts', title: 'You are offline', description: 'Changes will synchronize when a connection is available.', createdAt: new Date().toISOString(), read: false }, ...current].slice(0, 20));
  }, [notificationPreferences.offlineSyncAlerts, user?.user_id]);

  useEffect(() => {
    if (!isAdmin) {
      setPendingDeviceRequests([]);
      setDeviceRequestsError('');
      return undefined;
    }
    loadPendingDeviceRequests();
    const intervalId = window.setInterval(loadPendingDeviceRequests, 15000);
    window.addEventListener('online', loadPendingDeviceRequests);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('online', loadPendingDeviceRequests);
    };
  }, [isAdmin, loadPendingDeviceRequests]);

  useEffect(() => {
    setNavigationOpen(false);
    setAccountMenuOpen(false);
    if (pageShellRef.current) {
      pageShellRef.current.scrollTop = 0;
      pageShellRef.current.scrollLeft = 0;
    }
  }, [pathname]);

  useEffect(() => {
    if (!navigationOpen) return undefined;

    const previousOverflow = document.body.style.overflow;
    const menuButton = menuButtonRef.current;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeNavigation();
        return;
      }

      if (event.key === 'Tab') {
        const focusableItems = sidebarRef.current?.querySelectorAll('a[href], button:not(:disabled)');
        if (!focusableItems?.length) return;
        const firstItem = focusableItems[0];
        const lastItem = focusableItems[focusableItems.length - 1];

        if (event.shiftKey && (document.activeElement === firstItem || !sidebarRef.current.contains(document.activeElement))) {
          event.preventDefault();
          lastItem.focus();
        } else if (!event.shiftKey && (document.activeElement === lastItem || !sidebarRef.current.contains(document.activeElement))) {
          event.preventDefault();
          firstItem.focus();
        }
      }
    };

    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', handleKeyDown);
    const focusFrame = window.requestAnimationFrame(() => sidebarRef.current?.querySelector('a, button')?.focus());

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      window.cancelAnimationFrame(focusFrame);
      menuButton?.focus();
    };
  }, [closeNavigation, navigationOpen]);

  useEffect(() => {
    if (!accountMenuOpen) return undefined;
    const handlePointerDown = (event) => {
      if (!accountMenuRef.current?.contains(event.target)) setAccountMenuOpen(false);
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
        accountMenuButtonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountMenuOpen]);

  const navGroups = isAdmin
    ? [
        { title: null, items: [{ to: '/admin-dashboard', label: 'Dashboard', icon: 'dashboard' }] },
        { title: 'System', items: [
          { to: '/users', label: 'Users', icon: 'users' },
          { to: '/audit-logs', label: 'Audit Logs', icon: 'audit' },
          { to: '/admin-settings', label: 'Settings', icon: 'settings' }
        ] }
      ]
    : isOfficial
      ? [
          { title: null, items: [{ to: '/dashboard', label: 'Dashboard', icon: 'dashboard' }] },
          { title: 'Monitoring', items: [
            { to: '/reports', label: 'Reports', icon: 'reports' }
          ] },
          { title: 'System', items: [{ to: '/admin-settings', label: 'Settings', icon: 'settings' }] }
        ]
      : [
          { title: null, items: [{ to: '/dashboard', label: 'Dashboard', icon: 'dashboard' }] },
          { title: 'Resident Management', items: [
            { to: '/residents', label: 'Residents', icon: 'residents' },
            { to: '/senior-citizens', label: 'Senior Registry', icon: 'senior' },
            { to: '/health-records', label: 'Health Records', icon: 'records' }
          ] },
          { title: 'Monitoring', items: [
            { to: '/nutrition', label: 'Nutritional Monitoring', icon: 'nutrition' },
            { to: '/reports', label: 'Reports', icon: 'reports' }
          ] },
          { title: 'System', items: [
            { to: '/sync-status', label: 'Sync Status', icon: 'sync' },
            { to: '/admin-settings', label: 'Settings', icon: 'settings' }
          ] }
        ];

  const userDisplayName = user?.username || user?.name || 'User';
  const userAvatar = user?.profile_photo && !profilePhotoLoadError
    ? <img className="healthsync-user-avatar" src={getProfilePhotoUrl(user.profile_photo)} alt="" onError={() => setProfilePhotoLoadError(true)} />
    : <span className="healthsync-user-avatar healthsync-user-avatar-placeholder" aria-hidden="true">{(user?.full_name || user?.username || 'U').charAt(0).toUpperCase()}</span>;

  return (
    <div className={`healthsync-shell ${isAdmin && pathname === '/audit-logs' ? 'audit-admin-shell' : ''}`}>
      <a className="healthsync-skip-link" href="#healthsync-content">Skip to content</a>
      {navigationOpen && <button type="button" className="healthsync-drawer-backdrop" aria-label="Close navigation menu" onClick={closeNavigation} />}
      <aside ref={sidebarRef} className={`healthsync-sidebar ${navigationOpen ? 'is-open' : ''}`} id="healthsync-navigation">
        <div className="healthsync-brand">
          <div className="healthsync-brand-mark">
            <img src="/images/healthsynclogo.png" alt="HealthSync logo" />
          </div>
          <div><div className="healthsync-brand-name">HealthSync</div><small>Community Care</small></div>
        </div>
        <nav className="healthsync-nav" aria-label="Main navigation">
          {navGroups.map((group, groupIndex) => <div className={`healthsync-nav-group ${group.title === 'System' ? 'healthsync-nav-group-system' : ''}`} key={group.title || `main-${groupIndex}`}>
            {group.title && <h2 className="healthsync-nav-group-title">{group.title}</h2>}
            {group.items.map((item) => <NavLink key={item.to} to={item.to} onClick={closeNavigation} className={({ isActive }) => `healthsync-nav-link ${isActive ? 'active' : ''}`}><SidebarIcon name={item.icon} /><span>{item.label}</span>{item.to === '/sync-status' && syncHeaderState.waiting > 0 && <span className="healthsync-sync-badge">{syncHeaderState.waiting}</span>}</NavLink>)}
            {group.title === 'System' && <button type="button" className="healthsync-nav-link healthsync-nav-logout" onClick={handleLogout}><SidebarIcon name="logout" /><span>Logout</span></button>}
          </div>)}
        </nav>
      </aside>
      <div className="healthsync-main">
        <header className="healthsync-topbar">
          <div className="healthsync-topbar-heading">
            <button ref={menuButtonRef} type="button" className="healthsync-mobile-menu" aria-label={navigationOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={navigationOpen} aria-controls="healthsync-navigation" onClick={() => setNavigationOpen((open) => !open)}>
              {navigationOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
            </button>
            <div className="healthsync-topbar-title"><span>Barangay Health Monitoring</span></div>
          </div>
          <div className="healthsync-topbar-user" aria-label={user ? `Signed in as ${user.username || user.name || 'User'}, ${user.role || 'User'}` : 'Account'}>
            <ThemeToggle persistAccount={Boolean(user)} />
            {!isAdmin && !isOfficial && <div className="healthsync-sync-wrap">
              <button type="button" className={`healthsync-sync-chip ${syncUnavailable || syncHeaderState.signInRequired ? 'offline' : 'online'}`} onClick={() => setSyncPopoverOpen((open) => !open)} aria-expanded={syncPopoverOpen} aria-label={`Sync status: ${syncHeaderLabel}`}>
                <SyncStatusIcon aria-hidden="true" />{syncHeaderLabel}
                {syncHeaderState.waiting > 0 && <span className="healthsync-sync-badge">{syncHeaderState.waiting}</span>}
              </button>
              {syncPopoverOpen && <div className="healthsync-sync-popover" role="dialog" aria-label="Connection status">
                <strong>{syncHeaderLabel}</strong>
                <span>Last checked: {syncConnectivity.lastChecked ? new Date(syncConnectivity.lastChecked).toLocaleTimeString() : 'Not checked yet'}</span>
                <span>{syncHeaderState.waiting} pending change{syncHeaderState.waiting === 1 ? '' : 's'}</span>
                {syncConnectivity.lastError && <span>{syncConnectivity.lastError}</span>}
                {syncHeaderState.signInRequired && <span>Sign in again before queued changes can be sent.</span>}
                {syncHeaderState.error && <span>Unlock this account’s encrypted offline queue to continue synchronization.</span>}
                <button type="button" onClick={async () => {
                  const reached = await syncHeaderState.checkNow?.();
                  if (reached && syncHeaderState.waiting > 0) {
                    await syncHeaderState.refresh?.();
                  }
                }}>Check connection now</button>
                <NavLink to="/sync-status" onClick={() => setSyncPopoverOpen(false)}>Open Sync Status</NavLink>
              </div>}
            </div>}
            {user && <div className="healthsync-notification-wrap">
              <button type="button" className="healthsync-notification-button" aria-label={`Notifications${notificationCount ? `, ${notificationCount} unread` : ''}`} aria-expanded={notificationsOpen} onClick={() => { setNotificationsOpen((open) => !open); if (!notificationsOpen) setNotifications((items) => items.map((item) => ({ ...item, read: true }))); }}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
                {notificationCount > 0 && <span className="healthsync-notification-count">{notificationCount}</span>}
              </button>
              {notificationsOpen && <div className="healthsync-notification-panel" role="dialog" aria-label="Notifications">
                <div className="healthsync-notification-heading"><strong>Notifications</strong><button type="button" onClick={() => setNotificationsOpen(false)} aria-label="Close notifications">×</button></div>
                {deviceRequestsError && <p className="healthsync-device-request-error" role="alert">{deviceRequestsError}</p>}
                {pendingDeviceRequests.length > 0 && <ul aria-label="Pending device approvals">
                  {pendingDeviceRequests.map((request) => {
                    const requestKey = `${request.user_id}:${request.device_id}`;
                    const deviceDetails = [
                      request.device_brand,
                      request.device_name,
                      request.platform,
                      request.browser,
                    ].filter(Boolean).join(' · ');
                    return <li className="healthsync-device-request" key={requestKey}>
                      <strong>New device needs approval</strong>
                      <span>{request.full_name || request.username || 'HealthSync user'}{request.username ? ` (@${request.username})` : ''}</span>
                      <span>{deviceDetails || 'Device details unavailable'}</span>
                      <span>IP {request.ip_address || 'unavailable'}</span>
                      <small>Requested {formatRelativeTime(request.last_seen_at) || 'time unavailable'}</small>
                      <div className="healthsync-device-request-actions">
                        <button type="button" disabled={Boolean(deviceRequestAction)} onClick={() => handleDeviceRequestAction(request, 'approve')}>Approve</button>
                        <button type="button" className="is-decline" disabled={Boolean(deviceRequestAction)} onClick={() => handleDeviceRequestAction(request, 'decline')}>Decline</button>
                      </div>
                    </li>;
                  })}
                </ul>}
                {notifications.length > 0 && <ul>{notifications.map((item) => <li key={item.id}><strong>{item.title}</strong><span>{item.description}</span><small>{new Date(item.createdAt).toLocaleString()}</small></li>)}</ul>}
                {!pendingDeviceRequests.length && !notifications.length && !deviceRequestsError && <p className="healthsync-notification-empty">You’re all caught up.</p>}
              </div>}
            </div>}
            {user ? <>
              <div className="healthsync-user-desktop">
                {userAvatar}
                <span className="healthsync-user-name">{userDisplayName}</span>
                <span className="badge bg-primary-subtle text-primary">{pathname === '/audit-logs' ? getRoleLabel(user.role) : user.role || 'User'}</span>
              </div>
              <div className="healthsync-account-menu" ref={accountMenuRef}>
                <button ref={accountMenuButtonRef} type="button" className="healthsync-account-menu-button" aria-label={`Account options for ${userDisplayName}`} aria-haspopup="dialog" aria-expanded={accountMenuOpen} aria-controls="healthsync-account-menu" onClick={() => setAccountMenuOpen((open) => !open)}>
                  {userAvatar}
                </button>
                <div className="healthsync-account-menu-panel" id="healthsync-account-menu" role="dialog" aria-label="Account options" hidden={!accountMenuOpen}>
                  <strong>{user.full_name || userDisplayName}</strong>
                  <span>{pathname === '/audit-logs' ? getRoleLabel(user.role) : user.role || 'User'}</span>
                  <button type="button" onClick={() => { setAccountMenuOpen(false); handleLogout(); }}>Logout</button>
                </div>
              </div>
            </> : <NavLink className="btn btn-sm btn-primary" to="/login">Login</NavLink>}
          </div>
        </header>
        <div ref={pageShellRef} className={`healthsync-page-shell ${pathname.startsWith('/health-records') ? 'health-records-scroll-shell' : ''}`}>
          <main id="healthsync-content" tabIndex="-1" inert={navigationOpen} aria-hidden={navigationOpen} className={`healthsync-content-panel ${pathname.startsWith('/health-records') ? 'health-records-scroll-content' : ''}`}>
            <OfflineSyncCoordinator />
            <Routes>
              <Route path="/admin-dashboard" element={<ProtectedRoute><RoleGuard allowed={['admin']}><AdminDashboardPage onInitialLoad={reportDashboardReady} /></RoleGuard></ProtectedRoute>} />
              <Route path="/admin-settings" element={<ProtectedRoute><RoleGuard allowed={['admin', 'bhw', 'official']}><AdminSettingsPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/dashboard" element={<ProtectedRoute><RoleGuard allowed={['bhw', 'official']}><DashboardPage onInitialLoad={reportDashboardReady} /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><ResidentsPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/new" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><ResidentForm /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><ResidentDetails /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id/medical-records" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><ResidentMedicalRecords /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id/medical-records/:recordType" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><ResidentMedicalRecords /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id/clinical-records-legacy" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><LegacyRecordEditRedirect recordType="clinical" sourceTable="health_records" /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id/child-health-records-legacy" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><LegacyRecordEditRedirect recordType="child" sourceTable="child_health_records" /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id/edit" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><ResidentForm /></RoleGuard></ProtectedRoute>} />
              <Route path="/residents/:id/clinical-records" element={<LegacyMedicalRecordRedirect recordType="clinical" />} />
              <Route path="/residents/:id/child-health" element={<LegacyMedicalRecordRedirect recordType="child" />} />
              <Route path="/health-records" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><HealthRecordsPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/health-records/:sourceTable/:residentId/:recordId" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><LegacyHealthRecordDetailRedirect /></RoleGuard></ProtectedRoute>} />
              <Route path="/health-records/:type/:recordKey" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><HealthRecordDetailPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/nutrition/records/:type/:id" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><NutritionRecordDetailPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/reports" element={<ProtectedRoute><RoleGuard allowed={['bhw', 'official']} denied={['admin']}><ReportsPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/nutrition" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><NutritionPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/operation-timbang" element={<Navigate to="/nutrition?tab=operation-timbang" replace />} />
              <Route path="/adolescent-bmi" element={<Navigate to="/nutrition?tab=bmi-computation&bmi=adolescent" replace />} />
              <Route path="/adult-bmi" element={<Navigate to="/nutrition?tab=bmi-computation&bmi=adult" replace />} />
              <Route path="/senior-citizens" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><SeniorRegistryPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/senior-citizens/new" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><SeniorRegistryPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/senior-citizens/:id/edit" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><SeniorRegistryPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/senior-citizens/records/:id" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><SeniorCitizenDocumentPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/audit-logs" element={<ProtectedRoute><RoleGuard allowed={['admin']}><AuditLogsPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/users" element={<ProtectedRoute><RoleGuard allowed={['admin']}><UserManagementPage /></RoleGuard></ProtectedRoute>} />
              <Route path="/sync-status" element={<ProtectedRoute><RoleGuard allowed={['bhw']}><SyncStatus /></RoleGuard></ProtectedRoute>} />
              <Route path="/not-authorized" element={<NotAuthorized />} />
              <Route path="/" element={<Navigate to={isAdmin ? '/admin-dashboard' : '/dashboard'} replace />} />
            </Routes>
          </main>
        </div>
      </div>
      <SessionSyncGuard />
    </div>
  );
}
