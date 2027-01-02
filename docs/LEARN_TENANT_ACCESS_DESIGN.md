# Learn module: tenant-aware material access design

## Status and purpose

This is a design and implementation gate for the Learn module in the multi-tenant FUASK Connect platform. It records the required access model before runtime routes or existing records are changed.

**This document makes no runtime code, database, index, environment, or deployment changes.** The existing tenant middleware is opt-in while legacy data is unmigrated; do not mount it globally or assume every legacy user already has an institution membership.

## Product contract

Learn is the single student-facing learning destination. It provides:

1. **My materials** — files uploaded by the current user.
2. **Institution resources** — resources shared with authenticated members of the selected institution.
3. **My cohort** — resources shared with members of the user's assigned cohort.
4. **Course resources** — resources associated with courses for which the user's academic registration has been verified.
5. **Study groups** — private collaboration spaces, distinct from institution-wide resources and official cohorts.

The Home quick-access item and bottom-navigation item both use the label **Learn**. "Study" may describe a feature (for example, a study group), not a competing top-level destination.

A cohort is a group of students from the same institution, department/programme and admission year who share an academic journey. The UI should show its actual name and explain that it is the assigned group for cohort learning resources. A cohort must not be treated as a course-enrolment mechanism.

## Current source-level findings

The current `Material` model has uploader, title, courseCode, file URL/type, department, private flag, general/cohort scope and optional groupId. It has no institution ownership field.

The current `Group` model has group type, department/faculty codes, enrollment year, course code and parent group but no institution ownership field. Its cohort unique index is global on department code, enrollment year and type.

The current `GroupMembership` model connects a global user ID to a group ID and does not prove active membership in the institution that owns that group.

The current materials routes:
- List all private uploads by global uploader ID.
- List all shared general materials globally, without institution filter.
- Resolve cohort groups by group ID without checking institution ownership.
- Check uploader ownership on deletion, but do not scope the material lookup by institution.
- Validate cohort upload membership against a group and global user, without institution membership.

The current course-group join route can create/join a group by course code without checking verified academic registration. This is not acceptable for the intended product and must not be reused as the Learn course-access authority.

## Target ownership model

### Material

Add required `institutionId` for all institution-owned materials. Keep `uploaderId` as the global account identity.

Recommended fields:
- `institutionId`: required reference to Institution.
- `uploaderId`: required reference to User.
- `title`, `courseCode`, `fileUrl`, `fileType`.
- `visibility`: `private`, `institution`, or `group`.
- `groupId`: required only for `group` visibility and must reference a group in the same institution.
- Optional `courseId` once the institution-scoped Course model is ready; do not rely on free-text courseCode alone as proof of enrolment.

Compatibility decision: migrate the existing `isPrivate` and `scope` representation through a controlled adapter only after data reconciliation. Do not silently reinterpret old rows.

Indexes to evaluate after duplicate/data analysis:
- `{ institutionId: 1, uploaderId: 1, createdAt: -1 }`
- `{ institutionId: 1, visibility: 1, createdAt: -1 }`
- `{ institutionId: 1, groupId: 1, visibility: 1, createdAt: -1 }`
- Add course-specific indexes only after Course ownership and registration policy are approved.

### Group and GroupMembership

Add `institutionId` to Group. Every parentGroupId reference must resolve to a group in the same institution. Cohort uniqueness must include institution identity, for example `{ institutionId, deptCode, enrollmentYear, type }`.

GroupMembership remains linked to the global User, but every membership operation must verify that the user has an active InstitutionMembership for the group's institution. A group membership is not a substitute for institution membership.

For course groups, use the institution-scoped Course and verified CourseEnrollment records. Do not permit open self-enrolment by typing a course code. For cohorts, membership should be provisioned from trusted institutional academic data or an explicitly approved administrative workflow.

## Request and authorization contract

1. Authenticate the global account with existing `protect` middleware.
2. Resolve `req.tenant` and `req.membership` using the existing tenant-context middleware. The institution selector is not proof of access; active membership is required.
3. Reject missing/ambiguous tenant context. Do not fall back to global material queries.
4. Scope every material lookup, list, update and delete by `institutionId: req.tenant._id`.
5. For group resources, verify the group belongs to the selected institution and the user has active institution membership plus the required GroupMembership.
6. For institution resources, allow active members of that institution according to the institution's resource policy.
7. For private resources, allow the uploader and explicitly authorized institution administrators only.
8. For course resources, verify current academic session/semester and a verified CourseEnrollment in the same institution.
9. Use membership role from `req.membership.role` for institution permissions. Do not use global `req.user.role` as a substitute for institution-scoped authorization.
10. Do not expose file URLs before authorization. Deletion and any future replacement operation must use tenant-scoped database predicates.

## Migration and rollout gates

1. Inventory existing Material and Group records and relevant uploader/group memberships using a read-only report.
2. Establish authoritative institution ownership for each legacy record. Do not infer tenant ownership solely from department names, faculty codes, course codes or user profile fields.
3. Produce a dry-run mapping report with counts for confidently mapped, ambiguous and orphaned records.
4. Obtain explicit approval for ambiguous mappings and the migration plan.
5. Back up the database and test migration plus rollback on a restored non-production copy.
6. Add institution fields and compound indexes only after duplicate analysis and approved backfill strategy.
7. Migrate records in controlled batches with idempotency, audit logging and post-migration reconciliation.
8. Enable tenant middleware only for routes whose records and permissions are tenant-ready.
9. Keep legacy routes unavailable to multi-tenant users until they have equivalent tenant-safe behavior. Do not ship a global-query fallback.
10. Deploy behind a controlled release gate and verify tenant A cannot discover, read, upload into, alter or delete tenant B resources.

No production data migration is authorized by this design document.

## Required automated tests

- User without an active institution membership cannot access Learn institution resources.
- A user with memberships in multiple institutions must select an institution; no implicit cross-tenant aggregation.
- Tenant A cannot list, read, update or delete Tenant B materials, even with a valid material ID.
- A group ID from Tenant B cannot be used to upload or read cohort materials while Tenant A is selected.
- Non-members cannot read group-scoped materials.
- A private material is visible only to its owner and explicitly authorized institution administrators.
- A course code alone cannot grant course-group membership or course-resource access.
- Verified enrolment in Tenant A does not grant access to the same course code in Tenant B.
- Removing a group membership revokes group-material access without deleting the global account or unrelated memberships.
- Legacy records with no verified institution mapping remain quarantined from tenant-visible lists until reconciled.

## Release definition of done

Learn is ready for tenant-aware production use only when the data migration has an approved and tested rollback, every Learn route is tenant-scoped, the cross-tenant test matrix passes, file access is authorized before URL exposure, and web/mobile runtime checks pass.

Until then, this design is a planning baseline only; do not merge an incomplete route implementation or activate tenant access against unmigrated legacy records.
