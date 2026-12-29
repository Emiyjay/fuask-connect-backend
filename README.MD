# FUASK Connect Backend — Environment and Secrets

## Configure the server

Create a local `.env` file from `.env.example` and supply credentials through your local environment or the hosting provider's secret manager. Do not commit `.env`, service-account files, private keys, or deployment credentials.

Required server configuration:

- `MONGODB_URI` — MongoDB connection string; server-side only.
- `JWT_SECRET` — unique, high-entropy JWT signing secret; server-side only.
- `JWT_EXPIRES_IN` — token lifetime.
- `RESEND_API_KEY` and `EMAIL_FROM` — server-side email delivery credentials and sender.
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` — server-side media credentials.
- `FIREBASE_SERVICE_ACCOUNT` — Firebase Admin service-account JSON; server-side only. Push notifications remain disabled when it is not configured.
- `ALLOWED_ORIGINS` — comma-separated browser origins allowed by CORS.
- `PORT` and `NODE_ENV` — runtime settings.

Never prefix a secret with `EXPO_PUBLIC_`, `NEXT_PUBLIC_`, or `REACT_APP_`. Those prefixes are intended for values exposed to client bundles. Firebase Admin service-account credentials, JWT secrets, database URLs, email-provider keys, and Cloudinary secrets must never enter frontend source or frontend build variables.

## Git history and credential rotation

**If any credential was ever committed to this repository in plaintext, rotate or revoke it immediately—even if the current file has since been cleaned up.** Git history, forks, clones, cached archives, and CI logs may retain the old value. Replace MongoDB database-user passwords, JWT signing secrets, Cloudinary API secrets, Resend keys, Firebase service-account keys, and any other exposed credentials. Review provider access logs and remove compromised keys from active deployments. Rewriting Git history does not replace rotation.

Keep `.env.example` populated only with clearly marked placeholders. Never copy production values into it.
