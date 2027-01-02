# Multi-tenant model ownership and index inventory

## Evidence boundary
Static review of model schemas and selected producer utilities on the `main` branch. No database index catalogue or production records were queried. Indexes below are schema-declared indexes, not proof that production has built them.

## Model assessment

| Model | Existing ownership fields | Current index / uniqueness notes | Tenancy decision needed |
|---|---|---|---|
| User | Global identity plus matricNumber, phoneNumber, department, faculty, role | Global unique email; sparse unique matricNumber and phoneNumber | Split global principal from institution membership without losing login compatibility |
| Announcement | audience, facultyCode, deptCode, level, createdBy | published/createdAt; audience and academic targeting | Add institutionId and scope all audience queries and notification events |
| Group | type, name, facultyCode, deptCode, enrollmentYear, courseCode, parentGroupId | cohort uniqueness currently based on deptCode/enrollmentYear/type | Define institution ownership and compound uniqueness for groups/course groups |
| GroupMembership | groupId, userId, role | Unique groupId/userId | Inherit institution from group; validate member has active institution membership |
| Material | uploaderId, courseCode, department, scope, groupId | No schema index identified in inspected file | Define institution/general/group visibility and enforce tenant-aware uploader/reader policy |
| Timetable | deptCode, facultyCode, level, courseCode, createdBy | deptCode/level/dayOfWeek | Add institutionId; replace department-based uniqueness/query assumptions with institution-aware scope |
| TimetableDocument | deptCode, facultyCode, level, uploadedBy | Unique deptCode/level | Unique institutionId/deptCode/level after data reconciliation |
| ExamSchedule | deptCode, facultyCode, level, courseCode, createdBy | deptCode/level/examDate | Add institutionId and scope all reads, writes and notifications |
| Notification | recipient, sourceType/sourceId, eventKey | Recipient timeline/read indexes; recipient/eventKey unique | Decide whether institutionId is required for all or only institutional notifications; scope producers and dedupe keys |
| Message | senderId, receiverId | Sender/receiver conversation indexes | Decide platform-wide vs institution-scoped messaging and enforce membership policy |
| MediaAttachment | senderId, receiverId | Sender/receiver index | Follow messaging ownership and authorization |
| Business | submittedBy, verifiedBy, status, promotion fields | Status/promotion and category/status indexes | Decide campus-only marketplace vs global listings; if tenant-owned add institutionId |
| LostFoundItem | reporterId, status, location | No schema index identified in inspected file | Decide institution boundary and add institutionId if campus-local |
| Post | groupId, authorId | groupId/pinned/createdAt | Inherit institution from group; verify parent group and tenant membership on every access |
| Comment | postId, authorId | postId/createdAt | Inherit tenant from post/group; prevent cross-tenant references |

## Important index migration implications

1. Group cohort uniqueness currently uses department code, enrollment year, and type without institution ID. The same department code in two universities could collide.
2. TimetableDocument uniqueness currently uses department code and level. It must become institution-aware before multiple institutions can use the same codes.
3. User email, phone and matriculation uniqueness are global today. Do not drop these indexes until identity linking, authentication lookup and duplicate reconciliation are designed.
4. GroupMembership's group/user unique index is structurally useful, but it does not prove that the user is an active member of the institution that owns the group.
5. Notification idempotency currently keys recipient/eventKey. Institutional event keys must be stable and tenant-specific to prevent collisions and wrong fan-out.
6. Creating an institutionId field and index alone is insufficient: all query predicates, authorization checks, event producers, background jobs and indirect lookups must use it.

## Worker and utility dependencies

- `utils/groupSync.js` creates school/faculty/department/cohort groups using legacy facultyCode/deptCode/enrollmentYear and joins users by global user ID. It must become institution-aware before auto-sync can support multiple institutions.
- `utils/academicNotificationEvents.js` targets academic events using deptCode and level; institution ID must travel through event creation, outbox persistence, recipient selection and delivery.
- `utils/notificationOutboxWorker.js` and `utils/cloudinaryCleanupWorker.js` are asynchronous paths and must be included in tenancy and lifecycle reviews.
- `utils/deleteUserData.js` currently performs cross-domain global account deletion. A separate membership-removal operation is required; deleting a membership must not delete a global account or another institution's data.

## Priority blockers discovered

### P0 — Before any tenant activation
- Decide global vs institution-scoped identity and account linking.
- Define institution and membership status transitions.
- Approve legacy role mapping and platform operator separation.
- Decide institution ownership for groups, academic records, marketplace, lost-and-found, social and messaging.
- Add tenant keys to institution-owned models and build migration reconciliation before route enforcement.

### P1 — Before enabling tenant-aware authentication
- Migrate login and registration without breaking existing FUASK users.
- Move department/faculty/year/admission attributes to membership or provide a safe compatibility adapter.
- Update group synchronization and academic notification targeting.
- Add institution-aware uniqueness and query indexes after duplicate analysis.

### P2 — Before production rollout
- Route-level cross-tenant read/write/delete tests.
- Worker, event, notification and file-access isolation tests.
- Backups, staging restore verification, deterministic dry-run report and tested rollback.
- Production telemetry and an explicit change approval.

## No-change statement
This document records source-level findings only. No model, index, application route, user record, database, environment, or deployment was changed.
