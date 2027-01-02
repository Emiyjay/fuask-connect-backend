# Read-only route and identity dependency inventory

## Scope and evidence
This is a static source review of the repository's `main` branch at the time of inspection. It does not inspect production database contents, runtime traffic, environment secrets, or deployed code. The inventory is intentionally read-only.

## Application route surface

| Mount | Route module | Main data domains | Identity / authorization dependencies |
|---|---|---|---|
| /api/auth | routes/auth.js | User, credentials, OTP, profile, account deletion | Global email/matric/phone lookup; User.role; accountStatus; department/faculty fields; tokenVersion |
| /api/admin | routes/admin.js | Users, audit logs, marketplace, timetable, announcements | Global roles hod/dpr/dean/super_admin; deptCode/facultyCode; global User queries |
| /api/announcements | routes/announcements.js | Announcements, notification outbox | Global roles; facultyCode/deptCode audience targeting; createdBy |
| /api/notifications | routes/notifications.js | Notification | Recipient User ID; notification targeting currently uses global identity fields |
| /api/groups | routes/groups.js | Group, GroupMembership, User | Group type/course code; global role; user matric/email; no institution key in observed route queries |
| /api/social | routes/social.js | Follow, User | User-to-user relationships; global user identity |
| /api/connections | routes/connections.js | Connection, Block, User | Student-only global directory; global accountStatus/isVerified/role |
| /api/materials | routes/materials.js | Material, Group, GroupMembership | uploader identity, User.role, User.department, group membership |
| /api/messages | routes/messages.js | Message, MediaAttachment, Block | Sender/receiver global User IDs; direct messaging relationship |
| /api/message-directory | routes/message-directory.js | User directory | User identity and role/profile fields |
| /api/student-directory | routes/student-directory.js | User directory | Student role, matriculation and academic fields |
| /api/lostfound | routes/lostfound.js | LostFoundItem | Reporter ownership; global super_admin role |
| /api/marketplace | routes/marketplace.js | Business | Submitter/owner IDs; dpr/super_admin privileges |
| /api/posts | routes/posts.js | Post, Comment, Group, GroupMembership | Group membership and global role; group access currently supplies the content boundary |
| /api/timetable | routes/timetable.js | Timetable, TimetableDocument, ExamSchedule | deptCode/facultyCode and global role |
| /api/timetable-admin | routes/timetable-admin.js | Timetable, TimetableDocument, ExamSchedule | deptCode/facultyCode and global role |

## High-risk identity coupling

### Authentication and session
- `routes/auth.js` creates student and staff users directly in `User`.
- Student registration treats matriculation number and email as global uniqueness checks.
- Staff registration treats phone number and email as global uniqueness checks.
- Login resolves a global User by email, matriculation number, or phone.
- JWT generation currently embeds `user.role`; tenant-aware sessions must not trust that claim as the institution role.
- `middleware/auth.js` reloads the global User and checks account status. This remains the platform authentication layer during migration.
- `/api/auth/me` returns institution-specific profile attributes directly from User.

### Authorization and institutional hierarchy
- `routes/admin.js`, `routes/announcements.js`, `routes/timetable.js`, and `routes/timetable-admin.js` use legacy roles and global department/faculty codes to scope permissions.
- `utils/adminScope.js` encodes HOD, Dean, DPR and super-admin scoping against global User/department data.
- Legacy role values in User include student, lecturer, hod, dean, sug, dpr, and super_admin. The current membership enum does not represent all of these.
- No role conversion should be implemented until the permission matrix is formally approved.

### Content and community boundaries
- Group, GroupMembership, Post and Comment models are connected through group IDs; observed route queries do not include institution IDs.
- Connections, Follow and Block model relationships use global user IDs.
- Messages and media attachments use global sender/receiver IDs.
- Notifications are recipient-scoped by global user ID; notification producers can include institutional targeting based on legacy fields.
- Marketplace, lost-and-found, and materials use submitter/uploader or group access checks, but no universal institution key was observed in the inspected route code.
- These are product-policy decisions: some features may be institution-owned; others may intentionally be platform-wide. Do not add tenant scoping mechanically without defining ownership.

## Model-level inventory

### Institution-scoped candidates
Announcement, ExamSchedule, Group, GroupMembership, LostFoundItem, Material, Timetable, TimetableDocument, and institution-targeted notifications.

### Potentially platform-wide or user-global
User authentication identity, Connection, Follow, Block, direct Message/MediaAttachment, global notification preferences, and platform operator audit/security records.

This is a classification for review, not a final tenancy decision. Several models may need both global and institution-specific fields or explicit visibility scopes.

## Deletion and lifecycle coupling
- `utils/deleteUserData.js` removes or updates records across groups, posts/comments, messages, media attachments, connections, notifications, marketplace, lost-and-found, materials, timetable, announcements, audit logs and User.
- Membership lifecycle must integrate with account deletion carefully. Deleting one institutional membership must not delete a global User or unrelated institution memberships.
- Existing account deletion behavior is global and destructive to all associated data; it must be re-designed before multi-institution memberships are enabled.

## Critical implementation blockers

1. **No tenant key in current data model for most records.** The existing tenant middleware cannot protect a route until the route's underlying records have a trustworthy institution association.
2. **Legacy role is deeply embedded.** Authorization decisions in route modules and utilities read `req.user.role`; tenant role must eventually come from verified membership.
3. **Department/faculty scoping is global.** Existing filters use `deptCode` and `facultyCode` without institution ID. Identical codes across universities would collide or leak scope.
4. **Groups are not tenant-bound.** Course groups are resolved by courseCode and club groups by name/parent ID. Cross-institution collision and unauthorized discovery risks must be addressed before multi-tenant activation.
5. **Global account deletion conflicts with multi-membership.** Membership removal and platform account deletion need separate workflows and authorization.
6. **Global identifiers are currently unique.** Matriculation and phone indexes cannot be changed until login, registration, recovery, and account-linking behavior are specified.
7. **Notification producers need tenant-aware targeting.** Updating only notification read routes will not prevent cross-institution fan-out or stale recipient selection.
8. **Background workers and indirect writes need review.** Notification outbox and Cloudinary cleanup workers, academic notification producers, and group synchronization must be included in tenant-boundary design.

## Recommended enforcement order

1. Identity contract and migration tooling (read-only first).
2. Institution provisioning and membership administration with audit trails.
3. Tenant-aware auth/session resolution while retaining legacy login compatibility.
4. Explicit institution association for Group and academic records.
5. Announcements and timetable / exam scheduling.
6. Materials and group posts/comments.
7. Marketplace, lost-and-found and student directory visibility.
8. Notifications, background jobs and all producer paths.
9. Messaging, connections and social features after deciding whether these are global or institution-specific.
10. Admin dashboards, audit scopes, account deletion and index retirement.

This order is provisional; route dependency and data ownership decisions may change it.

## Verification still required
- Review all model schemas and indexes, including every route's query predicates and all background worker producers.
- Confirm whether the repository default branch changed after this inventory.
- Add route-level tests proving both allowed same-tenant access and denied cross-tenant access.
- Validate with a staging database snapshot only after authorization and backup approval.

## Safety
No application code, database records, indexes, production services, or deployed environments were changed by this inventory.
