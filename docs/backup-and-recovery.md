# HealthSync Database Backup

Administrators can download a SQL snapshot from **Settings → Backup → Download Backup**. The generated `healthsync-backup-YYYY-MM-DD.sql` file contains dynamically discovered base-table definitions and records from the configured HealthSync database. It is streamed to the administrator's browser and is not stored on the application server.

The export uses the backend's centralized MySQL/TiDB connection pool, including its configured TLS verification for TiDB Cloud. No backup encryption key or additional database connection settings are required. Store the downloaded file securely because it contains sensitive resident and health information.

The Backup tab displays the date of the most recently completed SQL backup. Backup generation and status are restricted to active Administrators and require HTTPS through the existing backup security middleware.

## Restore support

In-app SQL restoration is not implemented in this phase. Validate downloaded SQL files against a separate staging TiDB database using an administrator-controlled process. Do not execute an unreviewed SQL file against the live database.

The existing command-line restore script and encrypted `.hsbak` tooling remain in the repository for compatibility with previously generated archives; the web Backup tab no longer creates or verifies `.hsbak` files.
