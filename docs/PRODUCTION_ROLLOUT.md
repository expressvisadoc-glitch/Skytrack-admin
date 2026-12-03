# Production Rollout — Payroll and Notifications (no geofencing)

Status: **prepared, not started.** Branch `feature/payroll-no-geofence` (this repo) = `main` + payroll + notifications +
security fix, **without office geofencing**: check-in and check-out work exactly as today (no location needed).
Nothing below is done automatically; each production step needs your go-ahead.

| Repo | Branch to release | Contains |
| :--- | :--- | :--- |
| `skytrack-admin` | `feature/payroll-no-geofence` | Web app, Edge Function, 8 migrations |
| `SkyTrack_01` | `feature/payroll-no-geofence` | Android app 1.1.0: salary card, payslips, notification inbox and push |

## 1. Why the order matters

| If this is live… | …with this | Result |
| :--- | :--- | :--- |
| New Edge Function | Android app 1.0.1 (current) | Works: check-in needs no location. No salary card or inbox until employees update. |
| New Edge Function | Database without the migrations | Payroll, notifications and organization actions fail |
| Security migration (`rls_hardening`) | Old web app | Editing employee details, shifts and departments fails |
| Android app 1.1.0 | Old backend | Works; salary card, payslips and inbox show "unavailable" until go-live |

So: in one short session **back up → migrations → Edge Function → web app**, then **release Android 1.1.0** (any time
after, the same evening is fine).

## 2. Before go-live day

1. **Staging sign-off:** set a salary, check the salary card, lock / reopen a past month, download payslips (web and
   phone), CSV export, add / edit / delete a department and a shift, and check the bell panel shows the salary alerts.
2. **Choose the go-live date:** the **last working day of a month, after everyone has checked out**, so the first
   payroll month has late marks from day 1. (Attendance before go-live has no late marks; absences and leave count.)
3. **Check production data** (read-only, Supabase dashboard → Table editor): every active employee has a **work shift**
   (needed for late marks) and a **joining date** (otherwise the Payroll page flags them).
4. **Firebase** (for push on phones): [NOTIFICATIONS.md](NOTIFICATIONS.md) §5 steps 1–5, so the Firebase lines (with
   `firebaseAppId` for `com.skypass.skytrack`) are in `~/.gradle/gradle.properties`. Without it the app still works and
   the inbox fills, but phones get no push.

## 3. Go-live session (about 40 minutes, after office hours)

Prerequisite: `PROD_DB_URL` in `/Volumes/Excelsior/SkyTrack/skytrack-staging.env` (password URL-encoded), libpq tools
installed (`/opt/homebrew/opt/libpq/bin`).

| # | Step | Command / action | Check |
| :-- | :--- | :--- | :--- |
| 1 | **Full backup** (data + schema) | `pg_dump "$PROD_DB_URL" -Fc --schema=public -f ~/skytrack-backups/prod_$(date +%Y%m%d_%H%M).dump`, copy it to Google Drive | File size > 0; `pg_restore -l` lists tables |
| 2 | Save the current Edge Function | `git -C skytrack-admin show origin/main:supabase/functions/skytrack-api/index.ts > ~/skytrack-backups/edge_function_before_rollout.ts` | File saved (needed for rollback) |
| 3 | **Migrations**, in this order, each in one transaction: `psql "$PROD_DB_URL" -X -1 -v ON_ERROR_STOP=1 -f <file>` | 1. `20261025000000_attendance_rpc_privileges.sql` 2. `20261027000000_payroll_foundations.sql` 3. `20261027010000_payroll_salaries.sql` 4. `20261027020000_rls_hardening.sql` 5. `20261027030000_payroll_runs.sql` 6. `20261028000000_notifications.sql` 7. `20261113000000_late_penalty_per_minute.sql` 8. `20261203000000_payroll_admin_notifications.sql` | Each prints no `ERROR`; `NOTICE … does not exist, skipping` is normal. The first stops without changes if the attendance functions are missing. |
| 4 | **Edge Function** | Dashboard → Edge Functions → `skytrack-api` → paste `supabase/functions/skytrack-api/index.ts` from `feature/payroll-no-geofence` → Deploy. **JWT verification must stay off.** | Login works on web and phone; check-in works on the current app |
| 4b | **Notification secrets** | Dashboard → Edge Functions → Secrets: `NOTIFICATIONS_DISPATCH_SECRET` (`openssl rand -hex 32`) and `FCM_SERVICE_ACCOUNT_JSON`. SQL editor: the two `vault.create_secret` lines from [NOTIFICATIONS.md](NOTIFICATIONS.md) §3 with the production URL and the same secret | `select jobname from cron.job` lists `skytrack-notifications` |
| 5 | **Web app** | Merge `feature/payroll-no-geofence` → `main` and deploy as usual (Cloudflare) | Sidebar shows Payroll and Payroll Settings (no Office Geofence); Organization page has Add / Edit / Delete |
| 6 | Review **Payroll Settings** | Defaults: Sunday off, grace 0, 2 late marks = 0.5 day, allowed break 60 min, Asia/Kolkata | Saved |
| 7 | **Work shifts** | Organization → check each shift's times **and break**: working hours are now start-to-end minus the break | Hours shown match the real working day |
| 8 | **Salaries** (can be done the next day) | Employees → each employee → Salary → Change Salary (effective from the 1st of the first payroll month) | Payroll page shows no "Salary not set" flags; employee gets "Salary updated", other admins a bell alert |
| 9 | **Android 1.1.0** | Merge the Android branch to `main`, build the release APK (signed with the same key as 1.0.1), publish GitHub release `v1.1.0` with the APK attached | Phones on 1.0.1 offer the update |
| 10 | **Smoke test** | One employee checks in / out (phone); admin opens Payroll and Employee Details; an employee opens the salary card and the bell inbox; send the test push from [NOTIFICATIONS.md](NOTIFICATIONS.md) §5 step 8 | All as expected; push arrives and shows in the inbox |

## 4. Rollback

| Problem | Action |
| :--- | :--- |
| Too many / wrong notifications | `select cron.unschedule('skytrack-notifications');` stops scheduled reminders at once (event notifications still go to the inbox; delete the Vault secrets to stop pushes). Re-enable with the `cron.schedule` line from the migration. |
| Check-in / attendance broken | Redeploy `~/skytrack-backups/edge_function_before_rollout.ts` (step 2). The old function works with the new tables in place. |
| Web app broken | Roll back the Cloudflare deployment / revert the merge on `main`. With `rls_hardening` applied, the old web app cannot edit employee details or shifts until the new one is back. |
| Data damaged | Restore from the step 1 dump (`pg_restore`) — last resort; ask for help first. |

The migrations are additive (new tables, functions, triggers and stricter policies); they do not change or delete
existing attendance, leave or employee data.

## 5. After go-live

1. **Monthly routine:** on the 1st, check the Payroll page for the previous month, fix flags, then **Lock Month**:
   payslips become available to employees, employees get "Payslip ready", admins a "Payslips created" alert.
2. **Backups:** the free Supabase plan has no automatic backups — repeat the step 1 dump at least monthly.
3. **Google Sheets export:** [GOOGLE_SHEETS_EXPORT.md](GOOGLE_SHEETS_EXPORT.md).
