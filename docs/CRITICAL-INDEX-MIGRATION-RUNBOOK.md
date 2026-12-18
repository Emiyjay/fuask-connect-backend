# FUASK Connect — Critical MongoDB Index Migration Runbook

Status: operational procedure for review; **not an authorization to change production**.

## Scope

This runbook covers six indexes required by timetable scheduling, exam scheduling, venue-conflict coordination, active role-change-job uniqueness, device-key identity uniqueness, and per-user device-key-set revision fencing:

| Collection | Index name | Key | Options |
|---|---|---|---|
| `timetableschedulelocks` | `unique_timetable_schedule_lock` | `{ deptCode: 1, level: 1, dayOfWeek: 1 }` | unique |
| `examschedulelocks` | `unique_exam_schedule_lock` | `{ deptCode: 1, level: 1, examDay: 1 }` | unique |
| `venueexamlocks` | `unique_venue_exam_lock` | `{ venueKey: 1, examDay: 1 }` | unique |
| `rolechangejobs` | `activeUserId_1` | `{ activeUserId: 1 }` | unique, sparse |
| `devicekeys` | `unique_user_device_key` | `{ userId: 1, deviceId: 1 }` | unique |
| `devicekeysets` | `unique_device_key_set_user` | `{ userId: 1 }` | unique |

Confirm the actual collection names from the connected database and the model mappings before running any command. If they differ from this table, stop and reconcile the runbook with the deployed schema.

## Non-negotiable safeguards

- Obtain explicit production-change approval and schedule a maintenance window.
- Confirm the target cluster, database name (`fuask_connect`), and environment with a second operator. Never paste a connection URI or credentials into tickets, chat, shell history, or logs.
- Take a provider-supported backup/snapshot and verify that a restore procedure is available. A backup is not considered verified until restoration has been tested in an isolated environment.
- Use a least-privilege database identity that can inspect indexes and create indexes on the target database. Do not use an application runtime credential if it has broader privileges than required.
- Do not run against development, staging, or production until the target is positively identified.
- Do not delete, rewrite, or merge duplicate records automatically. Resolve each conflict using application ownership and audit evidence.
- Do not drop existing indexes as part of this procedure.
- Do not run an index build while an unreviewed duplicate preflight is failing.

## Phase A — Read-only inspection

1. Confirm the deployed application version and the exact target database.
2. Inspect current indexes with the read-only command:

   ```bash
   npm run db:verify-indexes
   ```

   The script disables Mongoose auto-index and auto-create behavior. It reports missing or incompatible index definitions; it does not create or alter indexes.

3. Run duplicate detection:

   ```bash
   npm run db:preflight-indexes
   ```

   This command is read-only. It reports duplicate key groups and affected document counts. It uses sparse-index semantics for `activeUserId`; the three compound scheduling indexes, device-key identity index, and device-key-set user index are treated as non-sparse.

4. Save the command output in the approved change record without including credentials or personal account data.

5. If any duplicates are found, stop. Have the data owner review each affected key group and determine the canonical record or safe remediation. Re-run the preflight after remediation. Do not bypass the unique constraint to force deployment.

## Phase B — Controlled index creation

Proceed only when all preflight checks are clear, the backup is verified, the target database is confirmed, and the change is approved.

1. Pause or restrict writes that create/update timetable schedules, exam schedules, venue bookings, role-change jobs, and device-key registrations/revocations and device-key-set revision updates. Keep the application in a documented maintenance state.
2. Connect with the approved database operator identity.
3. Confirm the database name interactively:

   ```javascript
   db.getName()
   ```

   It must return `fuask_connect`. If not, stop immediately.

4. Inspect each collection's current indexes using `getIndexes()`. If the required index already exists, verify its exact key order, name, `unique`, and `sparse` options. Do not create a duplicate index under another name.
5. Create only the missing indexes:

   ```javascript
   db.timetableschedulelocks.createIndex(
     { deptCode: 1, level: 1, dayOfWeek: 1 },
     { unique: true, name: "unique_timetable_schedule_lock" }
   )

   db.examschedulelocks.createIndex(
     { deptCode: 1, level: 1, examDay: 1 },
     { unique: true, name: "unique_exam_schedule_lock" }
   )

   db.venueexamlocks.createIndex(
     { venueKey: 1, examDay: 1 },
     { unique: true, name: "unique_venue_exam_lock" }
   )

   db.rolechangejobs.createIndex(
     { activeUserId: 1 },
     { unique: true, sparse: true, name: "activeUserId_1" }
   )

   db.devicekeys.createIndex(
     { userId: 1, deviceId: 1 },
     { unique: true, name: "unique_user_device_key" }
   )

   db.devicekeysets.createIndex(
     { userId: 1 },
     { unique: true, name: "unique_device_key_set_user" }
   )
   ```

   Execute one index at a time. If any build fails, stop and investigate; do not continue to the next index blindly.

6. Re-run both read-only checks:

   ```bash
   npm run db:preflight-indexes
   npm run db:verify-indexes
   ```

7. Inspect `getIndexes()` for all six collections and retain evidence that key order and options match the expected definitions.
8. Resume writes only after the operator and application owner confirm all checks pass.

## Phase C — Post-change validation

- Exercise timetable creation/update conflict handling in an approved staging environment before enabling production writes.
- Verify that overlapping exams in the same department/level/date are rejected.
- Verify that venue conflicts are rejected across departments and levels for the same venue/date.
- Verify that concurrent active role-change jobs for one account cannot both be created.
- Monitor database index-build events, application errors, write latency, and transaction aborts.
- Record the operator, approval reference, database name, index names, start/end time, results, and any residual risks.

## Recovery and rollback

- Prefer application rollback while retaining the new unique indexes. These indexes enforce integrity and should normally remain in place when reverting application code.
- If an index build fails, leave existing indexes untouched, keep affected writes paused if correctness is uncertain, capture the exact database error, and investigate duplicate data or incompatible existing definitions.
- Never drop a unique index merely to restore write availability. That can reintroduce duplicate schedules, venue conflicts, or concurrent role-change jobs.
- Dropping an index is a separate, explicitly approved database change. It requires a write freeze, documented proof that no running application version depends on the constraint, a backup/restore plan, and a separate change record.
- If data corruption is suspected, stop writes and follow the institution's approved incident and point-in-time recovery procedure. Do not improvise destructive cleanup.

## Current implementation limitations

- The verification and preflight scripts are read-only; they do not migrate production.
- The scripts require `MONGODB_URI`. Operators must independently verify that it points to the intended database before running them.
- The preflight counts duplicate groups and affected documents; it does not identify or delete records.
- A passing GitHub CI run validates tests against an isolated CI MongoDB replica set. It does not prove that production Atlas has these indexes or clean data.
- Production index presence must be confirmed by running the read-only verifier against the approved production target.
