# Multi-tenant identity migration and enforcement plan

## Status
Design-only proposal. This document does not authorize schema migration, data mutation, index removal, account reset, route activation, or production deployment.

## Architecture decisions
1. A platform user is the global authentication principal. Credentials, password hashes, verification state, token version, and platform-wide contact identity remain on the user record.
2. An institution membership owns institution-specific identity and authorization: external student/staff identifier, institution role, department, faculty, enrollment year, programme duration, admission type, and institutional account status.
3. Institution IDs supplied by clients are selectors only. The API must authenticate the user and verify an active membership in an active institution before resolving tenant context.
4. Every tenant-owned read, write, background job, export, notification, and file access must be scoped by the server-resolved institution ID.
5. Existing FUASK users and records must remain usable throughout a staged migration. No destructive reset or broad rewrite is acceptable.

## Current-state observations (verified from main)
- models/User.js stores matricNumber, phoneNumber, department, faculty, facultyCode, deptCode, enrollmentYear, programDuration, admissionType, accountStatus, and role on the global User document.
- matricNumber, phoneNumber, and email currently have global unique constraints (matricNumber and phoneNumber are sparse).
- routes/auth.js creates student and staff users directly in the global User collection. Student registration validates/builds a matriculation number; staff registration validates phone and department. Login searches globally by email, matriculation number, or phone.
- JWT currently carries the user's global role; this cannot remain the sole authority for institution-specific permissions in a multi-tenant session.
- The initial tenant foundation adds Institution and InstitutionMembership models and opt-in middleware. It does not yet migrate existing users or protect existing routes.

## Required target identity model

### Global User
Keep:
- _id
- email and credential fields
- password hash, verification state and OTP lifecycle
- tokenVersion
- display name and global profile image
- platform-wide security metadata

Do not move institution-specific attributes until every consumer has been inventoried and migrated.

### InstitutionMembership
Target membership fields:
- institutionId, userId
- institution-scoped role and membership/account status
- externalIdentifier (matriculation or staff identifier, normalized according to institution policy)
- department and faculty identifiers/codes
- enrollment year, programme duration, admission type where applicable
- joined/admission metadata and auditable migration provenance

The current membership schema does not yet include all required academic fields or all legacy role variants. Expand it only after role semantics and field ownership are approved.

### Institution
Institution lifecycle, code/slug, locale/timezone, branding, and institution-level policy settings.

## Migration blockers to resolve before implementation
1. **Role mapping:** legacy roles include student, lecturer, hod, dean, sug, dpr, and super_admin. Do not silently map sug or dpr, or collapse dean/HOD privileges. Institution administrators must approve a precise permission mapping. Platform operators must remain separate from tenant roles.
2. **Identifier policy:** confirm which external identifiers are unique per institution and whether student and staff identifiers share a namespace. Preserve existing FUASK values exactly after normalization checks.
3. **Email and phone policy:** decide whether email and phone remain globally unique platform credentials/contact points, and define account linking for people with multiple institutional identities.
4. **Unverified/withdrawn/suspended users:** define migration treatment for unverified accounts and each legacy accountStatus. Never turn a suspended/withdrawn account into an active membership by default.
5. **Legacy data quality:** identify missing/invalid department codes, faculty mismatches, duplicate identifiers, empty phone numbers, and users with incomplete role-specific fields.
6. **Route inventory:** identify every model, route, scheduled task, webhook, push notification, export, upload, and Cloudinary access path that reads or writes institution-owned data.
7. **Token compatibility:** define a transition where old clients/tokens continue to work safely while new sessions resolve institution membership and tenant-scoped roles.

## Staged execution plan

### Phase 0 — Read-only inventory
- Inventory all schemas and indexes.
- Inventory every auth/session consumer of req.user.role, matricNumber, department, faculty, and related fields.
- Inventory all institution-owned collections and all route/query entry points.
- Produce a role/permission matrix and a field ownership matrix.
- No writes or migrations.

### Phase 1 — Identity contract and compatibility
- Approve the global-user vs membership field ownership.
- Extend membership schema to support approved roles and academic fields.
- Add explicit institution provisioning and controlled membership provisioning.
- Define tenant-aware login/session response and token claims.
- Keep legacy auth routes functional until compatibility tests prove parity.

### Phase 2 — Dry-run reconciliation
- Build a read-only migration command that exports counts and proposed mappings without writing.
- Detect duplicate per-institution identifiers and invalid records.
- Produce a deterministic report: source user ID, proposed institution ID, proposed membership role/status, identifier, field mapping, and warnings.
- Require exact count reconciliation and human review of every unresolved row.
- Store no secrets or password hashes in reports.

### Phase 3 — Reversible backfill
- Take and verify a database backup.
- Run in staging against a production-shaped copy first.
- Backfill memberships idempotently with source IDs and migration version markers.
- Compare source and target counts, checksums, role distributions, and identifier uniqueness.
- Keep legacy User fields intact during the compatibility window.
- Provide a tested rollback that removes only migration-created membership records, never user accounts.

### Phase 4 — Tenant-aware authentication
- Resolve institution membership after authentication.
- Require an explicit institution selector when multiple active memberships exist.
- Derive tenant role and authorization from the verified membership, not from client claims or the legacy global role.
- Keep platform operator authorization separate and explicitly audited.
- Add tests for cross-institution selectors, suspended institutions, revoked memberships, and account status.

### Phase 5 — Route-by-route tenant enforcement
For each route family:
- Identify the tenant-owned resources and their institution key.
- Add server-side tenant scoping to every query and mutation.
- Enforce role and resource ownership separately from membership.
- Add negative cross-tenant tests (read, update, delete, list, search, export, upload/download).
- Review background jobs and indirect access paths.
- Enable only after its full test suite passes.

Suggested route-family order: profile/identity, clubs and groups, learning/materials, announcements/notifications, timetable, marketplace, messaging, lost-and-found, and institutional administration. Final ordering must follow actual dependency and risk inventory.

### Phase 6 — Index transition and legacy retirement
- Only after every consumer has moved to membership-scoped identifiers, design a staged index migration.
- Create the replacement compound unique indexes before removing legacy constraints.
- Verify duplicates and rollback readiness.
- Remove legacy institution fields only in a later separately approved release after telemetry confirms no reads/writes remain.

### Phase 7 — Production rollout gate
Production rollout requires:
- approved role and identifier policy;
- verified backup and tested restore;
- staging migration and reconciliation sign-off;
- all route-family isolation tests passing;
- monitored rollback procedure;
- explicit production change approval.

## Acceptance criteria
- Existing FUASK users can still authenticate and access their correct institutional records.
- A user cannot access another institution by changing a header, URL, body field, or resource ID.
- Institution roles are derived from active membership, never from client-supplied claims.
- Suspended institutions and memberships cannot establish tenant context.
- Per-institution identifiers can be unique without forcing unrelated institutions to share a global namespace.
- Migration is repeatable, auditable, count-reconciled, and reversible.
- No production data is changed by the design or dry-run phases.

## Immediate next deliverables
1. Complete the read-only schema and route inventory.
2. Produce the legacy-role mapping decision table for institutional approval.
3. Produce the field ownership and uniqueness decision table.
4. Implement a read-only migration dry-run only after those decisions are signed off.
