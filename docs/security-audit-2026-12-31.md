# FUASK Connect backend security review

**Review date:** 31 December 2026  
**Repository:** `Emiyjay/fuask-connect-backend`  
**Reviewed ref:** `main` at `9d9ebd8dc750dc0606fe6f28713d4b97dd99a479`  
**Scope:** Read-only source review and targeted remediation. No production testing or configuration changes.

## Executive summary

The review identified one high-priority multipart authorization flaw and four additional areas requiring hardening or policy validation. The change set fixes multipart authorization ordering, adds account-level verification OTP limits, constrains assignment-group generation and staff membership, and validates messaging public-key encoding. Course enrolment policy and messaging-key ownership/recovery remain open design questions. Regression tests have been added, but runtime and CI verification remain pending.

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

The assignment-group generator checks the caller's broad staff role, but the reviewed route did not establish that the caller was responsible for the selected source group or that the submitted course code matched the source group's course code.

**Change:** Generation now requires a course source group, exact normalized course-code matching, an admin membership for eligible staff, and matching stored department/faculty scope where available. Only student memberships are included, and group-generation inputs are bounded. A super admin retains the documented override.

**Remaining limitation:** FUASK still needs an authorized workflow for provisioning course-group staff admin membership. Joining by course code no longer grants that privilege.

### FC-SEC-004 — Course-group self-enrolment is not tied to a canonical enrolment source

**Severity:** Medium  
**Confidence:** Policy-dependent concern; not confirmed as a vulnerability  
**Status:** Partially hardened; canonical enrolment policy remains open.

The route accepts a user-supplied course code, creates a public course group when no matching group exists, and enrols the caller. The repository review did not establish an authoritative course-registration catalogue or an approved self-enrolment policy.

**Change:** Course-code input is now type-checked and constrained to a 3–32 character alphanumeric/hyphen format. Joining by course code always creates a normal member membership, regardless of account role. A lecturer, HOD, or dean can no longer gain course-group admin privileges merely by joining a code. Elevated course-group membership must be provisioned through an authorized administrative process.

**Remaining risk / product decision:** The endpoint still permits self-enrolment and creates a public group for an unknown code. The repository has no authoritative course catalogue or registration feed to validate the code or student eligibility. Do not treat this finding as fully closed until FUASK confirms the intended policy and supplies a trusted course/registration source or an approved group-provisioning workflow.

### FC-SEC-005 — Messaging public keys are accepted without format validation

**Severity:** Medium  
**Confidence:** Confirmed input-validation gap  
**Status in this branch:** Input validation and no-silent-replacement guard implemented; runtime route tests and CI pending.

The authenticated public-key registration endpoint previously accepted any non-empty string. The public-key lookup endpoint could then return malformed key material to clients. This can cause client-side decoding or cryptographic operations to fail and allows invalid key records to be persisted.

**Change:** Registration now accepts only canonical standard-base64 values that decode to exactly 32 bytes, the public-key length required by `tweetnacl.box`. Lookup also withholds malformed legacy records instead of returning them to clients. The validation is isolated in `utils/validatePublicKey.js`. Registration is now atomic and idempotent for the same key: it can initialize a missing key or re-submit the already registered key, but returns HTTP 409 if a different key is already registered. This prevents ordinary login/session restoration from silently replacing an established messaging identity.

**Regression coverage:** `test/public-key-validation.test.js` covers a valid 32-byte key and rejects missing, malformed, non-canonical, and wrong-length values. `test/public-key-registration.test.js` checks the atomic empty-or-same-key update condition and the conflict path.

**Remaining limitation:** This validates key encoding and prevents silent replacement, but does not establish cryptographic ownership or authenticity. The current schema stores only one key per account. Account-bound private-key storage, explicit key rotation, and historical-message recovery require a coordinated lifecycle design; this change does not claim to solve those issues. Existing clients with a local key that differs from the server key will receive HTTP 409 and need a safe recovery/migration flow rather than having either key overwritten.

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
- Regression tests have been committed but were not executed in a local checkout as part of this GitHub-only change workflow.
- No GitHub Actions workflow run was returned for the latest commit at the time of review.
- Frontend rendering/XSS review and full dependency audit remain separate work items.
- No live API, database, Cloudinary account, Render service, or production environment was modified.
