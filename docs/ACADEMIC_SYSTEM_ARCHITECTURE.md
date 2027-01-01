# FUASK Connect Academic Management System — Architecture and Delivery Plan

**Status:** Architecture baseline; AWS RDS instance inspection and institution data-source approval are pending.  
**Scope:** Multi-institution academic management platform, initially piloted with FUASK.  
**Date:** 2027-01-01

## 1. Purpose and system boundaries

Build a secure academic management system (AMS) for course registration, results, academic standing, fees, payments, transcripts, timetables and student services. The platform must support multiple institutions without mixing their records.

FUASK Connect currently uses MongoDB Atlas for app identity, social/community features, marketplace and notifications. The academic domain should use a relational database because registrations, results, approvals, invoices and payments require referential integrity and transactional workflows.

**Provisional database recommendation:** Amazon RDS for MySQL, subject to inspection of the already-created RDS instance, its engine/version, region, storage, VPC, backup and encryption settings. Do not create a second database or upgrade the existing instance until that inspection is complete.

The academic service should be deployed inside AWS networking (initial target: ECS Fargate) so it can reach a private RDS instance without exposing the database to the public internet. Keep the current Render/MongoDB API running for existing app features during the transition. Do not assume Render can reach a private RDS instance.

## 2. Target deployment architecture

- **Academic API:** Node.js service on Amazon ECS Fargate, in private application subnets, behind an HTTPS Application Load Balancer.
- **Database:** Amazon RDS for MySQL in private database subnets, with encryption at rest, TLS in transit, automated backups and point-in-time recovery.
- **Secrets:** AWS Secrets Manager for database credentials and integration credentials. Runtime database users receive least-privilege permissions; migration credentials are separate.
- **Import staging:** Private Amazon S3 bucket for institution-authorised CSV/XLSX files and reconciliation outputs. Enable encryption, lifecycle rules and restricted access.
- **Operations:** CloudWatch logs, metrics and alarms for database availability, connection pressure, API errors, sync failures and import failures.
- **Connections:** Start with the MySQL driver and bounded connection pool. Add RDS Proxy when concurrency and connection churn justify it.
- **Network:** No public database access. Security groups allow MySQL only from the academic API task security group. Use private subnets and controlled egress.
- **Delivery:** CI runs schema migration checks, unit/integration tests and security scans. Production migrations are reviewed and run as a separate release step.

This architecture is intentionally separate from the current Render-hosted API until a verified network path and migration strategy exist.

## 3. Multi-tenant relational domain model

Every tenant-owned record must carry an `institution_id`. Enforce tenant scoping in service queries and authorization checks, not only in the UI.

### Institution and academic structure
- `institutions`, `campuses`
- `faculties`, `departments`
- `programmes`, `programme_levels`
- `academic_sessions`, `semesters`
- `grading_scales`

### People and identity mapping
- `students`, `staff`
- `student_identifiers` (matriculation numbers and institution-issued identifiers)
- `staff_assignments`, `staff_roles`
- `external_records` for source-system IDs and reconciliation

Do not use email address as the primary academic identity. Map FUASK Connect account IDs to institution-owned student/staff records using verified external identifiers.

### Curriculum and registration
- `courses`, `programme_courses`, `course_prerequisites`
- `registration_periods`
- `course_registrations`, `registration_events`
- `course_add_drop_events`

A registration must be unique within its institution, student, session, semester and course. Preserve history: dropping a course creates a status/event record rather than physically deleting the registration.

### Results and academic standing
- `assessments`, `results`
- `result_approvals`, `approval_workflows`
- `semester_gpa`, `cumulative_gpa`
- `academic_standing`

Results must have explicit states such as draft, submitted, approved and published. Students can only see published results. Approval actions must be role- and institution-scoped, immutable in the audit trail and protected by transactions.

### Finance and documents
- `fee_schedules`, `student_invoices`, `payments`, `receipts`
- `transcripts`, `academic_documents`
- Payment provider references and reconciliation states

Never store card numbers, CVV or payment credentials. Use a PCI-compliant payment provider and store only provider transaction identifiers and payment status.

### Governance and synchronization
- `audit_logs`, `access_events`
- `import_batches`, `import_rows`, `sync_jobs`
- `reconciliation_cases`, `external_records`

Recommended unique keys are composite and tenant-scoped, for example `(institution_id, student_id, academic_session_id, semester_id, course_id)`.

## 4. Source-of-truth and data synchronization

The university-owned RMS/SIS remains the source of truth for official identity, approved course catalogues, registrations, results, fees and transcripts. FUASK Connect owns its app authentication, social graph, notifications and marketplace data.

Two controlled ingestion paths are required:

### A. Authorised manual import
1. An institution-authorised officer uploads a CSV/XLSX file to a restricted S3 staging location.
2. Validate file type, size, checksum, schema, institution scope and required identifiers.
3. Match rows using institution-issued external IDs; do not match on name or email alone.
4. Detect duplicates, invalid references and conflicting records.
5. Produce a preview with accepted/rejected rows and reasons.
6. Require explicit approval by an authorised officer.
7. Import accepted rows in database transactions with an immutable batch and row audit trail.
8. Retain source file metadata and reconciliation results according to the institution's retention policy.

### B. Official API synchronization
1. Obtain written approval and API documentation from the institution's IT department.
2. Use scoped credentials stored in Secrets Manager; never request or store an IT staff member's personal password.
3. Fetch records incrementally using source IDs, cursors or change timestamps.
4. Make sync jobs idempotent and record source version, checksum, timestamps and outcome.
5. Reconcile conflicts rather than automatically overwriting approved academic records.
6. Log every import/update and provide a retryable failure queue.

Do not scrape the live RMS, reverse-engineer production endpoints, or connect directly to the university database without explicit written authorisation. The supplied RMS ZIP is a development copy and is suitable only for compatibility review and synthetic-data testing.

## 5. Core workflows and integrity rules

### Course registration
- Institution configures sessions, semesters, programme curricula and registration windows.
- Student eligibility is checked against active status, programme, level, prerequisites, holds and approved course load.
- Registration, capacity checks and add/drop events execute transactionally.
- Students see a registration receipt and current registration state.
- Conflicting official source records enter reconciliation; no silent overwrite.

### Results
- Lecturers submit results within assigned course/session scope.
- HOD/Dean/Senate approvals follow the institution's configured workflow.
- Approved results become published only after final approval.
- Corrections create a new version and audit event; never erase the prior approved result.

### Fees and payments
- Fees are generated from institution-approved schedules.
- Invoice and payment states are separate.
- Payment callbacks are signature-verified and idempotent.
- Receipts are generated only after provider confirmation and reconciliation.

### Transcripts and documents
- Generate only from approved/published records.
- Apply staff/student authorization, audit access and watermark or verification metadata where required.

## 6. Security and privacy baseline

- Tenant isolation on every read/write path; no cross-institution queries by default.
- Role-based and scope-based access for student, lecturer, HOD, Dean, Senate, bursary and system administrator.
- MFA for privileged institution and platform administrators.
- TLS for all network connections; encryption at rest for RDS, S3 and backups.
- Separate runtime, migration, import and read-only sync database roles.
- Secrets Manager for credentials; no secrets in source code, mobile builds or logs.
- Audit sensitive reads and all academic mutations without logging passwords, OTPs, message plaintext or payment secrets.
- Rate limits, input validation, parameterized SQL and transaction boundaries.
- Retention, export, correction and deletion rules defined with each institution before production data onboarding.
- Backups and restore tests are required before live academic data is imported.

## 7. Delivery phases

### Phase 0 — inspect existing AWS resources (no changes)
- Confirm AWS region, RDS engine/version, instance class, storage, VPC/subnets, public accessibility, security groups, backups and encryption.
- Confirm whether the existing instance is development or production.
- Review cost and recovery requirements.
- Do not share passwords, access keys, secret values or full connection strings in chat.

### Phase 1 — isolated development environment
- Create a separate development database/schema or isolated RDS instance only after confirming the current resource.
- Add versioned SQL migrations and rollback/forward-fix strategy.
- Build tenant, institution, people, curriculum and registration tables.
- Seed synthetic FUASK data only.

### Phase 2 — institution integration
- Obtain written university IT approval, data dictionary and API/import contract.
- Build S3 staging, validation, preview, approval, idempotent import and reconciliation.
- Run a synthetic-data dry run and institution-approved pilot.

### Phase 3 — academic workflows
- Course registration and add/drop.
- Results processing and multi-stage approvals.
- GPA and academic standing calculations with institution-approved grading rules.
- Timetable and document/transcript services.

### Phase 4 — finance and scale
- Fee schedules, invoices, payment provider integration and receipts.
- Institution onboarding, configuration, tenant billing and operational reporting.
- Load tests, disaster recovery tests and security review.

## 8. Release gates

No production academic data may be imported or modified until all of the following are true:
- RDS resource and environment are positively identified.
- University IT authorises the source data/API/import and confirms data ownership.
- Tenant isolation and institution-scoped roles are tested.
- Backup restore and rollback/reconciliation procedures are proven.
- Data import preview and officer approval are enabled.
- Production access, retention and audit requirements are signed off.

The current RMS development ZIP is not a production database and must not be connected to the AWS academic database.
