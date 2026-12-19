# HealthSync route manifest

Static inventory of the current worktree, audited on 2026-11-30. No application code was changed.

## Stack and deployment

| Item | Finding |
|---|---|
| UI framework | React 19.2.8, Create React App (`react-scripts` 5.0.1) |
| Router | `react-router-dom` 6.28.0; `BrowserRouter`, no `basename` |
| Build | CRA production output in `frontend/build`; `homepage` is not set |
| API server | Express 5.2.1, JSON API mounted under `/api` |
| API base | Production requires an HTTPS `REACT_APP_API_URL`; development defaults to `http://localhost:5000/api` via `frontend/src/services/api/apiBaseUrl.js` |
| Hosting / SPA fallback | No hosting, proxy, or rewrite configuration was found in the repository. The frontend README says committing the source does not deploy it. Production host behavior and deep-link refresh are therefore **unverified**. |
| Service worker | `frontend/src/index.js:23` calls `unregister()`. `register()` is defined in `frontend/src/serviceWorkerRegistration.js` but no call site was found. See audit finding RA-02. |

## Route definitions

Every `<Route>` in `frontend/src/App.jsx` is eager (no `React.lazy`/`Suspense` route loading was found). The main application routes render in the `AppShell`; `/login` uses the standalone login branch. Password change and offline unlock are global screens selected before the route tree, not `<Route>` entries.

| Path | Screen / behavior | Layout | Access / guard | Parameters and notes |
|---|---|---|---|---|
| `/login` | `LoginPage` | Standalone | Public; login branch | Login destination is chosen from the account role; no original deep-link destination is read. |
| `*` (login branch only) | `Navigate` to `/login` | Standalone | Public | This wildcard does not cover the main shell route tree. |
| `/admin-dashboard` | `AdminDashboardPage` | Shell | Authenticated; Administrator | Dashboard load callback |
| `/admin-settings` | `AdminSettingsPage` | Shell | Authenticated; BHW, Official, Administrator | Account/system settings screen |
| `/dashboard` | `DashboardPage` | Shell | Authenticated; BHW, Official | Dashboard load callback |
| `/residents` | `ResidentsPage` | Shell | Authenticated; BHW | Resident list |
| `/residents/new` | `ResidentForm` | Shell | Authenticated; BHW | Create resident |
| `/residents/:id` | `ResidentDetails` | Shell | Authenticated; BHW | `id` is a resident ID; offline temporary resident IDs are supported here. |
| `/residents/:id/medical-records` | `ResidentMedicalRecords` | Shell | Authenticated; BHW | `id` resident ID |
| `/residents/:id/medical-records/:recordType` | `ResidentMedicalRecords` | Shell | Authenticated; BHW | `recordType`: clinical, child, maternal, immunization |
| `/residents/:id/clinical-records-legacy` | `LegacyRecordEditRedirect` | Shell | Authenticated; BHW | Legacy clinical edit path |
| `/residents/:id/child-health-records-legacy` | `LegacyRecordEditRedirect` | Shell | Authenticated; BHW | Legacy child edit path |
| `/residents/:id/edit` | `ResidentForm` | Shell | Authenticated; BHW | `id` resident ID |
| `/residents/:id/clinical-records` | `LegacyMedicalRecordRedirect` | Shell | Redirect then BHW guard | Legacy clinical records path |
| `/residents/:id/child-health` | `LegacyMedicalRecordRedirect` | Shell | Redirect then BHW guard | Legacy child-health path |
| `/health-records` | `HealthRecordsPage` | Shell | Authenticated; BHW | List |
| `/health-records/:sourceTable/:residentId/:recordId` | `LegacyHealthRecordDetailRedirect` | Shell | Authenticated; BHW | Legacy detail URL; `sourceTable` maps to a record type |
| `/health-records/:type/:recordKey` | `HealthRecordDetailPage` | Shell | Authenticated; BHW | Current detail key parser accepts numeric record IDs |
| `/nutrition/records/:type/:id` | `NutritionRecordDetailPage` | Shell | Authenticated; BHW | Current page accepts numeric record IDs |
| `/reports` | `ReportsPage` | Shell | Authenticated; BHW or Official; Administrator denied | FHSIS/report page |
| `/nutrition` | `NutritionPage` | Shell | Authenticated; BHW | Includes create, edit, details, Operation Timbang and BMI tabs |
| `/operation-timbang` | Redirect to `/nutrition?tab=operation-timbang` | Shell | Destination is BHW-guarded | Legacy alias |
| `/adolescent-bmi` | Redirect to `/nutrition?tab=bmi-computation&bmi=adolescent` | Shell | Destination is BHW-guarded | Legacy alias |
| `/adult-bmi` | Redirect to `/nutrition?tab=bmi-computation&bmi=adult` | Shell | Destination is BHW-guarded | Legacy alias |
| `/senior-citizens` | `SeniorRegistryPage` | Shell | Authenticated; BHW | List |
| `/senior-citizens/new` | `SeniorRegistryPage` | Shell | Authenticated; BHW | Create screen selected by pathname |
| `/senior-citizens/:id/edit` | `SeniorRegistryPage` | Shell | Authenticated; BHW | `id` senior registration ID |
| `/senior-citizens/records/:id` | `SeniorCitizenDocumentPage` | Shell | Authenticated; BHW | `id` senior registration ID |
| `/audit-logs` | `AuditLogsPage` | Shell | Authenticated; Administrator | Audit list/details |
| `/users` | `UserManagementPage` | Shell | Authenticated; Administrator | User list/details |
| `/sync-status` | `SyncStatus` | Shell | Authenticated; BHW | Offline queue/status |
| `/not-authorized` | `NotAuthorized` | Shell | No route-level guard | Displays an access-denied message; does not expose a data page. |
| `/` | `Navigate` to `/admin-dashboard` for admin, otherwise `/dashboard` | Shell | Role-dependent destination | Unauthenticated users subsequently reach `/login` through the target guard. |

### Global screens and guard flow

- `AppContentBody` (`frontend/src/App.jsx:169-198`) serves `/change-password` as a standalone screen for signed-in users; an unauthenticated visitor is sent to `/login`.
- A user with `must_change_password` or `offline_pin_setup_required` is redirected to `/change-password` on other paths.
- When offline vault access needs unlocking, `OfflineUnlockScreen` is shown before the application shell. Its screen is not URL-addressable as a `<Route>`.
- `ProtectedRoute` waits while auth initializes, then checks for a token or a ready authorized offline vault. `RoleGuard` sends missing sessions to `/login` and disallowed roles to `/not-authorized`.
- Route components are not declared lazy.

## Navigation menus

Navigation is configured in `frontend/src/App.jsx:520-539`; menu `NavLink` items are rendered at `:573`. `NavLink` uses its default prefix active matching (no `end` prop), so parent list entries can remain active on child paths.

| Role | Menu entries | Corresponding route access |
|---|---|---|
| BHW | Dashboard `/dashboard`; Residents `/residents`; Senior Registry `/senior-citizens`; Health Records `/health-records`; Nutritional Monitoring `/nutrition`; Reports `/reports`; Sync Status `/sync-status`; Settings `/admin-settings` | All targets are BHW-allowed by the route tree. |
| Official | Dashboard `/dashboard`; Reports `/reports`; Settings `/admin-settings` | All targets are Official-allowed by the route tree. |
| Administrator | Dashboard `/admin-dashboard`; Users `/users`; Audit Logs `/audit-logs`; Settings `/admin-settings` | All targets are Administrator-allowed by the route tree. |
| Each authenticated role | Logout action (button; no route) | Action, not a navigation link. |

Menu and route access are separate hardcoded configurations, not generated from one manifest. No current menu/guard disagreement was found by static comparison.

## Query and hash state

The following are directly read from URL state in production code (not test fixtures):

| Page / feature | URL state read |
|---|---|
| Dashboard | `range`, `from`, `to` |
| Residents | `search`, `status`, `sex`, `sitio`, `classification`, `nutritionStatus`, `sort`, `page`, `pageSize` |
| Resident details | `tab` |
| Resident clinical/child/maternal forms | `recordId`, and `sourceTable` for legacy records |
| Health Records list | `search`, `type`, `from`, `to`, `sort`, `order`, `page`, `pageSize` |
| Nutrition page | `tab`, `bmi` |
| Nutrition records | `page`, `pageSize`, `sort`, `search`, `type`, `status`, `order`, `latestOnly`, `from`, `to`, `record` |
| Reports | `period`, `month`, `quarter`, `year`, `from`, `to`, `drilldown`, `sex` |
| Senior Registry | `search`, `condition`, `ageGroup`, `sitio`, `sort`, `page`, `pageSize`, `highlight` |
| Users | `search`, `role`, `status`, `passwordStatus`, `sort`, `page`, `pageSize`, `drawer`, `user` |
| Audit Logs | `page`, `pageSize`, `event`, `q`, `range`, `from`, `to`, `modules`, `actions`, `userId`, `target_user_id`, `result`, `severity`, `sort` |
| Sync Status | `search`, `status`, `type`, `operation`, `historyScope`, `sort`, `page`, `pageSize`; queued-operation drawer can also arrive in `location.state` |
| Legacy detail/edit redirects | Existing query parameters are carried through; known `recordId` aliases also set their source table. |

No navigation redirect query parameter (`redirect`, `next`, or `returnTo`) was found in login code. `location.state.from` is used for in-app back links, not read from a URL parameter.

## API layer

The frontend Axios client uses `REACT_APP_API_URL` or `http://localhost:5000/api`. The server mounts the following routers in `backend/src/app.js:103-121`; each relative route below is prefixed by its mount path. The frontend service modules were statically compared against these router declarations; no method/path mismatch was verified.

| API prefix | Backend endpoints (method + relative path) |
|---|---|
| `/api/auth` | `POST /login`, `POST /offline-status`, `POST /logout`, `POST /change-password`, `POST /complete-offline-setup`, `POST /offline-pin/verify`, `POST /offline-pin`, `POST /offline-pin/verify-password`, `GET /devices`, `POST /devices/:deviceId/revoke`, `GET /me` |
| `/api/residents` | `GET /`, `GET /stats`, `GET /sitios`, `GET /:id/summary`, `GET /:id`, `POST /`, `PUT /:id`, `POST /:id/photo`, `DELETE /:id/photo`, `DELETE /:id` |
| `/api/health-records` | `GET /`, `GET /overview`, `GET /details/:sourceTable/:recordId`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/child-health` | `GET /`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/resident-medical-records` | `GET /`, `GET /:residentId/:recordType`, `GET /:residentId/:recordType/:recordId`, `POST /:residentId/:recordType`, `PUT /:residentId/:recordType/:recordId`, `DELETE /:residentId/:recordType/:recordId` |
| `/api/operation-timbang` | `GET /`, `GET /previous/:residentId`, `GET /:id`, `POST /calculate`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/adolescent-bmi` | `GET /`, `POST /preview`, `GET /previous/:residentId`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/adult-bmi` | `GET /`, `GET /previous/:residentId`, `GET /:id`, `POST /preview`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/nutrition` | `GET /records`, `GET /records/export`, `GET /records/:type/:id` |
| `/api/senior-citizens` | `GET /`, `GET /eligible-residents/search`, `GET /next-id`, `GET /:id`, `POST /`, `PUT /:id`, `DELETE /:id` |
| `/api/dashboard` | `GET /summary`, `GET /recent-activity`, `GET /nutrition`, `GET /bmi`, `GET /admin-summary` |
| `/api/reports` | `GET /monthly`, `GET /fhsis`, `GET /fhsis/remarks`, `PUT /fhsis/remarks`, `GET /fhsis/drilldown`, `GET /nutrition`, `GET /operation-timbang`, `GET /adolescent-bmi`, `GET /adult-bmi` |
| `/api/audit` | `GET /options`, `GET /summary`, `GET /export`, `GET /`, `GET /stats`, `GET /:id` |
| `/api/users` | `GET /`, `GET /check-username`, `POST /`, `POST /:id/reset-password`, `POST /:id/reset-offline-pin`, `POST /:id/deactivate`, `POST /:id/reactivate`, `POST /:id/unlock`, `POST /:id/logout-all`, `PUT /:id`, `PATCH /:id/status`, `GET /:id`, `GET /:userId/offline-devices`, `POST /:userId/offline-devices/:deviceId/:action` |
| `/api/admin-settings` | `PUT /`, `GET /account`, `PUT /preferences`, `POST /password`, `POST /sessions/revoke-all`, `GET /activity.csv`, `POST /profile-photo`, `DELETE /profile-photo` |
| `/api/sync` | `GET /activity/:id`, `GET /activity`, `POST /` |
| API health | `GET /api/health` |

The UI calls endpoints through services under `frontend/src/services/api/` and `frontend/src/services/auth/`; its default API root is `/api`. Backend router declarations were checked for authentication/role middleware. Sensitive data routers apply server-side authentication and role authorization; frontend guards are not the authority. The additional file `backend/src/routes/healthFormRoutes.js` is not mounted by `backend/src/app.js`, and no frontend `/health-forms` call was found.

## Static assets and external links

- Public image references found in application code: `/images/healthsynclogo.png`, `/images/estanciaseallogo.png`, `/images/greetings%20image.jpeg`. The matching files exist in `frontend/public/images/` with exact case; URL-decoded `greetings image.jpeg` is the on-disk filename.
- CRA shell references `/favicon.ico`, `/logo192.png`, and `/manifest.json`; all exist in `frontend/public/`.
- The manifest sets `start_url` to `"."`; the app has no configured subpath basename.
- `/service-worker.js` and `/offline.html` exist in `frontend/public/`, but the worker's precache path `/static/js/bundle.js` does not match the current build's hashed `main.1499cea2.js` asset.
- The only public external UI URL found was Google Fonts in `frontend/public/index.html:9`; HEAD returned HTTP 200 on 2026-11-30. No `_blank` links, `javascript:` links, or empty `href="#"` links were found.
- No dynamic document-title update was found; the HTML shell title remains `HealthSync`.

