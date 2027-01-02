# Multi-tenant identity compatibility specification

## Status and scope

Design specification only. This document defines a safe compatibility contract for existing FUASK Connect identities while the platform introduces institution-scoped memberships. It does not authorize schema changes, data migration, account activation, role assignment, index changes, route enforcement, or deployment.

The specification is based on the repository's documented current state: the global `User` model currently stores credentials and several institution-specific attributes; login accepts email, matriculation number, or phone; JWTs currently carry the legacy global role; and `Institution` / `InstitutionMembership` plus opt-in tenant-context middleware have been introduced. Actual production user records and database contents have not been inspected.

## 1. Identity invariants

1. A global `User` is the platform authentication principal. Its stable user ID identifies the person/account across the platform.
2. An `InstitutionMembership` represents that user's relationship with one institution. It is the authority for institution-specific role, academic identity, and membership status once the relevant migration and enforcement phases are approved.
3. Authentication proves control of a global account. It does not, by itself, prove active membership in any institution.
4. A client-supplied institution ID is a selector, never evidence of membership or authorization.
5. No tenant authorization decision may rely on a client-supplied role, an unverified token role, or the legacy global `User.role` as the institution role.
6. Compatibility must preserve existing credentials and user IDs. Migration must not require mass password resets or recreate accounts.
7. Unknown, conflicting, or incomplete records must be quarantined for review rather than guessed or activated.

## 2. Field ownership contract

| Data | Target owner | Compatibility rule |
|---|---|---|
| User ID, password hash, credential lifecycle, OTP, token version | Global User | Preserve existing values and authentication behavior during transition. |
| Email and phone used as login/contact credentials | Global User, subject to approved policy | Keep current constraints until duplicate/account-linking policy is approved. |
| Display name and global avatar | Global User | Preserve current API behavior through a response adapter where needed. |
| Institution ID, institution-specific external identifier | InstitutionMembership | Never infer tenant membership from an identifier alone. |
| Institution role and membership status | InstitutionMembership | Derive only from approved mapping/provisioning and verified membership. |
| Department, faculty, programme, enrollment year, duration, admission type | InstitutionMembership (target) | Retain legacy User fields until all consumers are migrated and parity is verified. |
| Platform operator privileges | Separate platform-level authorization | Must not be translated into institution administrator membership by default. |

The existing `User` fields are not to be physically removed or rewritten as part of this specification.

## 3. Existing FUASK login compatibility

### 3.1 Credential lookup

During the compatibility window, the existing login identifiers remain supported:
- email;
- matriculation number;
- phone number.

The current login lookup is global. Do not change its normalization, ambiguity handling, or uniqueness behavior until tests characterize current behavior and a credential policy is approved.

A successful credential check returns the same global user identity as before. It must not silently create or activate an institution membership.

### 3.2 Tenant resolution after authentication

After global authentication:
- If the client supplies an institution selector, validate its syntax, then verify that the authenticated user has an active membership in that active institution.
- If no selector is supplied and exactly one eligible active membership exists, the future compatibility adapter may select it only after this behavior is explicitly approved and tested.
- If multiple eligible active memberships exist, require an explicit selector and return a deterministic conflict response (proposed HTTP 409).
- If no eligible membership exists, do not manufacture one; return an explicit institution-access response (proposed HTTP 403) or preserve a legacy non-tenant session only for routes explicitly designated as platform/global.
- An inactive institution or inactive membership must never establish tenant context.

Exact status-code and response-envelope choices are API contract decisions to confirm before implementation.

## 4. Token and request-context transition

### Stage A — legacy token compatibility
- Continue accepting existing valid tokens under the current authentication contract while legacy routes remain in service.
- Treat any legacy role claim as compatibility metadata only; reload the current user and account status as the existing middleware requires.
- Do not use a token role as proof of institution authorization.

### Stage B — tenant-aware session
- After authentication, resolve membership server-side.
- Tenant-aware claims may include a membership ID and institution ID as context hints, plus token version/session metadata. These claims are not sufficient on their own: sensitive requests must validate current membership and institution status, or use a documented cache with revocation guarantees.
- The effective tenant role is read from the verified membership, not from the client or legacy global role.
- Platform-level privileges remain a separate authorization path with explicit audit logging.

### Request object compatibility
Existing handlers may depend on `req.user.role`, `req.user.matricNumber`, `req.user.department`, and related fields. Do not globally change their meaning in one release.

Introduce a versioned/explicit tenant context (for example, `req.tenant` with institution and membership identity) and a compatibility adapter for legacy handlers. The adapter must distinguish:
- global principal fields;
- verified membership fields;
- legacy fallback fields.

A legacy fallback is not authorization. Tenant-sensitive handlers must fail closed if verified tenant context is absent.

## 5. Old-client and API response compatibility

1. Preserve existing login request fields and successful response fields during the initial transition unless a separately versioned API change is approved.
2. Add tenant/session fields additively; do not rename or remove fields consumed by released clients.
3. Where legacy responses expose department, faculty, matriculation number, enrollment year, or role from `User`, return a compatibility projection from the legacy fields until membership backfill and parity checks are complete.
4. Once membership is authoritative, project institution-specific response fields from the selected verified membership. Do not merge fields from different memberships into one ambiguous profile.
5. Never return a tenant role derived from a legacy global role when no verified membership is selected.
6. Test older mobile/web clients against both no-selector and explicit-selector session paths before changing defaults.
7. Document deprecation windows and telemetry before removing any legacy response field.

## 6. Identifier and uniqueness policy

- Global account credentials (email/phone) and institutional identifiers serve different purposes and must not be conflated.
- The current global unique email and sparse unique matriculation/phone constraints remain untouched until a reviewed migration proposal exists.
- Target institutional identifiers should be scoped by institution. A likely candidate is a compound uniqueness rule over institution ID, identifier type/namespace, and normalized identifier; whether student and staff identifiers share a namespace is unresolved.
- Identifier normalization must be institution-policy-driven and must preserve the original source value for audit/reconciliation.
- Account linking for a person with multiple institutional identities requires verified control of the global account and an approved duplicate-resolution process.
- Do not infer that two records belong to the same person solely because names, phone numbers, or identifiers look similar.

## 7. Account and membership status handling

No status is to be activated by default during migration.

| Existing condition | Compatibility treatment |
|---|---|
| Verified and currently active account | Candidate for review and membership backfill; active membership still requires institution/role reconciliation. |
| Unverified account | Preserve unverified state; do not grant active membership or bypass verification. |
| Suspended/disabled account | Preserve restriction; do not create an active membership. |
| Withdrawn, graduated, expired, or otherwise inactive status | Preserve source state; map only after institution policy defines the target membership status. |
| Missing or unknown status | Quarantine for manual reconciliation; no activation. |
| Institution inactive/suspended | No tenant context, even if a membership record exists. |

The precise mapping of each legacy `accountStatus` value is a required input to implementation and must be derived from the actual enum/schema and approved institutional policy.

## 8. Legacy role decision register

No automatic mapping is approved by this document.

| Legacy User.role | Target decision |
|---|---|
| student | Candidate for institution-scoped student membership after institution and account validation. |
| lecturer | Candidate for institution-scoped teaching role after institutional validation. |
| hod | Requires approved department-level permission matrix; do not collapse into a generic administrator. |
| dean | Requires approved faculty-level permission matrix; preserve distinct scope. |
| sug | Requires institutional governance decision; do not map to student or administrator automatically. |
| dpr | Requires institutional governance decision; do not map to institution administrator automatically. |
| super_admin | Must be reviewed as platform-level privilege; never automatically convert to tenant administrator. |
| Any unknown/legacy value | Quarantine; no inferred privilege. |

The membership schema's current role enum is not sufficient evidence that the above mapping is approved. Institutional decision-makers must define role scope, resource permissions, delegation, expiry, and audit requirements.

## 9. Membership removal versus global account deletion

- Removing or suspending one membership must not delete the global User.
- A membership lifecycle operation must not delete another institution's memberships or data.
- Global account deletion is a separate platform-level workflow requiring identity verification, policy review, legal/retention checks, and an impact report across all institutions and platform features.
- Existing global deletion utilities must not be reused for membership removal without a separately reviewed tenant-aware redesign.
- Data ownership, retention, and anonymization behavior for institution-owned content must be decided per model before implementation.

## 10. Migration and rollout sequence

1. **Contract approval:** approve field ownership, identifier namespaces, account-status mapping, role/permission matrix, token behavior, and API response compatibility.
2. **Read-only characterization:** inspect actual schema enums, indexes, route consumers, and data quality without writes. Production data access requires separate authorization.
3. **Dry-run design:** define a report that includes proposed user-to-institution mapping, membership status/role, identifier collisions, unresolved records, and count reconciliation. Exclude passwords, OTPs, tokens, and other secrets.
4. **Staging rehearsal:** use a protected production-shaped copy; test backup restoration and deterministic reruns.
5. **Reversible backfill:** create only explicitly approved memberships, with provenance and migration version markers. Do not modify or delete User records.
6. **Compatibility authentication:** introduce tenant-aware session resolution behind controlled rollout, keeping legacy clients supported.
7. **Route enforcement:** migrate one route family at a time; add cross-tenant negative tests for reads, writes, search, exports, uploads, downloads, and background jobs.
8. **Index transition:** only after data reconciliation and all consumers are migrated; create replacement indexes before retiring old constraints.
9. **Legacy retirement:** remove compatibility projections and old fields only after telemetry proves no remaining consumers and a separate approval is recorded.

## 11. Rollback requirements

- Before backfill, capture a verified backup and record a migration run ID.
- Backfill must be idempotent and tag records it created.
- Rollback may remove only records created by that migration run and only after checking for post-migration references or edits.
- Rollback must never delete global users, reset credentials, or remove pre-existing memberships.
- During the compatibility window, keep legacy User fields intact so old clients and routes can be restored.
- Route enforcement must be feature-flagged or otherwise reversible per route family.
- Index rollback must be separately planned; do not drop legacy indexes until the replacement is verified and rollback feasibility is documented.

## 12. Required test matrix

| Area | Positive cases | Negative/regression cases |
|---|---|---|
| Login identifiers | Existing email, matriculation, phone flows | Invalid credentials; ambiguous identifier; normalization regressions |
| Legacy sessions | Existing valid token and old-client response | Expired/revoked token; disabled account; legacy role not accepted as tenant authority |
| Tenant selector | Valid active membership and institution | Malformed ID; no membership; inactive membership; inactive institution; cross-tenant selector |
| Multiple memberships | Explicit selection of each approved membership | Missing selector returns deterministic conflict; no implicit cross-tenant choice |
| Role authorization | Approved role permits approved scoped action | Client-supplied role ignored; HOD/Dean/SUG/DPR/super_admin unresolved roles deny tenant privilege |
| API compatibility | Old client receives required legacy fields | No mixed-membership profile; no premature field removal |
| Migration | Idempotent backfill and exact reconciliation | Duplicate identifiers, missing fields, unknown statuses, rerun and rollback |
| Lifecycle | Remove one membership while retaining global account and other memberships | Membership removal cannot invoke global deletion |
| Isolation | Tenant-scoped list/read/write/export/file access | Changing header, URL, body, or resource ID cannot cross tenant boundary |
| Async paths | Notifications, workers, scheduled jobs use resolved tenant | Missing tenant context fails closed; no cross-tenant fan-out |

## 13. Approval gates and unresolved decisions

Implementation must not proceed past design until the following are approved:
- exact legacy `accountStatus` values and their target mapping;
- institution identifier namespace and normalization rules;
- global email/phone uniqueness and account-linking policy;
- complete role and permission matrix, including HOD, Dean, SUG, DPR, and platform super-admin;
- default behavior for a single active membership when no selector is sent;
- API error codes/envelopes and token compatibility window;
- institution data ownership and retention for each tenant-owned model.

No production data values, user counts, duplicates, or status distributions are asserted here. Those require an authorized read-only inventory against the relevant environment.
