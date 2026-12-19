import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import api from '../../services/api/apiClient';
import BackupTab from './BackupTab';

jest.mock('../../services/api/apiClient', () => ({
  __esModule: true,
  default: { get: jest.fn() },
}));

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

beforeEach(() => {
  jest.clearAllMocks();
  URL.createObjectURL = jest.fn(() => 'blob:healthsync-backup');
  URL.revokeObjectURL = jest.fn();
  api.get.mockImplementation((path) => {
    if (path === '/admin/backups/status') {
      return Promise.resolve({ data: { success: true, data: { lastBackupAt: null } } });
    }
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  });
});

afterEach(() => {
  cleanup();
  if (originalCreateObjectURL) Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  else delete URL.createObjectURL;
  if (originalRevokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  else delete URL.revokeObjectURL;
  jest.restoreAllMocks();
});

test('shows only the SQL backup date and download action', async () => {
  render(<BackupTab />);

  expect(await screen.findByRole('heading', { name: 'Database Backup' })).toBeInTheDocument();
  expect(screen.getByText('Last Backup Date')).toBeInTheDocument();
  expect(await screen.findByText('Never')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Download Backup' })).toBeInTheDocument();
  expect(screen.queryByText(/reminder|verify a backup|restore database|\.hsbak/i)).not.toBeInTheDocument();
});

test('downloads the SQL response using the server-provided filename', async () => {
  const clickedFilenames = [];
  jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function recordDownload() {
    clickedFilenames.push(this.download);
  });
  api.get.mockImplementation((path) => {
    if (path === '/admin/backups/status') {
      return Promise.resolve({ data: { success: true, data: { lastBackupAt: null } } });
    }
    if (path === '/admin/backups/download') {
      return Promise.resolve({
        data: new Blob(['-- HealthSync SQL backup'], { type: 'application/sql' }),
        headers: {
          'content-disposition': 'attachment; filename="healthsync-backup-2026-12-20.sql"',
          'x-backup-created-at': '2026-12-20T02:00:00.000Z',
        },
      });
    }
    return Promise.reject(new Error(`Unexpected API request: ${path}`));
  });
  render(<BackupTab />);

  fireEvent.click(await screen.findByRole('button', { name: 'Download Backup' }));
  await waitFor(() => expect(clickedFilenames).toEqual(['healthsync-backup-2026-12-20.sql']));

  expect(api.get).toHaveBeenCalledWith('/admin/backups/download', expect.objectContaining({
    responseType: 'blob',
  }));
  expect(URL.createObjectURL).toHaveBeenCalled();
  expect(screen.getByText((content) => content.includes('2026'))).toBeInTheDocument();
});

test('shows a clear error if SQL download fails', async () => {
  api.get.mockImplementation((path) => path === '/admin/backups/status'
    ? Promise.resolve({ data: { success: true, data: { lastBackupAt: null } } })
    : Promise.reject({ response: { status: 503, data: { message: 'Backup temporarily unavailable.' } } }));
  render(<BackupTab />);

  fireEvent.click(await screen.findByRole('button', { name: 'Download Backup' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side.');
});
