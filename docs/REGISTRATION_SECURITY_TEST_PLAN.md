# Student Registration Security — Test-First Implementation Plan

**Status:** Planning artifact only. No runtime behavior is changed by this document.

## Scope

This plan covers `POST /api/auth/register/student` and the coordinated frontend registration/verification flow. It does not treat matriculation-number syntax or email OTP as proof that the requester is the legitimate holder of a university student record.

## Confirmed current behavior

- The route queries `User.findOne` by matriculation number and email.
- A collision can return HTTP 409, while a new account returns HTTP 201.
- A matching unverified account can return HTTP 200 and trigger a fresh OTP.
- Mongo duplicate-key races also return HTTP 409.
- The new-account path persists the user before attempting OTP email delivery.
- The frontend registration screen currently treats any 2xx response as a created account and navigates to OTP verification using the submitted email.
- Registration is limited to five requests per IP per hour by the current in-process limiter.
- There is no authoritative student Registry record or atomic identity-claim mechanism in the inspected implementation.

## Security boundary

A generic HTTP response is not sufficient anti-enumeration protection if the endpoint still sends an email only for eligible/new matric numbers. An attacker controlling the submitted email can observe whether an OTP arrives. More importantly, sending an OTP to an email supplied alongside a guessed matric number does not establish ownership of that matric number.

Until an authorised Registry source and verification channel are available, do not describe registration as verified student identity proof. Do not invent a student record, serial ceiling, Registry contact address, or transfer-number pattern.

## Required test suite

Build isolated route tests with controlled model and email-provider dependencies. Tests must not contact MongoDB, Resend, or production services.

| ID | Scenario | Required assertion |
|---|---|---|
| REG-01 | Valid, eligible student registration | Account-claim eligibility is established before any account is created or OTP is sent. |
| REG-02 | Existing matriculation record | Public response does not disclose record existence; no OTP is sent to an attacker-supplied address. |
| REG-03 | Existing email with another matriculation number | No account details or record-existence signal is disclosed. |
| REG-04 | Existing unverified account retry | Recovery uses a proof bound to the original account; arbitrary submitted email/password combinations cannot trigger OTP delivery. |
| REG-05 | Mongo duplicate-key race | Response and observable side effects do not disclose which unique field collided. |
| REG-06 | OTP provider failure | No unusable account is left in a state that cannot be safely recovered; retry is idempotent. |
| REG-07 | Concurrent claims for one Registry record | Exactly one claim succeeds; the claim is atomic and replay-safe. |
| REG-08 | Same request replay | Idempotency behavior is deterministic; duplicate requests do not create duplicate accounts or uncontrolled OTP sends. |
| REG-09 | Distributed guessing | Layered limits and monitoring cover IP, device/session signals, and per-record claim attempts where appropriate. |
| REG-10 | Frontend response handling | Client never routes to OTP verification unless the server confirms that a verification challenge was actually issued to the already-verified contact channel. |
| REG-11 | Invalid matric syntax/admission type | Existing format validation remains intact and is not mistaken for identity verification. |
| REG-12 | Transfer applicant | Registration remains blocked from inventing a transfer format; Registry-confirmed transfer rules are required. |

## Implementation sequence

1. **Define the Registry integration contract.** Identify the authorised source, minimum fields, record freshness, contact-channel ownership, claim-token issuance, revocation, and support fallback. The university must provide this; the application team must not infer it.
2. **Add a student-record claim model/service.** Store a stable Registry reference, claim state, expiry, attempt counters, and audit metadata. Enforce one claim per Registry record with a database uniqueness constraint and atomic state transition.
3. **Separate eligibility from account creation.** No student account is created solely because a syntactically valid matric number was submitted.
4. **Design non-enumerating public responses and side effects together.** Response status/body, email delivery, timing, retries, and duplicate-key handling must not provide a practical record-existence oracle.
5. **Coordinate frontend contract.** Distinguish “request accepted,” “challenge issued,” and “support/identity verification required” without exposing whether a record exists.
6. **Add layered abuse controls.** Use a shared/distributed rate-limit store in production; retain IP limits but do not rely on per-process memory limits alone.
7. **Run route tests, model/index tests, concurrency tests, and client contract tests.** Then perform staging verification with synthetic records before considering rollout.

## Dependencies and decisions still required

- Registry owner and authorised technical contact.
- Whether Registry records contain a verified institutional email/phone or another trusted contact channel.
- Whether the Registry can issue a one-time claim token or support a secure lookup/claim API.
- Approved process for students whose contact details are missing or incorrect.
- Retention period and access policy for claim attempts and audit records.
- Shared rate-limit/cache infrastructure available in the deployed backend.

## Explicit non-goals

- No population-count-derived matriculation serial ceilings.
- No assumption that a four-digit serial is contiguous or unique across years/admission categories.
- No universal `TR` segment or guessed transfer format.
- No claim that email OTP proves student identity.
- No production data changes, migration, merge, or deployment as part of this planning artifact.
