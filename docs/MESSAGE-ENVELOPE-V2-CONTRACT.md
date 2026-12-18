# FUASK Connect — Versioned Multi-Device Message Contract

Status: initial backend validator, persistence schema and transactional send endpoint are implemented on the draft branch; read/client integration and concurrency assurance remain incomplete. **Not deployed and not a cryptographic certification.**

## 1. Compatibility boundary

- Existing messages without `encryptionVersion` are legacy version 1.
- Version 1 continues to use `ciphertext`, `nonce`, `senderCiphertext`, and `senderNonce` exactly as currently stored.
- Version 2 uses a separate structured envelope field. It must not overload or rewrite the legacy fields.
- The read path must dispatch by version. Missing version means legacy v1; unknown versions must fail closed and remain retrievable as opaque records for later client support.
- No background conversion of old ciphertext is permitted. The server does not possess plaintext or private keys and cannot migrate encrypted content.

## 2. Proposed version 2 message shape

The following is the version 2 send API shape:

```json
{
  "encryptionVersion": 2,
  "protocol": "nacl-box-v1",
  "senderDeviceId": "stable-installation-id",
  "senderKeyFingerprint": "64-character-lowercase-hex",
  "recipientId": "MongoDB-user-id",
  "senderDeviceKeySetVersion": 12,\n  "recipientDeviceKeySetVersion": 7,
  "envelopes": [
    {
      "deviceId": "recipient-device-id",
      "keyFingerprint": "64-character-lowercase-hex",
      "nonce": "base64",
      "ciphertext": "base64"
    },
    {
      "deviceId": "sender-device-id",
      "keyFingerprint": "64-character-lowercase-hex",
      "nonce": "base64",
      "ciphertext": "base64"
    }
  ]
}
```

The sender creates a separately encrypted copy for each authorized recipient device and for the sending device's own history. Each envelope is encrypted client-side. The server stores ciphertext only.

The exact wire encoding, cryptographic associated data, nonce rules, and payload size limits must be specified and tested before endpoint implementation. The example is not permission to invent a new cryptographic construction.

## 3. Server-side invariants

For every v2 send, the server must:

1. Authenticate the sender and derive sender identity from the session; never trust a sender user ID supplied in the body.
2. Require an active recipient account and enforce existing block rules.
3. Resolve `senderDeviceId` to an active DeviceKey owned by the authenticated sender and verify the message-level `senderKeyFingerprint` matches that record.
4. Resolve every envelope device ID to an active DeviceKey owned by either the sender or intended recipient, according to the envelope role.
5. Verify the submitted key fingerprint and protocol exactly match the stored DeviceKey record.
6. Reject duplicate device IDs, missing required sender-history envelope, empty ciphertext/nonce, malformed base64, excessive envelope count, and oversized aggregate payload.
7. Reject unknown protocol/version values and never silently downgrade a v2 request to v1.
8. Require the envelope device set to match the active device-key snapshot used by the sender. Enforce this with a per-user `DeviceKeySet` state document containing a unique `userId`, monotonically increasing `revision`, and a write-fence counter:
   - Device registration and revocation must update the DeviceKey record and increment that user's `DeviceKeySet.revision` in the same MongoDB transaction.
   - A v2 send must start a transaction, conditionally increment the same state document's fence counter while matching the client-supplied revision, then read the active DeviceKey records, validate the complete envelope set, and insert the Message before commit.
   - The conditional fence write must match exactly one state document and the expected revision. A missing state document, revision mismatch, or write conflict rejects/retries the send; it must never fall back to a non-transactional key read.
   - Because registration/revocation and send both write the same per-user state document, MongoDB transaction conflict handling serializes their commit order. A send committed before revocation is historically accepted; a send after revocation must use the new revision and omit the revoked device.
   - Create the state document safely on first registration, and ensure concurrent first-time creation is handled through the unique user index and duplicate-key retry.
   - Exercise concurrent registration/send and revocation/send races against a MongoDB replica set.
9. Persist the message and its audit/operational evidence atomically where audit is required. Never log ciphertext payloads, plaintext, private keys, or bearer/session credentials.
10. Return no private key material. Device-key list endpoints should expose only the public material needed by the authenticated owner.

The server cannot prove that client ciphertext is honestly encrypted or that it contains no plaintext. Client cryptographic correctness requires independent implementation review and test vectors.

## 4. Suggested persistence additions

Keep the existing legacy fields unchanged and add optional fields:

- `encryptionVersion`: integer, default absent for legacy records; v2 records explicitly set to 2.
- `protocol`: allowlisted protocol identifier for the versioned envelope.
- `senderDeviceId`: validated sender installation ID.
- `senderKeyFingerprint`: fingerprint of the sender device public key, independently validated against the registered sender DeviceKey. This is distinct from each envelope's `keyFingerprint`, which identifies that envelope's recipient device key.
- `senderDeviceKeySetVersion` and `recipientDeviceKeySetVersion`: positive per-account snapshot revisions.
- `envelopes`: bounded array of subdocuments containing device ID, key fingerprint, nonce, and ciphertext.

Do not store client-provided recipient user IDs inside each envelope as authoritative ownership. Resolve ownership from DeviceKey records. Use schema validation and route validation; Mongoose schema validation alone is not a trust boundary.

Before adding indexes, inspect actual query patterns. Do not add unique constraints on envelope arrays without a proven data-integrity requirement.

## 5. Device revocation semantics

- Revocation prevents a device from receiving future v2 envelopes after the revocation is committed.
- Historical ciphertext already delivered to a device cannot be remotely erased or cryptographically recalled.
- Device revocation does not automatically re-encrypt old messages.
- If a device is compromised, the user should revoke it and register a replacement through a verified recovery/rotation flow.
- Revoked device IDs cannot be reactivated by replaying registration. A new installation identity and fresh key pair are required.
- UI must distinguish “revoked for future messages” from “historical access removed”; the latter cannot be guaranteed.

## 6. Cryptographic and downgrade policy

- Current `nacl-box-v1` is a classical elliptic-curve protocol and is not post-quantum secure.
- Do not label it quantum-resistant or claim protection from a sufficiently capable quantum adversary.
- A future post-quantum protocol must use standardized, audited implementations (for example, NIST ML-KEM) and a separately reviewed authenticated-encryption design.
- Protocol negotiation must be explicit, versioned, and downgrade-resistant. Do not silently reinterpret NaCl keys as ML-KEM keys or reuse key material across protocols.
- Fingerprints are identifiers for key comparison, not proof of identity by themselves. Provide authenticated out-of-band verification or a clearly explained trust-on-first-use/key-change warning.

## 7. Client requirements

- Native private keys remain in platform-backed secure storage.
- Browser messaging remains disabled until a reviewed WebCrypto/IndexedDB key adapter is implemented and tested. Do not reintroduce private-key storage in localStorage.
- Clients must validate the full envelope set before decrypting and must not display partial or incorrectly addressed content as successfully decrypted.
- Multi-device enrollment and recovery must be explicit user actions with clear device labels and key fingerprints.
- Key changes must produce a visible warning and require a defined verification path.

## 8. Required tests before implementation is releasable

### Unit and route tests
- Legacy v1 create/read behavior remains unchanged.
- Missing version routes to v1; version 2 routes only to the v2 validator; unknown versions reject.
- Sender device must belong to authenticated sender and be active.
- Recipient envelope devices must belong to the intended recipient and be active.
- Sender-history envelope must belong to sender and be active.
- Cross-account device IDs, revoked keys, mismatched fingerprints/protocols, duplicate envelopes, missing envelopes, and unsupported versions reject.
- Envelope count, per-envelope size, and aggregate request size are bounded.
- No fallback from invalid v2 to v1.

### MongoDB replica-set integration tests
- Device registration/revocation racing a send cannot produce an accepted envelope set based on a stale device-key snapshot.
- A key revoked before send acceptance cannot receive a new envelope.
- A send committed before revocation remains historically stored and is not represented as erased.
- Concurrent key-set revision changes cause safe retry or rejection, never silent omission.
- Message persistence and required audit evidence roll back together on failure.

### Client and interoperability tests
- Golden test vectors for key derivation, encryption/decryption, associated data, nonce handling, and serialization.
- Native-to-native multi-device round trips.
- Legacy history remains decryptable on supported native clients.
- Tampered, truncated, replayed, duplicated, and wrong-device envelopes fail safely.
- Browser support is not enabled until its key-storage and XSS threat model review passes.

## 9. Release gates

This contract does not authorize production changes. Before rollout:

- Implement behind a server-side feature flag, default off.
- Add model, API, authorization, race, and migration tests.
- Review cryptographic code and test vectors independently.
- Validate on isolated staging with test accounts and test keys.
- Confirm observability does not expose sensitive payloads.
- Define rollback: disable v2 writes while preserving v2 records for later reads; never coerce v2 records into v1.
- Coordinate backend and frontend releases. Browser messaging remains unavailable until the browser key adapter is independently ready.

## 10. Explicit non-goals

This format does not provide forward secrecy, post-quantum security, protection from compromised endpoints, remote deletion of already-delivered copies, or a guarantee that the server can validate ciphertext correctness. Those properties require separate protocols and threat-model review.
\n## 8. Initial backend implementation status\n\nThe draft backend branch currently implements `POST /api/messages/v2` with strict request-field allowlisting, canonical base64 checks, 2–20 envelope limits, sender-history envelope requirement, active-account and block checks, authenticated sender-device ownership, active sender/recipient key-set equality, sender-key and recipient-envelope fingerprint/protocol matching, and transactional per-user revision fences. The legacy `POST /api/messages` route rejects v2 fields instead of silently accepting a downgrade.\n\nThe endpoint persists v2 records without populating legacy ciphertext fields. The conversation read endpoint returns stored message documents, including v2 envelope fields, but client decryption/rendering is not implemented here. CI and replica-set race tests must pass before treating this as release-ready. Existing DeviceKey records without DeviceKeySet state require a controlled migration or re-enrollment plan; do not create production state manually without a reviewed migration.\n