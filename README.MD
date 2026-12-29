# FUASK Connect Backend

## Configuration

Copy `.env.example` to `.env` and provide the required server-side values in your deployment environment. Never commit `.env`, Firebase service-account JSON files, tokens, or provider credentials.

All database connection strings, JWT signing secrets, Resend credentials, Cloudinary secrets, and Firebase Admin credentials must remain server-side. Do not use frontend-prefixed variables such as `EXPO_PUBLIC_`, `NEXT_PUBLIC_`, or `REACT_APP_` for secrets.

The Firebase Admin integration reads the service-account JSON from `FIREBASE_SERVICE_ACCOUNT`. It no longer falls back to a local credential file.

## Secret history warning

**If any credential or secret was ever committed to this repository, immediately revoke and rotate it.** Removing a secret from the current files does not remove it from Git history, forks, clones, release archives, or build logs. Review the full Git history with a secret scanner and rotate any exposed credentials at their issuing provider.

The committed `.env.example` contains placeholders only.
