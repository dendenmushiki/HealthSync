import React from 'react';
import { cleanup, fireEvent, render as testingLibraryRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useSearchParams } from 'react-router-dom';
import { AuthContext } from '../../context/AuthContext';
import { ThemeProvider } from '../../context/ThemeContext';
import api from '../../services/api/apiClient';
import AdminSettingsPage from './AdminSettingsPage';

jest.mock('../../services/offline/offlineVaultService', () => ({
  changeOfflineVaultCredential: jest.fn().mockResolvedValue({}),
  createOfflineVault: jest.fn().mockResolvedValue({}),
  getOfflineVaultMetadata: jest.fn().mockResolvedValue(null),
  isOfflineVaultUnlocked: jest.fn().mockReturnValue(true),
  unlockOfflineVault: jest.fn().mockResolvedValue({}),
}));

jest.mock('../../services/offline/offlineSessionService', () => ({
  createOfflineSession: jest.fn(),
}));

jest.mock('../../services/api/apiClient', () => ({
  __esModule: true,
  default: {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
  },
}));

const user = {
  user_id: 7,
  username: 'test-user',
  role: 'bhw',
  full_name: 'Test User',
  contact_number: '09171234567',
  email: 'test@example.com',
  device_id: 'device-1',
  offline_pin_enrolled: false,
};
const originalOnLine = window.navigator.onLine;
const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
const connectionRequiredMessage = 'No internet connection. Connect to the internet and try again.';

const render = (ui, options) => testingLibraryRender(
  <ThemeProvider>{ui}</ThemeProvider>,
  options
);

function SettingsUrlProbe() {
  const [params] = useSearchParams();
  return <output data-testid="settings-url">{params.toString()}</output>;
}

beforeEach(() => {
  jest.clearAllMocks();
  api.post.mockResolvedValue({ data: { success: true } });
  api.put.mockResolvedValue({ data: { success: true, data: {} } });
  api.get.mockImplementation((path) => {
    if (path === '/admin-settings/account') {
      return Promise.resolve({
        data: {
          success: true,
          data: {
            profile: { full_name: user.full_name, username: user.username, contact_number: user.contact_number, email: user.email },
            preferences: {},
            loginHistory: [],
          },
        },
      });
    }
    if (path === '/auth/devices') {
      return Promise.resolve({ data: { success: true, data: [] } });
    }
    return Promise.resolve({ data: { success: true, data: {} } });
  });
});

afterEach(() => {
  cleanup();
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: originalOnLine });
  if (originalCreateObjectURL) Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  else delete URL.createObjectURL;
  if (originalRevokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  else delete URL.revokeObjectURL;
  jest.restoreAllMocks();
});

test('loads and saves contact number and email from Profile settings', async () => {
  const updateUser = jest.fn();
  api.put.mockResolvedValue({
    data: {
      success: true,
      data: {
        user_id: user.user_id,
        full_name: user.full_name,
        username: user.username,
        contact_number: '+63 917-555-0101',
        email: 'updated@example.com',
      },
    },
  });
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=profile']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{
        user,
        updateUser,
        logout: jest.fn(),
        unlockOfflineAccess: jest.fn(),
      }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const contactInput = await screen.findByLabelText('Contact number');
  const emailInput = screen.getByLabelText('Email address');
  expect(contactInput).toHaveValue(user.contact_number);
  expect(emailInput).toHaveValue(user.email);

  fireEvent.change(contactInput, { target: { value: '+63 917-555-0101' } });
  fireEvent.change(emailInput, { target: { value: 'updated@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

  await waitFor(() => {
    expect(api.put).toHaveBeenCalledWith('/admin-settings', {
      full_name: user.full_name,
      username: user.username,
      contact_number: '+63 917-555-0101',
      email: 'updated@example.com',
    });
  });
  expect(updateUser).toHaveBeenCalledWith(expect.objectContaining({
    contact_number: '+63 917-555-0101',
    email: 'updated@example.com',
  }));
});

test('opens Settings offline using the signed-in profile without a load alert', async () => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=profile']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  expect(await screen.findByLabelText(/Full name/)).toHaveValue(user.full_name);
  expect(screen.queryByText('Settings couldn’t be loaded')).not.toBeInTheDocument();
  expect(screen.queryByText(connectionRequiredMessage)).not.toBeInTheDocument();
  expect(api.get).not.toHaveBeenCalledWith('/admin-settings/account');
});

test('saves theme changes locally offline and synchronizes them when connectivity returns', async () => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=appearance']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('radio', { name: /Dark/ }));

  expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  expect(JSON.parse(window.localStorage.getItem('hs_preferences')).theme).toBe('dark');
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  expect(api.put).not.toHaveBeenCalledWith('/admin-settings/preferences', expect.anything());

  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
  fireEvent(window, new Event('online'));

  await waitFor(() => {
    expect(api.put).toHaveBeenCalledWith('/admin-settings/preferences', {
      preferences: expect.objectContaining({ theme: 'dark' }),
    });
  });
  await waitFor(() => expect(window.localStorage.getItem('hs_pending_theme_sync_7')).toBeNull());
});

test('saves theme changes to the account immediately while online', async () => {
  api.put.mockImplementation((path, body) => Promise.resolve({
    data: { success: true, data: body.preferences },
  }));
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=appearance']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  fireEvent.click(await screen.findByRole('radio', { name: /Dark/ }));

  await waitFor(() => {
    expect(api.put).toHaveBeenCalledWith('/admin-settings/preferences', {
      preferences: expect.objectContaining({ theme: 'dark' }),
    });
  });
  expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  expect(JSON.parse(window.localStorage.getItem('hs_preferences')).theme).toBe('dark');
});

test('keeps Settings available when the server is unreachable', async () => {
  api.get.mockImplementation((path) => {
    if (path === '/admin-settings/account') {
      return Promise.reject({ code: 'ECONNABORTED', message: 'timeout of 10000ms exceeded' });
    }
    return Promise.resolve({ data: { success: true, data: {} } });
  });
  jest.spyOn(console, 'error').mockImplementation(() => {});

  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=profile']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  expect(await screen.findByLabelText(/Full name/)).toHaveValue(user.full_name);
  expect(screen.queryByText('Settings couldn’t be loaded')).not.toBeInTheDocument();
});

test('alerts when a user attempts to save a PIN while offline', async () => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=security']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const pinGroup = await screen.findByRole('group', { name: 'New account PIN' });
  const confirmationGroup = screen.getByRole('group', { name: 'Confirm new account PIN' });
  fireEvent.paste(within(pinGroup).getByLabelText('PIN digit 1 of 6'), {
    clipboardData: { getData: () => '012345' },
  });
  fireEvent.paste(within(confirmationGroup).getByLabelText('PIN digit 1 of 6'), {
    clipboardData: { getData: () => '012345' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Set up account PIN' }));
  fireEvent.change(await screen.findByLabelText('Current account password'), {
    target: { value: 'healthsync-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save PIN' }));

  expect(await screen.findAllByText(connectionRequiredMessage)).toHaveLength(2);
  expect(api.post).not.toHaveBeenCalled();
});

test('alerts when a user attempts to upload a profile photo while offline', async () => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: jest.fn(() => 'blob:settings-photo') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: jest.fn() });
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=profile']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  fireEvent.change(document.querySelector('input[type="file"]'), {
    target: { files: [new File(['image-data'], 'profile.png', { type: 'image/png' })] },
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Save photo' }));

  expect(await screen.findAllByText(connectionRequiredMessage)).toHaveLength(2);
  expect(api.post).not.toHaveBeenCalledWith('/admin-settings/profile-photo', expect.anything());
});

test('alerts when a user attempts to change their password while offline', async () => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=security']}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const passwordForm = (await screen.findByLabelText('Current password')).closest('form');
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'healthsync-password' } });
  fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'BarangayHealthSync123!' } });
  fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'BarangayHealthSync123!' } });
  fireEvent.submit(passwordForm);

  expect(await screen.findAllByText(connectionRequiredMessage)).toHaveLength(2);
  expect(api.post).not.toHaveBeenCalledWith('/admin-settings/password', expect.anything());
});

test('shows Backup only to Administrator accounts', async () => {
  api.get.mockImplementation((path) => {
    if (path === '/admin-settings/account') {
      return Promise.resolve({
        data: {
          success: true,
          data: {
            profile: { full_name: 'Admin User', username: 'admin', contact_number: '', email: '' },
            preferences: {},
            loginHistory: [],
          },
        },
      });
    }
    if (path === '/admin/backups/status') {
      return Promise.resolve({ data: { success: true, data: {
        lastBackupAt: null,
        daysSinceLastBackup: null,
        rowCountsByArea: {},
        keyHealth: { configured: true, activeKeyId: 'v1' },
        reminder: { enabled: true, thresholdDays: 7, due: true },
      } } });
    }
    if (path === '/admin/backup-settings') {
      return Promise.resolve({ data: { success: true, data: {
        reminderEnabled: true,
        reminderThresholdDays: 7,
        includeUploadsDefault: false,
      } } });
    }
    if (path === '/admin/backups') {
      return Promise.resolve({ data: { success: true, data: { items: [], page: 1, pageSize: 20, total: 0 } } });
    }
    return Promise.resolve({ data: { success: true, data: {} } });
  });

  const admin = { ...user, user_id: 8, username: 'admin', role: 'Administrator', full_name: 'Admin User' };
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=backup']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthContext.Provider value={{ user: admin, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  expect(await screen.findByRole('tab', { name: 'Backup' })).toHaveAttribute('aria-selected', 'true');
  expect(await screen.findByRole('heading', { name: 'Create backup' })).toBeInTheDocument();

  cleanup();
  render(
    <MemoryRouter initialEntries={['/admin-settings?tab=profile']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );
  expect(await screen.findByRole('tab', { name: 'Profile' })).toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Backup' })).not.toBeInTheDocument();
});

test('renders URL-backed keyboard-accessible tabs without the old mini sidebar', async () => {
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=profile']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
        <SettingsUrlProbe />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const tabs = await screen.findByRole('tablist', { name: 'Settings sections' });
  const profileTab = within(tabs).getByRole('tab', { name: 'Profile' });
  expect(profileTab).toHaveAttribute('aria-selected', 'true');
  expect(document.querySelector('.settings-sidebar')).not.toBeInTheDocument();

  fireEvent.keyDown(profileTab, { key: 'ArrowRight' });
  expect(within(tabs).getByRole('tab', { name: 'Appearance' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByTestId('settings-url')).toHaveTextContent('tab=appearance');
});

test('confirms before discarding profile edits when switching tabs', async () => {
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=profile']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{ user, updateUser: jest.fn(), logout: jest.fn(), unlockOfflineAccess: jest.fn() }}>
        <AdminSettingsPage />
        <SettingsUrlProbe />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const fullName = await screen.findByLabelText(/Full name/);
  fireEvent.change(fullName, { target: { value: 'Changed User' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }));
  expect(await screen.findByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(screen.getByRole('tab', { name: 'Profile' })).toHaveAttribute('aria-selected', 'true');

  fireEvent.click(screen.getByRole('tab', { name: 'Appearance' }));
  const discardDialog = await screen.findByRole('dialog', { name: 'Discard changes?' });
  fireEvent.click(within(discardDialog).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Appearance' })).toHaveAttribute('aria-selected', 'true'));
  expect(screen.getByTestId('settings-url')).toHaveTextContent('tab=appearance');

  fireEvent.click(screen.getByRole('tab', { name: 'Profile' }));
  expect(await screen.findByLabelText(/Full name/)).toHaveValue(user.full_name);
});

test('asks for the account password only after PIN confirmation and account PIN setup', async () => {
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=security']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{
        user,
        updateUser: jest.fn(),
        logout: jest.fn(),
        unlockOfflineAccess: jest.fn(),
      }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const pinGroup = await screen.findByRole('group', { name: 'New account PIN' });
  const confirmationGroup = screen.getByRole('group', { name: 'Confirm new account PIN' });
  const pinInput = within(pinGroup).getByLabelText('PIN digit 1 of 6');
  const confirmationInput = within(confirmationGroup).getByLabelText('PIN digit 1 of 6');
  expect(screen.getAllByRole('button', { name: 'Show PIN' })).toHaveLength(2);
  fireEvent.click(within(pinGroup).getByRole('button', { name: 'Show PIN' }));
  expect(pinInput).toHaveAttribute('type', 'text');
  expect(screen.queryByLabelText('Current account password')).not.toBeInTheDocument();

  fireEvent.paste(pinInput, { clipboardData: { getData: () => '012345' } });
  fireEvent.paste(confirmationInput, { clipboardData: { getData: () => '012345' } });
  fireEvent.click(screen.getByRole('button', { name: 'Set up account PIN' }));

  const passwordInput = await screen.findByLabelText('Current account password');
  expect(passwordInput).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Save PIN' })).toBeInTheDocument();
  await waitFor(() => expect(api.post).not.toHaveBeenCalled());
});

test('offers the existing account PIN for a new approved device instead of asking for a different PIN', async () => {
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=security']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{
        user: { ...user, offline_pin_enrolled: false, offline_account_pin_enrolled: true },
        updateUser: jest.fn(),
        logout: jest.fn(),
        unlockOfflineAccess: jest.fn(),
      }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  expect(await screen.findByRole('heading', { name: 'Use account PIN on this device' })).toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'Shared account PIN' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Use account PIN' })).toBeInTheDocument();
  expect(screen.getByText(/Do not create a different PIN/)).toBeInTheDocument();
});

test('verifies a legacy device PIN before promoting it as the shared account PIN', async () => {
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=security']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{
        user: { ...user, offline_pin_enrolled: true },
        updateUser: jest.fn(),
        logout: jest.fn(),
        unlockOfflineAccess: jest.fn().mockResolvedValue(undefined),
      }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const pinGroup = await screen.findByRole('group', { name: 'Current device PIN' });
  const confirmationGroup = screen.getByRole('group', { name: 'Confirm current PIN' });
  fireEvent.paste(within(pinGroup).getByLabelText('PIN digit 1 of 6'), {
    clipboardData: { getData: () => '012345' },
  });
  fireEvent.paste(within(confirmationGroup).getByLabelText('PIN digit 1 of 6'), {
    clipboardData: { getData: () => '012345' },
  });
  fireEvent.change(await screen.findByLabelText('Current account password'), {
    target: { value: 'healthsync-password' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Share this PIN' }));

  await waitFor(() => {
    expect(api.post).toHaveBeenNthCalledWith(1, '/auth/offline-pin/verify', {
      current_password: 'healthsync-password',
      pin: '012345',
      scope: 'promote',
    });
    expect(api.post).toHaveBeenNthCalledWith(2, '/auth/offline-pin', {
      current_password: 'healthsync-password',
      pin: '012345',
      scope: 'account',
    });
  });
});

test('keeps one in-field password visibility control and toggles the password value', async () => {
  render(
    <MemoryRouter
      initialEntries={['/admin-settings?tab=security']}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthContext.Provider value={{
        user,
        updateUser: jest.fn(),
        logout: jest.fn(),
        unlockOfflineAccess: jest.fn(),
      }}>
        <AdminSettingsPage />
      </AuthContext.Provider>
    </MemoryRouter>
  );

  const passwordInput = await screen.findByLabelText('Current password');
  const passwordField = passwordInput.closest('.settings-password-input');
  expect(passwordInput).toHaveAttribute('type', 'password');
  expect(within(passwordField).getAllByRole('button')).toHaveLength(1);

  fireEvent.change(passwordInput, { target: { value: 'healthsync-password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Show current password' }));
  expect(passwordInput).toHaveAttribute('type', 'text');
  expect(screen.getByRole('button', { name: 'Hide current password' })).toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: 'Hide current password' }));
  expect(passwordInput).toHaveAttribute('type', 'password');
});
