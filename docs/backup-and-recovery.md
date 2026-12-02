# HealthSync Backup and Recovery

## Encrypted backups

Only Administrators can create and verify backups in the HealthSync web app. The app streams an encrypted `.hsbak` file to the Admin browser and does not keep a server copy.

Set a 32-byte base64 encryption key:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Store the value in `BACKUP_ENCRYPTION_KEY` and save the key itself in a password manager and a separate safe location. Store `BACKUP_ENCRYPTION_KEY_ID` as a stable key identifier, for example `v1`. For key rotation, keep old keys in `BACKUP_ENCRYPTION_KEYRING` as a JSON object mapping key IDs to base64 keys.

Losing the key makes every backup encrypted under that key unrecoverable. Never commit the key or put it in logs, URLs, backup metadata, or audit records.

Apply the backup metadata migration once:

```powershell
cd backend
npm run migrate:backups
npm test
```

Set `TRUST_PROXY=true` on Render or another trusted TLS-terminating proxy. The backup endpoints require HTTPS.

## Restore into a new database

The restore script is developer-only. It is not a web endpoint and cannot write to the live database.

The target database must be completely empty. The script:

1. Refuses a target matching the live `DB_HOST`, `DB_PORT`, and `DB_NAME`, or matching `LIVE_DATABASE_URL`/`DATABASE_URL`.
2. Decrypts and authenticates the backup with `BACKUP_ENCRYPTION_KEY` or `BACKUP_ENCRYPTION_KEYRING`.
3. Refuses backups from a newer or older unsupported schema.
4. Rechecks the static HealthSync table and column whitelist.
5. Creates only whitelisted tables with the static restore schema.
6. Inserts rows in foreign-key-safe table order using parameterized batches.
7. Verifies each restored row count against the authenticated manifest.
8. Restores uploads only when `--uploads-dir` is supplied.

Example:

```powershell
cd backend
npm run restore:backup -- --file C:\safe-location\healthsync-backup.hsbak --target "mysql://user:password@new-host:4000/healthsync_recovery" --uploads-dir C:\safe-location\healthsync-uploads
```

Use `RESTORE_TARGET_DATABASE_URL` instead of `--target` if preferred:

```powershell
$env:RESTORE_TARGET_DATABASE_URL="mysql://user:password@new-host:4000/healthsync_recovery"
npm run restore:backup -- --file C:\safe-location\healthsync-backup.hsbak
```

For a TiDB Cloud TLS target, add `?ssl=true` to the URL and set `RESTORE_DB_SSL_CA_PATH` to the local CA certificate file.

Dry-run validation changes nothing:

```powershell
npm run restore:backup -- --file C:\safe-location\healthsync-backup.hsbak --target "mysql://user:password@new-host:4000/healthsync_recovery" --dry-run
```

## Recovery checklist

1. Stop or isolate the live application before changing database targets.
2. Create a TiDB Cloud instance and leave its database completely empty.
3. Verify the downloaded `.hsbak` file with the app verification tool.
4. Confirm the backup key is available in a separate safe environment.
5. Run the restore script with `--dry-run`.
6. Run the restore and confirm the row counts printed by the script.
7. Restore uploads to a private folder outside the web root if they are included.
8. Test login and representative read paths against the new database.
9. Point the app to the new database using `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`, and `DB_SSL_CA_PATH`.
10. Restart the app and verify the new instance before making it public.

## Key rotation

Generate a new key and key ID, then set `BACKUP_ENCRYPTION_KEYRING` to include both old and new IDs. Set `BACKUP_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY_ID` to the new key and ID. Existing backups remain verifiable while their old key remains in the keyring.
