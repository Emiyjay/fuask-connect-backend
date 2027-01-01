# RMS Development Copy — Security and Integration Assessment

**Assessment date:** 1 January 2027  
**Source:** User-supplied `results zip.zip`  
**Environment classification:** Development copy only; not the university production service  
**Local hardening commit:** `7dfce0af062b3bd9cace4dc7af3f27f6d0762d28`

## Executive decision

Treat the PHP/MySQL Results Management System (RMS) as a separate institutional application. Do not copy its database into FUASK Connect or connect the mobile client directly to its database. Integrate through a narrowly scoped, authenticated API adapter after the actual university schema and ownership have been verified.

The supplied archive does not include the authoritative live database schema or a database dump. Its migration is therefore not approved for production execution.

## Code-level findings and local remediation

The development copy contained these issues:

- Authentication compared legacy MD5 password digests. Successful legacy logins now attempt to upgrade to PHP `password_hash()`; modern hashes are checked with `password_verify()`.
- Production error display was forced on in the public entry point and several controller actions. Error visibility is now controlled centrally by `APP_ENV`.
- Session cookies lacked explicit hardening and inactivity expiry was not enforced. Strict mode, HttpOnly, SameSite=Lax, HTTPS Secure, session rotation after login and inactivity expiry were added.
- HOD, Dean and Senate result approval routes lacked consistent action-level role checks. Approval dashboards/actions now enforce roles and course department/faculty scope.
- Student search and department lookup returned more identifying data than needed. Search is staff-role-gated and department/faculty-scoped; the department API no longer returns matriculation numbers.
- Course drops physically deleted registration rows. The drop operation now retains the record by marking it dropped.
- Staff creation and CSV import used a known default password. New staff creation now requires a 12–256 character password and stores a modern hash for new authentication.
- Debug logging included uploaded staff row data. Password-bearing row dumps were removed.
- The supplied SQL migration contained malformed/unsupported foreign-key ALTER fragments. Those fragments were removed and the migration is explicitly marked as a schema-specific baseline requiring review.

## Verification performed

- PHP syntax check: 131 application PHP files passed `php -l`.
- Added `tests/AuthModelPasswordUpgradeTest.php`; the test passed for legacy upgrade, modern verification, wrong-password rejection and table-name allow-listing.
- Configuration loading from a local `.env` file was checked.
- Full HTTP login flow was not verified: this execution environment lacks the PDO MySQL driver and no isolated MySQL instance/schema was supplied.
- The SQL migration was not executed or validated against a real MySQL schema.
- No production database, student records, credentials or university server were changed.

## Required before RMS deployment

1. Obtain the exact development database schema and a synthetic-data database dump.
2. Confirm MySQL/MariaDB version and validate every migration against a disposable database.
3. Run end-to-end authentication, course registration, result entry, approval, transcript and report tests.
4. Verify authorization with student-to-student, lecturer-to-student, HOD-to-department, Dean-to-faculty and Senate-role test cases.
5. Configure a dedicated PHP hosting target, domain, environment variables, database and backup/restore process.
6. Complete a security review and confirm the university's approval for any integration with its records.

## FUASK Connect integration architecture

- Keep RMS as an institution-specific academic source until the institution authorizes a replacement.
- Place an API adapter between FUASK Connect and RMS; never expose RMS SQL credentials to mobile/web clients.
- Link identities using an institution-scoped external student identifier. Do not treat a matriculation number alone as a globally unique identity.
- Scope every academic record, course, registration, result, file and notification to an institution.
- Keep results read-only until the source system's approval and publication status are confirmed.
- Do not display fees or payments as operational until the institution and an approved payment provider have authorized the integration.
- Use payment idempotency, signed provider webhooks, reconciliation and an auditable transaction ledger; do not store card credentials.
- Mask matriculation numbers and contact details in student-facing UI by default, while enforcing server-side authorization and response minimization.

## Multi-institution requirements

Before national expansion, the platform data model must consistently scope users, academic structures, course catalogues, academic periods, enrolments, groups, services, files, notifications, billing and audit events by `institutionId`. Tenant context must come from verified server-side identity/session claims, not a client-supplied identifier. Cross-tenant access tests are release blockers.

## Deployment status

The existing FUASK Connect frontend and backend production deployments were already healthy/ready at the time of inspection. No new application deployment was triggered from this assessment: the RMS copy has no confirmed hosting target or verified database, and the backend academic-registration PR is not ready for production because current student enrolments have not been imported and validated.
