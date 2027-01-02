# Multi-tenant identity foundation

## Decision

FUASK Connect is a university-independent, multi-tenant platform. FUASK is the first institution tenant. The platform must not assume that all users, courses, resources, or administrative roles belong to FUASK.

## Scope of this foundation PR

- Add an Institution model for tenant identity, lifecycle, basic locale, timezone, and branding.
- Add an InstitutionMembership model to represent a user's role and status within an institution.
- Add opt-in tenant-context middleware. A client-supplied institution ID is only a selector; the middleware verifies an active membership and an active institution before attaching req.tenant and req.membership.
- Add isolated middleware tests for unauthenticated access, missing membership, multiple memberships, and inactive institutions.

## Important rollout boundary

This PR does not mount tenant middleware globally, alter existing user records, change the global matriculation-number index, or migrate existing FUASK data. Existing routes remain unchanged until a separately reviewed migration and route-by-route tenant enforcement are ready.

## Identity and uniqueness

- Institution slug and code are globally unique.
- A user can have at most one membership record per institution.
- An external student/staff identifier is unique within an institution, not globally.
- Membership role is institution-scoped: student, lecturer, department administrator, or institution administrator.
- Platform-level operators are not represented as institution membership roles.

## Security requirements before production tenant rollout

1. Require authentication before tenant-context middleware.
2. Never trust X-Institution-ID without checking active membership.
3. Scope every tenant-owned query and mutation by req.tenant._id.
4. Verify role and resource ownership in addition to tenant membership.
5. Add tenant isolation tests for every route family before enabling it.
6. Migrate existing FUASK records with backups, dry runs, reconciliation reports, and rollback procedures.
7. Replace the global user matriculation uniqueness constraint only as part of a planned data migration; do not simply drop it.
8. Do not expose tenant membership lists beyond the authenticated user's own active memberships.

## Follow-up work

- Controlled creation of the first FUASK institution record.
- Existing user-to-membership migration and reconciliation.
- Tenant-aware authentication/session selection.
- Tenant-scoped user identifiers and indexes.
- Tenant enforcement across groups, materials, notifications, announcements, timetable, marketplace, messaging, and administration.
