# FUASK Connect — Personal Data Flow and Privacy Audit

Audit scope: frontend repository `Emiyjay/fuask-connect-app` and backend repository `Emiyjay/fuask-connect-backend`, source reviewed on 29 December 2026. This document describes code-level flows; it does not claim to inspect production database contents, provider dashboards, deployed environment values, backups, or provider-side access logs.

## 1. Data collection and destinations

| Collection point / API | Data received | Storage and use |
|---|---|---|
| Student registration — `POST /api/auth/register/student` | Display name, email, password, matric number or serial/year/faculty/department/admission category | MongoDB `User`; password is bcrypt-hashed before persistence. Email is used for verification. |
| Staff registration — `POST /api/auth/register/staff` | Display name, email, phone number, password, department and faculty codes | MongoDB `User`; password is bcrypt-hashed. Staff phone is retained as account contact data. |
| Login — `POST /api/auth/login` | Email, matric number or phone identifier; plaintext password in transit to the backend over HTTPS | Identifier is used to locate the account; bcrypt compares the submitted password to `passwordHash`. A JWT is returned to the client. Password is not persisted. |
| Email verification — `POST /api/auth/verify` and resend | Email and one-time code | OTP hash and expiry/attempt metadata in MongoDB. Raw OTP is sent to Resend for delivery, not stored as plaintext in MongoDB. |
| Password reset — forgot/reset endpoints | Email, OTP and new plaintext password | OTP hash and expiry in MongoDB; new password bcrypt-hashed before storage. Resend delivers the reset code. |
| Profile — `GET /api/auth/me` | Authenticated session | Returns the signed-in user's limited profile projection. |
| Push registration — `PATCH /api/auth/fcm-token` | Firebase Cloud Messaging device token | Stored on the user's MongoDB record. No app-side device fingerprint or hardware inventory was identified in the reviewed frontend. |
| Direct messages — `POST /api/messages` | Recipient ID, ciphertext, nonce, sender ciphertext and sender nonce | MongoDB `Message`; server stores encrypted payloads and message metadata. The server does not receive message plaintext through this route. |
| Message reports | Message/report identifiers, disclosed message content and report reason | MongoDB `Report`; available to authorised report reviewers. Reported content is intentionally disclosed for moderation. |
| Group posts and comments | Text, group ID, media uploads | MongoDB `Post` and `Comment`; media files uploaded to Cloudinary. |
| Lost-and-found | Title, description, category, campus location and optional image | MongoDB `LostFoundItem`; image uploaded to Cloudinary. The location field is free text and users should not enter a home address or private contact details. |
| Marketplace business listing | Business name, description, category, campus location, contact phone, WhatsApp number and optional image | MongoDB `Business`; image uploaded to Cloudinary. Contact numbers are returned to authenticated marketplace users for business contact. |
| Learning materials | Title, course code, department, access scope/group and uploaded file | MongoDB `Material`; file uploaded to Cloudinary. |
| Timetable document | Department, faculty, level and uploaded document | MongoDB `TimetableDocument`; file uploaded to Cloudinary. |
| Administrative audit events | Actor account ID, action, target type/ID and limited metadata | MongoDB `AuditLog`. Schema supports an IP address, but reviewed callers do not currently pass `req.ip`; application audit records therefore do not presently populate it. Infrastructure providers may independently retain request IPs in their operational logs. |

### Fields not found as current collection points

No date-of-birth field, residential/home-address field, payment-card field, Stripe integration, analytics SDK, error-tracking SDK, or AI API integration was identified in the reviewed application source. Marketplace and lost-and-found location fields are campus/business/item locations, not a dedicated residential-address field.

## 2. Storage locations

- **MongoDB:** account identity and academic attributes, password hashes, OTP hashes and expiry metadata, FCM tokens, messages and their encrypted payloads, reports, posts, comments, listings, materials, notifications, group relationships and audit events.
- **Cloudinary:** user-uploaded images and files. MongoDB stores the corresponding hosted URLs and metadata. The upload middleware does not intentionally attach the uploader's email or phone as provider metadata.
- **Native devices:** Expo SecureStore stores session credentials and messaging key material.
- **Web browser:** the session token is stored in session-scoped browser storage; the profile cache is held in memory. A migration removes legacy auth values from localStorage when the new storage code runs. Browser session storage remains readable by JavaScript and is not an HttpOnly-cookie substitute.
- **Web messaging keys:** the current TweetNaCl private messaging key is persisted in browser localStorage to survive reloads. This is a high-priority residual risk because an XSS vulnerability could read it. Moving it safely requires a compatible encrypted/non-extractable key-storage design; simply deleting it would make existing encrypted message history undecryptable.
- **Theme and install preferences:** localStorage values are non-personal UI preferences.

## 3. Third-party data transfers

| Provider | Data sent | Purpose / minimisation |
|---|---|---|
| Resend | Recipient email, display name, one-time verification or password-reset code, message subject/body | Email delivery. No password is sent to Resend. |
| Cloudinary | Uploaded file bytes, file/resource type and destination folder | Hosting user-selected images and documents. Uploader email/phone is not intentionally included in upload metadata. |
| Firebase Cloud Messaging | FCM device token, notification title and body | Push delivery. Direct-message pushes now use generic text rather than the sender's name. Group-post pushes now omit post content. |
| MongoDB provider | Application records described above, transmitted by the backend | Persistent application data store. |
| Render | API requests and responses, including the data submitted to the backend | Backend hosting and processing. |
| Vercel | Frontend application assets and web requests | Frontend hosting. No analytics or user-profile collection was identified in the frontend hosting code. |
| Device dialer / WhatsApp (user-initiated) | Marketplace business contact number | When a user taps Call or WhatsApp, the number is passed to the device's selected dialer or WhatsApp handler. This is a user-initiated disclosure, not a background upload by FUASK Connect. |

No Stripe, OpenAI, SendGrid, Twilio, AWS, Supabase or analytics integration was identified in the reviewed source. Provider-side operational logs, data residency, backup retention, subprocessors and account configuration require separate provider-console and contractual review.

## 4. Password and authentication handling

- Registration and reset flows use `bcryptjs` with cost factor 12 for account passwords.
- Verification and password-reset OTPs are bcrypt-hashed with cost factor 10 before being stored.
- Login uses `bcrypt.compare`; the plaintext password is not saved.
- `passwordHash`, OTP hashes, OTP expiry/attempt fields, FCM token and token version are excluded from normal User JSON serialization.
- The profile endpoint now returns an explicit field allowlist.
- JWTs are returned to the client after successful login/verification. On web, the current token remains accessible to JavaScript in sessionStorage; HttpOnly-cookie authentication is still a recommended follow-up.

## 5. Logs and diagnostics

The review found and removed raw provider/driver error details from the backend upload middleware and notification outbox worker. The outbox no longer persists raw exception text in `lastError`. Email, push, route and audit failures use generic messages. The client appearance-preference warning no longer prints an exception object.

Remaining logs should continue to be checked whenever new integrations are introduced. Platform access logs are outside the application source audit and may contain IP addresses, request paths or operational metadata.

## 6. Response filtering

Implemented:
- `GET /api/auth/me` returns a narrow profile projection instead of the full Mongoose document.
- User JSON serialization removes authentication internals and the FCM token.
- Existing student-directory and messaging-directory queries use explicit selected fields. Student directory responses omit activity timestamps and verification timestamps; material responses expose a per-request ownership flag instead of uploader IDs; marketplace and lost-and-found responses use allowlisted DTOs; unnecessary nested user IDs are omitted from administrative, announcement and report populations.
- Push payloads no longer include direct-message sender names or group-post content.

Residual review:
- Some resource endpoints still return Mongoose resource documents (notably posts, comments, groups, announcements and timetable records). Their resource IDs and operational metadata may be needed by the UI, but each endpoint should be converted to a role-aware DTO before production privacy sign-off. Post author IDs are currently retained because the feed uses them to initiate direct messages; this should eventually be replaced by a dedicated public user identifier.
- Administrative report and audit endpoints intentionally expose selected identity details to authorised reviewers. Their access scope and purpose must remain restricted and audited.
- Public marketplace contact numbers are disclosed to signed-in users. Listing owners should be clearly informed before publishing.

## 7. Account deletion

The new `DELETE /api/auth/account` endpoint requires an authenticated session, the current password and the exact confirmation word `DELETE`. It removes the user's account and related:
- messages, posts and comments;
- reports where the user is reporter, reported person or reviewer;
- group memberships, follows and blocks;
- lost-and-found items, business listings and uploaded learning materials;
- notifications and reports involving the account;
- audit records attributed to the account are anonymised by clearing actor, target and metadata fields while retaining non-identifying action/time information;
- timetable documents and timetable/exam/announcement records are retained, but their uploader/creator references are cleared.

Groups created by the account are retained with their creator reference cleared. The account and MongoDB records are deleted in a database transaction. Cloudinary asset identifiers are written to a dedicated cleanup outbox in the same MongoDB transaction as account deletion. A background worker retries provider deletion with bounded exponential backoff, recovers stale processing locks, and treats an already-missing asset as successful cleanup. The queue stores only the Cloudinary public ID and resource type, not the original URL or deleted user's ID. After eight failed attempts, the job is marked failed for administrator review; the queue record remains available for operational inspection. Backups and provider-side retention are not instantly erased by this endpoint.

## 8. Open risks and production gates

1. Replace web messaging private-key localStorage persistence with a reviewed secure browser key-storage design without breaking existing encrypted conversations.
2. Move web JWT authentication to HttpOnly, Secure, SameSite cookies and add CSRF protections; sessionStorage remains JavaScript-readable.
3. Complete response DTO/field allowlist review for all resource endpoints and verify that role-scoped endpoints reveal only necessary fields.
4. Monitor failed Cloudinary cleanup outbox jobs and define an authenticated operational procedure for replaying or resolving exhausted jobs.
5. Define an approved retention policy for audit events, reports, messages, uploaded files and backups. Account deletion currently anonymises user-attributed audit records; institutional/legal retention requirements must confirm this treatment.
6. Review Render, Vercel, MongoDB, Resend, Cloudinary and Firebase provider settings, data-region, retention, access controls and data-processing terms.
7. Add provider-level integration coverage for Cloudinary image/raw deletion and verify the operational replay procedure for exhausted cleanup jobs.

This is a source-code audit and remediation record, not a legal compliance certification or a claim that provider-side copies and backups have already been purged.


## 9. Runtime configuration and transport safeguards

The backend validates required configuration before loading route modules or opening the HTTP listener. Startup fails with the names of missing variables when any required value is absent:

- MONGODB_URI
- JWT_SECRET (minimum 32 characters; placeholder values rejected)
- RESEND_API_KEY and EMAIL_FROM
- CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET

FIREBASE_SERVICE_ACCOUNT is optional; when absent, push notifications are disabled with a configuration warning. PORT defaults to 5000 and JWT_EXPIRES_IN defaults to 7d. Development may use http://localhost:8081 as the CORS fallback. Production must explicitly set ALLOWED_ORIGINS to exact HTTPS origins; wildcard origins and a missing production allowlist are rejected. DEBUG defaults to off and is rejected when enabled in production.

Production database connections explicitly enable TLS. Production startup also rejects local database hosts and MongoDB URLs without username/password credentials. The application cannot verify MongoDB Atlas network-access rules or whether a database port is publicly reachable; those controls must be confirmed in the database provider console. Restrict ingress to the backend provider's required egress addresses where supported, keep database authentication enabled, and do not expose a database port publicly.

Helmet is configured for X-Content-Type-Options: nosniff, X-Frame-Options: DENY, one-year HSTS, and a Content Security Policy with scripts restricted to 'self'. CORS permits the configured frontend origins and requests without an Origin header for native/server clients; browser origins outside the allowlist are rejected.

Authentication route limits are independent per endpoint and IP: login and OTP verification are limited to five attempts per minute; password-reset request and OTP resend are limited to three per hour; registration is limited to five per hour; and reset-password submission is limited to five per minute. A broader API limiter remains in place.

Every request receives an X-Correlation-ID. JSON error responses include the same correlation ID; server errors are replaced with a generic message. Unhandled exception details are written only to server-side logs. Route-level catches continue to return generic messages, and the response middleware prevents their 500 response bodies from leaking internal details.

The source review covered backend route and utility modules and selected frontend application/authentication modules. No test/debug/backdoor/seed endpoint or TODO/FIXME marker was found in the inspected route and utility files. This source review does not prove provider-side database ingress, production environment values, or all deployment logs are correctly configured.
