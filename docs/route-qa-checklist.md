# HealthSync route QA checklist

Manual, read-only checklist generated because no Playwright/Cypress E2E tool is declared. Use development/seeded accounts only. Read accounts from environment variables; never hardcode credentials. Discover representative IDs through the seeded UI, not from production. Do not click delete, discard, logout-other-users, password/PIN reset, data export, or sync actions against real data.

Legend: `Allowed` means confirm the screen opens; `Blocked` means confirm the role reaches a clear not-authorized screen; `Redirect` means confirm the legacy path lands on its target; `Login` means unauthenticated login behavior. For detail routes replace `:id`/`:recordKey` with IDs discovered from seeded data.

| Route | Role | Manual result to verify |
|---|---|---|
| `/login` | BHW | Login screen renders; use only seeded account. |
| `/login` | Official | Login screen renders; use only seeded account. |
| `/login` | Administrator | Login screen renders; use only seeded account. |
| `*` (unknown URL) | BHW | Current route tree has no shell 404; record whether blank content appears. |
| `*` (unknown URL) | Official | Current route tree has no shell 404; record whether blank content appears. |
| `*` (unknown URL) | Administrator | Current route tree has no shell 404; record whether blank content appears. |
| `/admin-dashboard` | BHW | Blocked; no admin dashboard data should render. |
| `/admin-dashboard` | Official | Blocked; no admin dashboard data should render. |
| `/admin-dashboard` | Administrator | Allowed; dashboard renders. |
| `/admin-settings` | BHW | Allowed; account settings render. |
| `/admin-settings` | Official | Allowed; account settings render. |
| `/admin-settings` | Administrator | Allowed; settings render. |
| `/dashboard` | BHW | Allowed; dashboard renders. |
| `/dashboard` | Official | Allowed; dashboard renders. |
| `/dashboard` | Administrator | Blocked; admin landing page is `/admin-dashboard`. |
| `/residents` | BHW | Allowed; directory opens and menu entry highlights. |
| `/residents` | Official | Blocked. |
| `/residents` | Administrator | Blocked. |
| `/residents/new` | BHW | Allowed; blank create form renders; do not submit. |
| `/residents/new` | Official | Blocked. |
| `/residents/new` | Administrator | Blocked. |
| `/residents/:id` | BHW | Allowed with seeded resident; malformed/missing ID shows friendly not-found state. |
| `/residents/:id` | Official | Blocked. |
| `/residents/:id` | Administrator | Blocked. |
| `/residents/:id/medical-records` | BHW | Allowed with seeded resident; resident’s forms render. |
| `/residents/:id/medical-records` | Official | Blocked. |
| `/residents/:id/medical-records` | Administrator | Blocked. |
| `/residents/:id/medical-records/:recordType` | BHW | Allowed for clinical, child, maternal, immunization; invalid type shows a clear state. |
| `/residents/:id/medical-records/:recordType` | Official | Blocked. |
| `/residents/:id/medical-records/:recordType` | Administrator | Blocked. |
| `/residents/:id/clinical-records-legacy` | BHW | Redirects to clinical edit while preserving record query/state. |
| `/residents/:id/clinical-records-legacy` | Official | Blocked. |
| `/residents/:id/clinical-records-legacy` | Administrator | Blocked. |
| `/residents/:id/child-health-records-legacy` | BHW | Redirects to child edit while preserving record query/state. |
| `/residents/:id/child-health-records-legacy` | Official | Blocked. |
| `/residents/:id/child-health-records-legacy` | Administrator | Blocked. |
| `/residents/:id/edit` | BHW | Allowed with seeded resident; do not save changes. |
| `/residents/:id/edit` | Official | Blocked. |
| `/residents/:id/edit` | Administrator | Blocked. |
| `/residents/:id/clinical-records` | BHW | Redirects to current clinical records route. |
| `/residents/:id/clinical-records` | Official | Redirect destination blocks access. |
| `/residents/:id/clinical-records` | Administrator | Redirect destination blocks access. |
| `/residents/:id/child-health` | BHW | Redirects to current child records route. |
| `/residents/:id/child-health` | Official | Redirect destination blocks access. |
| `/residents/:id/child-health` | Administrator | Redirect destination blocks access. |
| `/health-records` | BHW | Allowed; filters/pagination survive refresh and back/forward. |
| `/health-records` | Official | Blocked. |
| `/health-records` | Administrator | Blocked. |
| `/health-records/:sourceTable/:residentId/:recordId` | BHW | Legacy detail URL redirects to current detail; invalid/missing record is friendly. |
| `/health-records/:sourceTable/:residentId/:recordId` | Official | Blocked. |
| `/health-records/:sourceTable/:residentId/:recordId` | Administrator | Blocked. |
| `/health-records/:type/:recordKey` | BHW | Valid detail opens; malformed/nonexistent IDs show friendly not-found, no blank page. |
| `/health-records/:type/:recordKey` | Official | Blocked. |
| `/health-records/:type/:recordKey` | Administrator | Blocked. |
| `/nutrition/records/:type/:id` | BHW | Valid seeded detail opens; malformed/nonexistent ID shows friendly unavailable state. |
| `/nutrition/records/:type/:id` | Official | Blocked. |
| `/nutrition/records/:type/:id` | Administrator | Blocked. |
| `/reports` | BHW | Allowed; FHSIS report and supported query filters load. |
| `/reports` | Official | Allowed; report loads. |
| `/reports` | Administrator | Blocked. |
| `/nutrition` | BHW | Allowed; default/tab query values load and survive refresh/back. |
| `/nutrition` | Official | Blocked. |
| `/nutrition` | Administrator | Blocked. |
| `/operation-timbang` | BHW | Redirects to Nutrition with Operation Timbang tab selected. |
| `/operation-timbang` | Official | Redirect destination blocks access. |
| `/operation-timbang` | Administrator | Redirect destination blocks access. |
| `/adolescent-bmi` | BHW | Redirects to Nutrition with adolescent BMI selected. |
| `/adolescent-bmi` | Official | Redirect destination blocks access. |
| `/adolescent-bmi` | Administrator | Redirect destination blocks access. |
| `/adult-bmi` | BHW | Redirects to Nutrition with adult BMI selected. |
| `/adult-bmi` | Official | Redirect destination blocks access. |
| `/adult-bmi` | Administrator | Redirect destination blocks access. |
| `/senior-citizens` | BHW | Allowed; list and filters load; menu entry highlights. |
| `/senior-citizens` | Official | Blocked. |
| `/senior-citizens` | Administrator | Blocked. |
| `/senior-citizens/new` | BHW | Allowed; create form renders; do not submit. |
| `/senior-citizens/new` | Official | Blocked. |
| `/senior-citizens/new` | Administrator | Blocked. |
| `/senior-citizens/:id/edit` | BHW | Allowed for seeded registration; do not save. |
| `/senior-citizens/:id/edit` | Official | Blocked. |
| `/senior-citizens/:id/edit` | Administrator | Blocked. |
| `/senior-citizens/records/:id` | BHW | Valid document opens; missing ID shows friendly unavailable state. |
| `/senior-citizens/records/:id` | Official | Blocked. |
| `/senior-citizens/records/:id` | Administrator | Blocked. |
| `/audit-logs` | BHW | Blocked. |
| `/audit-logs` | Official | Blocked. |
| `/audit-logs` | Administrator | Allowed; menu entry highlights; do not export. |
| `/users` | BHW | Blocked. |
| `/users` | Official | Blocked. |
| `/users` | Administrator | Allowed; menu entry highlights; do not invoke account actions. |
| `/sync-status` | BHW | Allowed; queue list opens; do not trigger sync. |
| `/sync-status` | Official | Blocked. |
| `/sync-status` | Administrator | Blocked. |
| `/not-authorized` | BHW | Access-denied screen renders; no sensitive data. |
| `/not-authorized` | Official | Access-denied screen renders; no sensitive data. |
| `/not-authorized` | Administrator | Access-denied screen renders; no sensitive data. |
| `/` | BHW | Redirects to `/dashboard`. |
| `/` | Official | Redirects to `/dashboard`. |
| `/` | Administrator | Redirects to `/admin-dashboard`. |
| `/change-password` | BHW | Signed-in user sees password-change screen; do not submit. |
| `/change-password` | Official | Signed-in user sees password-change screen; do not submit. |
| `/change-password` | Administrator | Signed-in user sees password-change screen; do not submit. |
| Offline unlock (global, no URL) | BHW | Verify only on seeded development device with authorized test PIN; do not test against another user. |
| Offline unlock (global, no URL) | Official | Not expected for role (offline vault is BHW-only); confirm no protected data renders. |
| Offline unlock (global, no URL) | Administrator | Not expected for role (offline vault is BHW-only); confirm no protected data renders. |

## Cross-route read-only checks

- For each role, click every visible sidebar item and verify target screen, active item, browser back/forward, and scroll reset.
- With a seeded account, open a protected deep link while signed out, log in, and verify whether the requested path is restored.
- Refresh a deep link while online; repeat offline only with a development database/device and no queued real-data changes.
- For an offline-created resident and health/nutrition record, capture the temporary route, confirm it resolves locally, sync only against seeded development data, then verify the prior URL redirects and state remains intact.
- Confirm generated links do not contain `undefined`, `null`, `[object Object]`, unencoded slash-bearing identifiers, or external origins.
- Confirm bad/nonexistent IDs show friendly states, wrong-role access is denied, and server API requests still enforce authentication/roles.
- Inspect page title, breadcrumb destinations, keyboard navigation, focus after route changes, external link safety, and the availability of the offline shell.

