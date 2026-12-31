# FUASK Connect backend security review

**Review date:** 31 December 2026  
**Repository:** `Emiyjay/fuask-connect-backend`  
**Reviewed ref:** `main` at `9d9ebd8dc750dc0606fe6f28713d4b97dd99a479`  
**Scope:** Read-only source review and targeted remediation. No production testing or configuration changes.

## Executive summary

The review identified one high-priority multipart authorization flaw and three additional areas requiring hardening or policy validation. This change set fixes the multipart middleware ordering and adds regression coverage for the ordering contract. The remaining findings are documented but are not represented as fixed.

## Findings

### FC-SEC-001 — Cohort material authorization runs before multipart parsing

**Severity:** High  
**Confidence:** Confirmed code-level flaw  
**Status in this branch:** Remediated in code; regression tests added; runtime suite still needs execution.

The upload route previously called `authorizeMaterialUpload` before Multer. Multipart form fields such as `scope`, `isPrivate`, and `groupId` are not populated on `req.body` until Multer parses the request. The authorization middleware could therefore treat a cohort-shared upload as a general/private upload and skip membership verification. The handler later accepted the cohort `groupId`.

**Change:** `uploadField` now supports an optional `beforeUpload` middleware. It runs after Multer and file-signature validation, but before Cloudinary upload. The materials route uses this hook for cohort authorization. This avoids sending unauthorized files to Cloudinary and avoids orphaned remote uploads caused by authorization failure.

**Regression coverage:** `test/material-upload-order.test.js` checks that the authorization hook sees parsed fields and that a denied authorization prevents the Cloudinary stage from running. Existing `test/material-access.test.js` continues to cover the membership policy helper.

### FC-SEC-002 — OTP resend quota is IP-based, not account-based

**Severity:** Medium  
**Confidence:** Confirmed design limitation  
**Status in this branch:** Account-level hardening implemented; CI and runtime verification pending.

The resend endpoint previously relied on a three-per-15-minute IP limiter and had no per-account quota. The account-level reservation now applies to every verification OTP issuance path, including unverified registration retries. It enforces a one-minute cooldown and a maximum of three sends in a rolling one-hour window using a conditional atomic MongoDB update. The IP limiter remains in place, and the resend endpoint keeps the same response for unknown, verified, and pending accounts.

**Verification:** Added `test/otp-resend-limit.test.js` to check policy constants and the atomic reservation update shape. Runtime database behavior and concurrent-request integration still require CI or integration-test verification. Password-reset OTP policy is unchanged.

### FC-SEC-003 — Assignment-group source authorization is incomplete

**Severity:** Medium  
**Confidence:** Strong code-level concern; exact policy needs validation  
**Status:** Open.

The assignment-group generator checks the caller's broad staff role, but the reviewed route does not establish that the caller is responsible for the selected source group or that the submitted course code matches the source group's course code.

**Recommended work:** Require an eligible source-group type, canonical course-code equality, and an explicit lecturer/course or HOD/department authorization relationship before reading members or creating assignment groups. Do not infer the institution's assignment policy from role names alone.

### FC-SEC-004 — Course-group self-enrolment is not tied to a canonical enrolment source

**Severity:** Medium  
**Confidence:** Policy-dependent concern; not confirmed as a vulnerability  
**Status:** Partially hardened; canonical enrolment policy remains open.

The route accepts a user-supplied course code, creates a public course group when no matching group exists, and enrols the caller. The repository review did not establish an authoritative course-registration catalogue or an approved self-enrolment policy.

**Change:** Course-code input is now type-checked and constrained to a 3–32 character alphanumeric/hyphen format. Joining by course code always creates a normal member membership, regardless of account role. A lecturer, HOD, or dean can no longer gain course-group admin privileges merely by joining a code. Elevated course-group membership must be provisioned through an authorized administrative process.

**Remaining risk / product decision:** The endpoint still permits self-enrolment and creates a public group for an unknown code. The repository has no authoritative course catalogue or registration feed to validate the code or student eligibility. Do not treat this finding as fully closed until FUASK confirms the intended policy and supplies a trusted course/registration source or an approved group-provisioning workflow.

## Positive controls observed

- OTP values are bcrypt-hashed and expire.
- OTP verification uses conditional database updates to cap incorrect attempts.
- JWT authentication checks token version and account status.
- Private message retrieval is scoped to conversation participants.
- Notification queries are scoped to the authenticated recipient.
- Group-post operations apply membership and moderation checks in the reviewed paths.
- Uploads use memory storage, file-size limits, and signature checks.

## Verification limitations

- This review is based on source inspection, not a production penetration test.
- The new regression tests have been committed but were not executed in a local checkout as part of this GitHub-only change workflow.
- CI results should be checked on the pull request before merge.
- Frontend rendering/XSS review and full dependency audit remain separate work items.
- No live API, database, Cloudinary account, Render service, or production environment was modified.
