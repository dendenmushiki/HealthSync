import React, { useCallback, useEffect, useState } from 'react';
import { DatabaseBackup, Loader2, XCircle } from 'lucide-react';
import api from '../../services/api/apiClient';
import { getFriendlyError } from '../../utils/apiErrorMessages';

const formatDate = (value) => {
  if (!value) return 'Never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
};

const BackupTab = () => {
  const [lastBackupAt, setLastBackupAt] = useState(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const response = await api.get('/admin/backups/status');
      if (!response.data?.success) {
        throw new Error(response.data?.message || 'Unable to load the last backup date.');
      }
      setLastBackupAt(response.data.data?.lastBackupAt || null);
      setErrorMessage('');
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => { loadStatus(); }, [loadStatus]);

  const downloadBackup = async () => {
    setDownloading(true);
    setErrorMessage('');
    try {
      const response = await api.get('/admin/backups/download', {
        responseType: 'blob',
        timeout: 15 * 60 * 1000,
      });
      const disposition = response.headers?.['content-disposition'] || '';
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1]
        || `healthsync-backup-${new Date().toLocaleDateString('en-CA')}.sql`;
      const blob = response.data instanceof Blob
        ? response.data
        : new Blob([response.data], { type: 'application/sql' });
      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 1000);
      setLastBackupAt(response.headers?.['x-backup-created-at'] || new Date().toISOString());
    } catch (error) {
      setErrorMessage(getFriendlyError(error));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="hs-backup-tab" aria-label="Backup settings">
      <section className="hs-settings-card hs-backup-card">
        <header className="hs-settings-card-heading">
          <span className="hs-settings-icon-tile" aria-hidden="true">
            <DatabaseBackup size={19} strokeWidth={1.8} />
          </span>
          <div className="hs-settings-card-copy">
            <h2>Database Backup</h2>
          </div>
        </header>

        <div className="hs-backup-last-date">
          <strong>Last Backup Date</strong>
          <span role={statusLoading ? 'status' : undefined}>
            {statusLoading ? 'Loading…' : formatDate(lastBackupAt)}
          </span>
        </div>

        <button
          type="button"
          className="hs-settings-primary-button hs-backup-download-button"
          onClick={downloadBackup}
          disabled={downloading}
        >
          {downloading
            ? <><Loader2 size={17} className="hs-settings-spin" aria-hidden="true" /> Generating database backup…</>
            : <><DatabaseBackup size={17} aria-hidden="true" /> Download Backup</>}
        </button>

        {errorMessage && (
          <div className="hs-backup-inline-error" role="alert">
            <XCircle size={17} aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}
      </section>
    </div>
  );
};

export default BackupTab;
