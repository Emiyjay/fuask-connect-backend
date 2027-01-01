# Secure messaging media

## Encrypted attachments and voice notes

- The client encrypts each media payload with NaCl box before upload.
- Separate ciphertext envelopes are stored for the recipient and sender, using a fresh 24-byte nonce for each envelope.
- The API stores ciphertext and non-sensitive delivery metadata only; it never receives a media decryption key or plaintext bytes.
- Attachments are capped at 3 MiB to keep the paired Base64 envelopes within the existing 10 MiB JSON request limit.
- Allowed types are an explicit image, document, and audio allowlist. Voice notes are limited to five minutes.
- Upload and retrieval require an accepted, unblocked connection. Retrieval is limited to the two participants and uses `Cache-Control: private, no-store`.
- Message and media records are stored in MongoDB. This avoids public Cloudinary delivery URLs for private user media.

## API

- `POST /api/messages/attachments/:userId` — upload paired encrypted media envelopes and create a message record.
- `GET /api/messages/attachments/:attachmentId` — retrieve only the ciphertext envelope belonging to the authenticated sender or recipient.
- `GET /api/messages/gifs/search?q=...` — search Tenor with high content filtering; results are limited and rate-limited.

## GIF provider configuration

Set `TENOR_API_KEY` as a server-side environment secret. Do not add it to Expo `EXPO_PUBLIC_*` variables or the mobile bundle. GIF URLs are encrypted inside the message, but the GIF bytes remain hosted by Tenor and are not end-to-end encrypted by FUASK Connect.

## Operational follow-up

- Monitor MongoDB storage growth and establish retention/deletion policy before broad rollout.
- Configure request-body limits, per-user upload quotas, and abuse monitoring in production.
- Validate Android, iOS, and web recording/playback on physical devices and browsers.
- Review key rotation and multi-device delivery before advertising full multi-device E2EE.
