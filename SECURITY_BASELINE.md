# FUASK Connect Security Engineering Baseline

Status: proposed implementation baseline; not a security certification.

## Security objectives

1. Protect student and staff records from unauthorized disclosure and modification.
2. Enforce least privilege at every API boundary, including department-scoped HOD operations.
3. Protect credentials and cryptographic keys separately from encrypted data.
4. Detect and investigate privileged actions.
5. Maintain recoverability through tested backups and documented incident response.

## Data classification

- Public: published university notices and public institutional information.
- Internal: ordinary operational content intended for authenticated users.
- Sensitive: student profiles, private messages, contact details and academic records.
- Restricted: authentication secrets, recovery material, administrative credentials and key-encryption keys.

Classification determines storage, access, retention, logging and export controls.

## Cryptographic design

- Use authenticated encryption (AES-256-GCM) for application-managed sensitive data at rest.
- Generate a unique random data-encryption key per record or appropriately scoped data object.
- Wrap data-encryption keys with a separately managed key-encryption key.
- Never hard-code encryption keys or store raw key material beside ciphertext.
- Use Android Keystore and Apple Keychain/Secure Enclave capabilities through vetted platform libraries where supported.
- Treat browser storage as untrusted when exposed to same-origin JavaScript. Persistent bearer tokens must not be stored in localStorage.
- Use TLS for transport and validate certificates through the platform networking stack.
- Version keys and ciphertext formats; document rotation, revocation, backup and recovery procedures.
- Do not invent cryptographic primitives or claim protection against a fully compromised, unlocked endpoint.

## Post-quantum readiness

Inventory all public-key operations and third-party protocol dependencies. Prepare a staged migration to NIST-standardized ML-KEM and ML-DSA through maintained, audited implementations. Do not substitute custom algorithms or silently change the existing messaging protocol. Define interoperability, downgrade prevention, key rotation and recovery tests before deployment.

## Authorization model

Authorization must be deny-by-default and centralized. Evaluate the effective role set, account status, resource ownership and organizational scope on the server. Client-side route guards are presentation controls only and are never authorization boundaries. Super-admin provisioning must remain outside ordinary role-promotion endpoints.

## Security telemetry

Record actor, action, target, outcome, timestamp, request correlation ID and source context for privileged operations. Do not log passwords, bearer tokens, private keys, plaintext messages or unnecessary student data. Privileged operations should fail safely if required audit persistence is unavailable, with a documented operational recovery path.

## Release gates

- Automated unit and integration tests for authentication, authorization and data validation.
- Dependency and secret scanning on every pull request.
- Static analysis and code review.
- OWASP MASVS/MASTG assessment for native clients.
- OWASP API Security testing for server routes.
- Authorized dynamic testing against staging only.
- Backup restoration and incident-response exercises.
- Signed release artifacts, SBOM and documented residual-risk acceptance.

## Explicit non-goals

No dark-web interaction, credential harvesting, exploitation of third-party systems, custom cryptographic primitives, or claims of being unhackable. All security testing must be authorized and scoped.

## Privileged role-change recovery

- Staff role changes are recorded as durable `RoleChangeJob` documents before group synchronization begins.
- Jobs retain the target account, requested role and institutional scope, requesting administrator, attempt count, status and bounded failure detail.
- The recovery queue is visible only to super-admin accounts; retry requests are audited.
- A job is claimable while pending/failed, or after a processing lease has been stale for at least five minutes. Atomic job claiming prevents two workers from processing the same live lease concurrently.
- One active role-change job per account is enforced through a sparse unique index on `activeUserId`; the field is released only after successful reconciliation. Production index creation must be verified before relying on this database constraint.
- Synchronization is idempotent and precedes account-role persistence. Institutional group authorization independently validates the current account role and scope.
- If group synchronization fails, the account role is not committed and the job remains failed for authorized retry. If the account save succeeds but audit or job completion fails, retry checks whether the requested role and scope are already applied to avoid incrementing the token version again.
- This workflow is not a MongoDB multi-document transaction. Operators must inspect failed/stale jobs and audit evidence; no automatic background worker is assumed.
