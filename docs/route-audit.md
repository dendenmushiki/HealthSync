# HealthSync route and link audit

**Audit date:** 2026-11-30  
**Scope:** Static read-only review of the current worktree, frontend route/link/query/assets, service worker, frontend API services, Express API mounts/routes, and available frontend test suite. No application files were changed. No live login or real-data crawl was attempted.

## Executive summary

- 33 JSX `<Route>` nodes: 31 application-shell route nodes plus the standalone login route and a wildcard that exists only in the login branch. `/change-password` and offline unlock are global screens, not route nodes.
- 130 path-bearing search matches across 31 JSX files under `frontend/src`. This is a raw pattern count (includes route definitions and tests), not a count of unique links.
- Verified findings: **0 Critical, 2 High, 4 Medium, 2 Low**. One additional deployment fact is unverified.
- No dead internal navigation target was proven by static comparison of the route list and the discovered literal navigation targets. No role/menu mismatch or frontend/backend method-path mismatch was verified.
- External Google Fonts HEAD check returned **200**. Referenced local image, favicon, manifest, and offline shell files exist with the checked case.
- Frontend tests: **58 suites passed, 3 failed; 314 tests passed, 7 failed (321 total)**. Failures are existing account-PIN status expectation, `ThemeProvider` context in four offline-unlock tests, and two dashboard heading expectations. This is the current dirty worktree baseline, not a route-specific test result.
- No Playwright/Cypress dependency was found. A manual role-by-route checklist is provided in `docs/route-qa-checklist.md`.

## Findings

| ID | Severity | Type | Location | What is wrong / evidence | Impact | Proposed fix | Risk | Decision? |
|---|---|---|---|---|---|---|---|---|
| RA-01 | Medium | A/B | `frontend/src/App.jsx:203-207,641-672` | The `*` route is declared only inside the `/login` branch. The main shell `<Routes>` ends with `/` and no wildcard/not-found route. | An authenticated or unauthenticated visit to an unknown path has no matched screen in the shell; users can see a blank content area instead of a 404. | Add a shell-aware not-found route and preserve an explicit standalone logged-out state. No existing URL needs to be removed. | Low; additive route only. | No |
| RA-02 | High | J/L | `frontend/src/index.js:23`; `frontend/src/serviceWorkerRegistration.js:2-10`; `frontend/public/service-worker.js:4-14`; build assets | Application startup calls `unregister()` and no call to `register()` exists. The worker's precache names `/static/js/bundle.js`, while the checked CRA build contains `main.1499cea2.js` and `453.3852239a.chunk.js`. | The current code does not establish a working offline navigation shell; a refresh into a deep link while offline is not supported by this worker setup. | After approval, decide whether to activate a correctly versioned CRA-compatible worker or document that offline shell navigation is unsupported. Make cache URLs build-aware and add a navigation fallback. | Medium: enabling caching requires careful protection against stale shells and private API caching. | Yes—confirm offline shell is intended to be supported (the app already advertises offline use). |
| RA-03 | High | C/L | `frontend/src/pages/health-records/HealthRecordsPage.jsx:72-79`; `frontend/src/pages/health-records/HealthRecordDetailPage.jsx:25-28`; `frontend/src/pages/health-records/NutritionRecordDetailPage.jsx:34-41`; `frontend/src/services/offline/syncManager.js:310-320` | Offline create services use temporary IDs prefixed `offline:`. Health-record detail parsing accepts only digit IDs, and nutrition detail explicitly rejects non-digits. Sync mappings are written for residents (`putResidentIdMapping`) but not for health/nutrition detail IDs. | A detail URL built from a locally-created record is rejected before resolving the queued local copy; a post-sync old detail URL has no demonstrated redirect to its server ID. | Add type-safe local-record lookup and ID mapping/redirects after successful sync, preserving query/hash and form state. Do not change record persistence/API behavior. | Medium/high: ID reconciliation affects offline consistency; requires seeded offline tests. | No public URL change proposed; existing IDs must continue to resolve. |
| RA-04 | Medium | F | `frontend/src/components/layout/ProtectedRoute.jsx:7-8`; `frontend/src/pages/auth/LoginPage.jsx:48-64` | ProtectedRoute redirects unauthenticated users to `/login` without preserving the requested location. Login always selects `/admin-dashboard` or `/dashboard`; it does not read a saved `from` location. | A bookmarked protected deep link survives the trip to login only as a login page; after successful login the user lands on the role dashboard rather than the requested route. | Store the requested same-origin route in router state and validate it against the route manifest before post-login navigation. | Low/medium; redirect validation must be strict. | No |
| RA-05 | Medium | F | `frontend/src/components/layout/ProtectedRoute.jsx:8`; `frontend/src/services/api/apiClient.js` response interceptor | Client route gating checks whether a token string exists (or offline vault is ready). The API interceptor handles password-change and device/account revocation codes, but no generic expired-session 401 flow was found. | After an expired token, the client may continue rendering already-loaded protected UI until a server request fails. The API remains server-authorized; this is a stale UX/session-state risk, not evidence that the backend accepts expired tokens. | On an authoritative session-expired response, clear/lock client state and route to login while preserving a safe return path. Verify backend expiry behavior with a development account. | Medium; must not discard queued offline work or weaken server checks. | No |
| RA-06 | Medium | D | 130 route/path search matches across 31 `frontend/src` JSX files; route declarations in `frontend/src/App.jsx:642-672` and links throughout pages/components | There is no central typed path map; path strings are spread across route declarations, menu data, links, event handlers, and tests. Count is a raw search-pattern count, not unique route count. | A future route rename can leave stale links or malformed dynamic URLs undetected. | Introduce one typed route map/builders and migrate links in small feature-area batches after approval. Keep legacy aliases and tests. | Medium; touching many link call sites can cause regressions. | No |
| RA-07 | Low | I | `frontend/src/pages/SyncStatus.jsx:187-194` | Page and page-size query values are converted directly with `Number(...)`, unlike list pages that validate positive integers/allowed page sizes. | Malformed values such as `?page=abc` or unsupported page sizes can produce inconsistent pagination state; no fatal failure was demonstrated statically. | Validate page as a positive integer and page size against the UI's supported values, falling back to defaults. | Low. | No |
| RA-08 | Low | H | `frontend/public/index.html:55`; search of `frontend/src` | The only document title is the static shell title `HealthSync`; no route-level `document.title` update was found. | Screen-reader/browser-tab context stays generic as the user navigates. | Set descriptive titles from route metadata and restore focus/announce route changes without changing page design. | Low. | No |
| RA-09 | Unverified | J | No host config found; `frontend/package.json`, `frontend/README.md` | The repository identifies CRA static output but no live host, rewrite, proxy, or SPA fallback configuration. | It is unknown whether refresh on a deployed deep URL returns the SPA shell or a hosting 404. | Supply the production host/deployment URL/config; then test a built deep link with read-only GET/HEAD checks. | Unknown until host is known. | Yes—host and deployment path are needed. |

### Checks with no verified finding

- **A:** No literal in-app link found targeting a path absent from the route tree after accounting for the global `/change-password` screen and defined legacy redirects. Full runtime clicking remains unverified without seeded role accounts.
- **B:** Defined aliases that are not in current role menus are intentional compatibility redirects (`/operation-timbang`, `/adult-bmi`, `/adolescent-bmi`, and legacy resident/detail URLs). No route-order shadowing was found; React Router v6 ranks route specificity.
- **E:** BHW, Official, and Administrator menus match the static route guards. Sensitive API routers apply server-side `authenticateToken`/`authorizeRole`; client guards are UX only. `/not-authorized` itself is not guarded but renders only an access-denied message.
- **G:** No `target="_blank"`, `javascript:` URL, or URL redirect parameter was found. In-app `location.state.from` is not accepted from a query parameter. No unsafe dynamic URL was proven.
- **M:** All referenced local assets checked exist with exact case. Google Fonts endpoint returned HTTP 200 to HEAD. Other external URLs requiring authentication were not found.
- **N:** Skip link exists (`App.jsx:561`). Resident table rows have keyboard handling and focusability (`ResidentsTable.jsx:92-95`); no empty `href="#"` was found.
- **API:** Frontend service methods/paths statically match the mounted Express routes. Runtime status and authorization behavior were not requested against live data. `healthFormRoutes.js` exists but is not mounted; no frontend caller exists.
- **Invalid IDs:** Resident, senior, nutrition, and health-record screens contain explicit error/unavailable/not-found states. Health-record parsing rejects malformed keys. The offline detail-ID mismatch is separately tracked in RA-03. A route-level React error boundary was not found.

## What users may experience today

1. A typo or stale URL outside the login route branch can leave an empty content area instead of a not-found page.
2. Opening a protected deep link while signed out and then signing in takes the user to the role dashboard, not back to the original page.
3. Locally-created health/nutrition detail URLs use temporary `offline:` IDs that the detail pages reject; resident temporary IDs have a mapping/redirect path, but the corresponding record-detail mapping was not found.
4. The checked service-worker source is not registered at startup; its cached JS filename also does not match the CRA build. Offline deep-link refresh cannot be relied on from the current source.
5. After a session expires, already-rendered client content can remain until a server request rejects the token; the backend remains the authority for data access.
6. On the deployed host, deep-link refresh behavior cannot be stated without host configuration or a safe request to the deployed app.

## Route and role summary

- **BHW:** `/dashboard`, residents and resident records, health records, nutrition, senior registry, reports, sync status, settings.
- **Official:** `/dashboard`, reports, settings.
- **Administrator:** `/admin-dashboard`, users, audit logs, settings.
- Every sensitive data/API route found in backend route declarations has server authentication and role middleware. Settings explicitly allow all three roles on both frontend and backend.
- Standalone/global screens: login, password change, offline unlock. There is no global not-found route today.
- Orphan/compatibility routes: old BMI/Operation Timbang paths and legacy resident/health-record paths have redirect behavior and should be retained for bookmarks/printed links. No page deletion or public URL change is proposed.

## Proposed fix order (Phase 4, only after “continue”)

1. Add missing 404 and preserve the current route surface/legacy aliases.
2. Restore local health/nutrition record detail resolution and post-sync old-ID redirects without changing API or business behavior.
3. Preserve a safe deep-link destination across login and handle authoritative expired-session responses without losing queued local changes.
4. Add a central typed route map, migrate hardcoded app path strings in focused groups, and add the no-dependency `check:routes` script.
5. Validate query defaults, add route metadata for titles/focus, then decide on service-worker/offline shell behavior based on the existing product requirement.
6. Verify deployment fallback only after the actual host and deployment path are known.

## Decisions and verification still needed

- **Offline shell:** Confirm offline deep-link refresh is intended to work; it is advertised in the UI but the current worker is not active.
- **Deployment:** Provide hosting provider, deployed URL, and whether it is served from `/` or a subpath. No provider-specific rewrite can be safely prescribed from this repository alone.
- **Authenticated crawl:** Provide development/seed account credentials through environment variables (not in source or chat) if you want role-by-role browser checks. No credentials were found or requested during this static pass; no real accounts/data were used.
- **Legacy/orphan routes:** Recommendation is to keep every existing legacy alias and redirect. No route/page deletion or access-rule change is proposed.
- **Phase 2 automation:** No E2E package exists, so no E2E dependency was installed. The manual checklist is available. The requested `check:routes` script would be new repository code; it is deferred until you approve Phase 4 so this audit can stop before application/code changes.
- **Test baseline:** The full frontend suite has 7 failures summarized above. These need separate review before using the full suite as a clean post-fix signal.

**Stopping point:** Phases 0-3 are complete. No application code has been changed. Reply **“continue”** to authorize Phase 4.

