import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  DatabaseBackup,
  FileCheck2,
  History,
  Info,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import api from '../../services/api/apiClient';
import Pagination from '../../components/common/Pagination';
import { getFriendlyError } from '../../utils/apiErrorMessages';

const SettingCard = ({ title, description, icon: Icon = DatabaseBackup, children, className = '' }) => (
  <section className={`hs-settings-card ${className}`}>
    <header className="hs-settings-card-heading">
      <span className="hs-settings-icon-tile" aria-hidden="true"><Icon size={19} strokeWidth={1.8} /></span>
      <div className="hs-settings-card-copy"><h2>{title}</h2><p>{description}</p></div>
    </header>
    {children}
  </section>
);

const formatDate = (value) => {
  if (!value) return 'Never';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
};

const formatBytes = (value) => {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
};

const StatusBadge = ({ status }) => {
  const normalized = String(status || 'unknown').toLowerCase();
  const Icon = normalized === 'completed' ? CheckCircle2 : normalized === 'failed' ? XCircle : Loader2;
  return <span className={`hs-backup-status hs-backup-status--${normalized}`}><Icon size={13} aria-hidden="true" />{normalized}</span>;
};

const StatCard = ({ icon: Icon, label, value, detail, tone = '' }) => (
  <article className={`hs-backup-stat ${tone}`}>
    <span className="hs-backup-stat-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.8} /></span>
    <div><strong>{value}</strong><span>{label}</span><small>{detail}</small></div>
  </article>
);

const BackupTab = () => {
  const [status, setStatus] = useState(null);
  const [statusError, setStatusError] = useState('');
  const [statusLoading, setStatusLoading] = useState(true);
  const [settings, setSettings] = useState(null);
  const [savedSettings, setSavedSettings] = useState(null);
  const [settingsError, setSettingsError] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [history, setHistory] = useState({ items: [], page: 1, pageSize: 20, total: 0 });
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const [historyPage, setHistoryPage] = useState(1);
  const [includeUploads, setIncludeUploads] = useState(false);
  const [creating, setCreating] = useState(false);
  const [progress, setProgress] = useState({ percent: 0, step: 'Preparing' });
  const [createError, setCreateError] = useState('');
  const [createSuccess, setCreateSuccess] = useState('');
  const [toast, setToast] = useState('');
  const [verifyFile, setVerifyFile] = useState(null);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyResult, setVerifyResult] = useState(null);
  const [dragActive, setDragActive] = useState(false);
  const verifyInputRef = useRef(null);

  const showToast = (message) => {
    setToast(message);
  };

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError('');
    try {
      const [statusResponse, settingsResponse] = await Promise.all([
        api.get('/admin/backups/status'),
        api.get('/admin/backup-settings'),
      ]);
      if (!statusResponse.data?.success) throw new Error(statusResponse.data?.message || 'Unable to load backup status.');
      if (!settingsResponse.data?.success) throw new Error(settingsResponse.data?.message || 'Unable to load backup settings.');
      setStatus(statusResponse.data.data);
      setSettings(settingsResponse.data.data);
      setSavedSettings(settingsResponse.data.data);
      setIncludeUploads(Boolean(settingsResponse.data.data.includeUploadsDefault));
    } catch (error) {
      setStatusError(getFriendlyError(error));
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const params = { page: historyPage, limit: 20 };
      if (historyStatus) params.status = historyStatus;
      const response = await api.get('/admin/backups', { params });
      if (!response.data?.success) throw new Error(response.data?.message || 'Unable to load backup history.');
      setHistory(response.data.data);
    } catch (error) {
      setHistoryError(getFriendlyError(error));
    } finally {
      setHistoryLoading(false);
    }
  }, [historyPage, historyStatus]);

  useEffect(() => { loadStatus(); }, [loadStatus]);
  useEffect(() => { loadHistory(); }, [loadHistory]);
  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(''), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!creating) return undefined;
    const warnBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [creating]);

  const createBackup = async () => {
    setCreating(true);
    setCreateError('');
    setCreateSuccess('');
    setProgress({ percent: 8, step: 'Preparing secure snapshot' });
    try {
      const response = await api.post('/admin/backups', { includeUploads }, {
        responseType: 'blob',
        timeout: 15 * 60 * 1000,
        onDownloadProgress: (event) => {
          if (event.total) setProgress({
            percent: Math.min(92, Math.max(12, Math.round((event.loaded / event.total) * 92))),
            step: event.loaded < event.total ? 'Encrypting and exporting database' : 'Finishing backup',
          });
        },
      });
      const disposition = response.headers?.['content-disposition'] || '';
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename = match?.[1] || `healthsync-backup-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}.hsbak`;
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setProgress({ percent: 100, step: 'Download ready' });
      setCreateSuccess(`${filename} · ${formatBytes(blob.size)}`);
      showToast(`Backup downloaded: ${filename}`);
      await Promise.all([loadStatus(), loadHistory()]);
    } catch (error) {
      setCreateError(getFriendlyError(error));
      setProgress({ percent: 0, step: 'Backup failed' });
    } finally {
      setCreating(false);
    }
  };

  const saveReminderSettings = async () => {
    if (!settings) return;
    setSettingsSaving(true);
    setSettingsError('');
    try {
      const response = await api.put('/admin/backup-settings', settings);
      if (!response.data?.success) throw new Error(response.data?.message || 'Unable to save backup reminder settings.');
      setSettings(response.data.data);
      setSavedSettings(response.data.data);
      showToast('Backup reminder settings saved.');
    } catch (error) {
      setSettingsError(getFriendlyError(error));
    } finally {
      setSettingsSaving(false);
    }
  };

  const reminderChanged = settings && savedSettings && JSON.stringify(settings) !== JSON.stringify(savedSettings);
  const lastBackupAt = status?.lastBackupAt;
  const daysSince = status?.daysSinceLastBackup;
  const threshold = settings?.reminderThresholdDays || status?.reminder?.thresholdDays || 7;
  const overdueTone = daysSince === null ? 'hs-backup-stat--danger'
    : daysSince >= threshold * 2 ? 'hs-backup-stat--danger'
      : daysSince >= threshold ? 'hs-backup-stat--warning' : '';

  const selectVerifyFile = (file) => {
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.hsbak')) {
      setVerifyFile(file);
      setVerifyResult(null);
    } else {
      setVerifyFile(null);
      setVerifyResult({ valid: false, reason: 'Choose a HealthSync .hsbak backup file.' });
    }
  };

  const verifyBackup = async () => {
    if (!verifyFile) return;
    setVerifyBusy(true);
    setVerifyResult(null);
    try {
      const form = new FormData();
      form.append('backup', verifyFile);
      const response = await api.post('/admin/backups/verify', form, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: 2 * 60 * 1000,
      });
      if (!response.data?.success) throw new Error(response.data?.message || 'The backup could not be verified.');
      setVerifyResult({ valid: true, ...response.data.data });
      showToast('Backup file verified.');
    } catch (error) {
      setVerifyResult({
        valid: false,
        reason: getFriendlyError(error),
      });
    } finally {
      setVerifyBusy(false);
    }
  };

  const copyNamingConvention = async () => {
    try {
      await navigator.clipboard.writeText('healthsync-backup-YYYY-MM-DD-HHmm.hsbak');
      showToast('Backup naming convention copied.');
    } catch (error) {
      showToast('Clipboard access is unavailable.');
    }
  };

  const keyMissing = status && status.keyHealth && !status.keyHealth.configured;

  return (
    <div className="hs-backup-tab" aria-label="Backup settings">
      {statusLoading ? (
        <div className="hs-settings-skeleton-stack" role="status" aria-label="Loading backup status">
          <span className="hs-settings-skeleton-card" />
          <span className="hs-settings-skeleton-card" />
        </div>
      ) : (
        <>
          <SettingCard title="Backup safety" description="Protect resident and account data before you create a backup." icon={ShieldCheck} className="hs-backup-callout-card">
            <div className="hs-backup-callouts">
              <div className="hs-backup-callout hs-backup-callout--info"><ShieldCheck size={19} aria-hidden="true" /><p><strong>Backups contain resident data and are encrypted.</strong> Keep your encryption key safe. Store backups somewhere other than this server.</p></div>
              <div className="hs-backup-callout hs-backup-callout--warning"><AlertTriangle size={19} aria-hidden="true" /><p><strong>Your database host keeps automatic backups for only a short time.</strong> Download backups regularly.</p></div>
            </div>
            {statusError && <div className="hs-backup-inline-error" role="alert"><AlertTriangle size={17} aria-hidden="true" /><span>{statusError}</span><button type="button" onClick={loadStatus}>Retry</button></div>}
            {keyMissing && <div className="hs-backup-inline-error hs-backup-inline-error--key" role="alert"><XCircle size={17} aria-hidden="true" /><span><strong>Encryption key setup required.</strong> Configure BACKUP_ENCRYPTION_KEY and BACKUP_ENCRYPTION_KEY_ID on the server. Do not paste or share the key here.</span></div>}
          </SettingCard>

          <section className="hs-backup-status-grid" aria-label="Backup status">
            <StatCard icon={History} label="Last backup" value={lastBackupAt ? formatRelativeBackup(lastBackupAt) : 'Never'} detail={lastBackupAt ? formatDate(lastBackupAt) : 'Create a first backup'} />
            <StatCard icon={AlertTriangle} label="Days since last backup" value={daysSince === null ? '—' : String(daysSince)} detail={`${threshold}-day reminder threshold`} tone={overdueTone} />
            <StatCard icon={Users} label="Data summary" value={`${Object.values(status?.rowCountsByArea || {}).reduce((sum, value) => sum + Number(value || 0), 0).toLocaleString()} rows`} detail="Database rows across HealthSync" />
            <StatCard icon={status?.reminder?.due ? AlertTriangle : CheckCircle2} label="Reminder status" value={status?.reminder?.due ? 'Due' : 'On schedule'} detail={status?.reminder?.enabled ? `Enabled · ${threshold} days` : 'Disabled'} tone={status?.reminder?.due ? 'hs-backup-stat--warning' : ''} />
          </section>

          <SettingCard title="Create backup" description="Generate an encrypted .hsbak file and download it to this computer." icon={DatabaseBackup}>
            <div className="hs-backup-create-row">
              <label className="hs-settings-switch-row hs-backup-upload-switch" htmlFor="backup-include-uploads">
                <span className="hs-settings-row-icon" aria-hidden="true"><Upload size={18} /></span>
                <span className="hs-settings-switch-copy"><strong>Include uploaded files</strong><span>Include profile photos and files in the backup. Off by default.</span></span>
                <input id="backup-include-uploads" className="hs-settings-switch" type="checkbox" role="switch" checked={includeUploads} onChange={(event) => setIncludeUploads(event.target.checked)} disabled={creating} />
              </label>
              <button type="button" className="hs-settings-primary-button hs-backup-create-button" onClick={createBackup} disabled={creating || Boolean(keyMissing)}>
                {creating ? <><Loader2 size={17} className="hs-settings-spin" /> Creating backup…</> : <><DatabaseBackup size={17} aria-hidden="true" /> Create and download backup</>}
              </button>
            </div>
            {(creating || progress.percent > 0) && <div className="hs-backup-progress" role="progressbar" aria-label="Backup creation progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress.percent}>
              <div className="hs-backup-progress-head"><span>{progress.step}</span><strong>{progress.percent}%</strong></div>
              <div className="hs-backup-progress-track"><span style={{ width: `${progress.percent}%` }} /></div>
            </div>}
            {createError && <div className="hs-backup-inline-error" role="alert"><XCircle size={17} aria-hidden="true" /><span>{createError}</span><button type="button" onClick={createBackup} disabled={creating}>Retry</button></div>}
            {createSuccess && <div className="hs-backup-success" role="status"><CheckCircle2 size={18} aria-hidden="true" /><div><strong>Backup downloaded</strong><span>{createSuccess}</span></div></div>}
            {createSuccess && <div className="hs-backup-checklist"><strong>Save it in a second place:</strong><span>An external drive or private cloud storage.</span></div>}
          </SettingCard>

          <SettingCard title="Verify a backup file" description="Authentication and integrity checks do not change any live data." icon={FileCheck2}>
            <div
              className={`hs-backup-dropzone${dragActive ? ' is-active' : ''}`}
              onDragOver={(event) => { event.preventDefault(); setDragActive(true); }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(event) => { event.preventDefault(); setDragActive(false); selectVerifyFile(event.dataTransfer.files?.[0]); }}
            >
              <Upload size={22} aria-hidden="true" />
              <strong>{verifyFile ? verifyFile.name : 'Drop a .hsbak file here'}</strong>
              <span>or choose a file from this computer</span>
              <input ref={verifyInputRef} type="file" accept=".hsbak" onChange={(event) => selectVerifyFile(event.target.files?.[0])} hidden />
              <button type="button" className="hs-settings-secondary-button" onClick={() => verifyInputRef.current?.click()}><Upload size={16} aria-hidden="true" /> Choose file</button>
            </div>
            {verifyFile && <button type="button" className="hs-settings-primary-button hs-backup-verify-button" onClick={verifyBackup} disabled={verifyBusy}>{verifyBusy ? <><Loader2 size={16} className="hs-settings-spin" /> Verifying…</> : <><FileCheck2 size={16} aria-hidden="true" /> Verify backup</>}</button>}
            {verifyResult && <div className={`hs-backup-verify-result ${verifyResult.valid ? 'is-valid' : 'is-invalid'}`} role={verifyResult.valid ? 'status' : 'alert'}>
              {verifyResult.valid ? <CheckCircle2 size={20} aria-hidden="true" /> : <XCircle size={20} aria-hidden="true" />}
              <div>
                <strong>{verifyResult.valid ? 'Backup valid' : 'Backup invalid'}</strong>
                {verifyResult.valid ? <>
                  <span>Created: {formatDate(verifyResult.createdAt)}</span>
                  <span>Schema: {verifyResult.schemaVersion} · App: {verifyResult.appVersion}</span>
                  <span>Contents: Database{verifyResult.includesUploads ? ' and uploaded files' : ' only'}</span>
                  <span>{Object.values(verifyResult.tableCounts || {}).reduce((sum, value) => sum + Number(value || 0), 0).toLocaleString()} table rows verified</span>
                </> : <span>{verifyResult.reason}</span>}
              </div>
            </div>}
          </SettingCard>

          <SettingCard title="Reminders" description="Configure stale-backup warnings and the default download contents." icon={AlertTriangle}>
            {settings ? <>
              <label className="hs-settings-switch-row" htmlFor="backup-reminder-enabled">
                <span className="hs-settings-row-icon" aria-hidden="true"><AlertTriangle size={18} /></span>
                <span className="hs-settings-switch-copy"><strong>Enable backup reminders</strong><span>Warn after a backup becomes overdue.</span></span>
                <input id="backup-reminder-enabled" className="hs-settings-switch" type="checkbox" role="switch" checked={Boolean(settings.reminderEnabled)} onChange={(event) => setSettings((current) => ({ ...current, reminderEnabled: event.target.checked }))} />
              </label>
              <div className="hs-backup-reminder-fields">
                <div className="hs-settings-field"><label htmlFor="backup-reminder-days">Reminder threshold (days)</label><input id="backup-reminder-days" className="hs-settings-control" type="number" min="1" max="60" value={settings.reminderThresholdDays} onChange={(event) => setSettings((current) => ({ ...current, reminderThresholdDays: Number(event.target.value) }))} /></div>
                <label className="hs-settings-switch-row" htmlFor="backup-include-default">
                  <span className="hs-settings-switch-copy"><strong>Include uploaded files by default</strong><span>Used for future backup downloads.</span></span>
                  <input id="backup-include-default" className="hs-settings-switch" type="checkbox" role="switch" checked={Boolean(settings.includeUploadsDefault)} onChange={(event) => setSettings((current) => ({ ...current, includeUploadsDefault: event.target.checked }))} />
                </label>
              </div>
              {settingsError && <div className="hs-backup-inline-error" role="alert"><AlertTriangle size={17} /><span>{settingsError}</span></div>}
              {reminderChanged && <div className="hs-settings-savebar hs-backup-savebar" role="region" aria-label="Unsaved backup reminder changes"><span className="hs-settings-unsaved-label"><i /> Unsaved changes</span><div className="hs-settings-savebar-actions"><button type="button" className="hs-settings-secondary-button" onClick={() => setSettings(savedSettings)}><RefreshCw size={16} /> Discard</button><button type="button" className="hs-settings-primary-button" onClick={saveReminderSettings} disabled={settingsSaving}>{settingsSaving ? <><Loader2 size={16} className="hs-settings-spin" /> Saving…</> : <><Save size={16} /> Save changes</>}</button></div></div>}
            </> : <div className="hs-backup-inline-error" role="alert"><AlertTriangle size={17} /><span>{settingsError || 'Reminder settings are unavailable.'}</span><button type="button" onClick={loadStatus}>Retry</button></div>}
          </SettingCard>

          <SettingCard title="How to recover" description="Recovery is performed outside the live web application." icon={ShieldCheck}>
            <ol className="hs-backup-recovery-list">
              <li><strong>Within the database host’s retention window, use its own restore.</strong><span>Restore to a new instance, then verify the data before changing the app.</span></li>
              <li><strong>Ask the developer to run the restore script.</strong><span>Use the downloaded .hsbak file and matching encryption key; the target database must be empty.</span></li>
              <li><strong>Point the application to the new database.</strong><span>Only change the app after testing login and representative health-record flows.</span></li>
            </ol>
            <div className="hs-backup-naming"><code>healthsync-backup-YYYY-MM-DD-HHmm.hsbak</code><button type="button" className="hs-settings-secondary-button" onClick={copyNamingConvention}><Copy size={16} aria-hidden="true" /> Copy</button></div>
            <div className="hs-backup-info-link"><Info size={16} aria-hidden="true" /><span>Recovery documentation: <code>docs/backup-and-recovery.md</code></span></div>
          </SettingCard>

          <SettingCard title="Backup history" description="Metadata only. Downloaded backup files are kept by the administrator." icon={History}>
            <div className="hs-backup-history-toolbar">
              <label htmlFor="backup-history-status">Status</label>
              <select id="backup-history-status" className="hs-settings-control" value={historyStatus} onChange={(event) => { setHistoryPage(1); setHistoryStatus(event.target.value); }}>
                <option value="">All statuses</option>
                <option value="completed">Completed</option>
                <option value="running">Running</option>
                <option value="failed">Failed</option>
              </select>
              <button type="button" className="hs-settings-secondary-button" onClick={loadHistory} disabled={historyLoading}><RefreshCw size={16} aria-hidden="true" /> Refresh</button>
            </div>
            {historyLoading ? <div className="hs-settings-skeleton-stack" role="status"><span className="hs-settings-skeleton-card" /></div> : historyError ? <div className="hs-backup-inline-error" role="alert"><AlertTriangle size={17} /><span>{historyError}</span><button type="button" onClick={loadHistory}>Retry</button></div> : history.items.length === 0 ? <div className="hs-settings-empty-state"><DatabaseBackup size={24} aria-hidden="true" /><strong>No backups yet</strong><span>Create the first encrypted backup when you are ready.</span><button type="button" className="hs-settings-primary-button" onClick={createBackup} disabled={creating}><DatabaseBackup size={16} /> Create backup</button></div> : <>
              <div className="hs-backup-history-desktop table-responsive">
                <table className="hs-settings-history-table">
                  <thead><tr><th>Date</th><th>Status</th><th>Size</th><th>Created by</th><th>Contents</th></tr></thead>
                  <tbody>{history.items.map((item) => <tr key={item.id}>
                    <td>{formatDate(item.createdAt)}</td>
                    <td><StatusBadge status={item.status} /></td>
                    <td>{formatBytes(item.sizeBytes)}</td>
                    <td>{item.createdByUserId}<span className="hs-backup-role-chip">Administrator</span></td>
                    <td>{item.includesUploads ? 'Database + uploads' : 'Database'}</td>
                  </tr>)}</tbody>
                </table>
              </div>
              <div className="hs-backup-history-mobile">{history.items.map((item) => <article key={item.id}><div><strong>{formatDate(item.createdAt)}</strong><StatusBadge status={item.status} /></div><dl><div><dt>Size</dt><dd>{formatBytes(item.sizeBytes)}</dd></div><div><dt>Created by</dt><dd>{item.createdByUserId} · Administrator</dd></div><div><dt>Contents</dt><dd>{item.includesUploads ? 'Database + uploads' : 'Database'}</dd></div></dl></article>)}</div>
              <Pagination currentPage={history.page} totalPages={Math.max(1, Math.ceil(history.total / history.pageSize))} first={history.total ? ((history.page - 1) * history.pageSize) + 1 : 0} last={Math.min(history.page * history.pageSize, history.total)} total={history.total} itemLabel="backups" onPageChange={setHistoryPage} compact />
            </>}
            <p className="hs-backup-history-note">The history shows only that a backup was made and when, not the files, which are kept by the administrator.</p>
          </SettingCard>
        </>
      )}
      {toast && <div className="hs-settings-toast" role="status"><CheckCircle2 size={18} aria-hidden="true" />{toast}</div>}
    </div>
  );
};

const formatRelativeBackup = (value) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
  if (seconds < 604800) return `${Math.floor(seconds / 86400)} days ago`;
  return date.toLocaleDateString();
};

export default BackupTab;
