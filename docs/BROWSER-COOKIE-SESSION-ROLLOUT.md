# Browser Cookie Session Rollout Checklist

Status: implementation branch; not approved for production rollout.

## Browser request flow

1. Browser sends login or account-verification request with its exact `Origin`.
2. Backend validates that origin against `ALLOWED_ORIGINS`.
3. Backend issues the JWT as a host-only, HttpOnly, Secure (production), SameSite=Lax cookie scoped to `/`. The JWT is not included in the browser JSON response.
4. The response includes a CSRF token. After a page reload, the browser can recover it from `GET /api/auth/csrf` using credentials.
5. Browser sends `credentials: 'include'` / Axios `withCredentials: true` on API requests. Every state-changing request authenticated by the cookie must include `X-CSRF-Token`.
6. Backend verifies JWT signature/expiry, exact allowed Origin, CSRF token for unsafe methods, account status, verification status, and `tokenVersion`.
7. Logout increments `tokenVersion` (retaining existing all-device logout semantics) and clears the cookie.

## Required production environment

Set `ALLOWED_ORIGINS` to a comma-separated list of exact origins, without trailing slash, for example:

```text
https://emiyjay.com.ng
```

Add only explicitly approved additional origins (such as a separately controlled staging hostname). Do not add wildcard origins, broad suffix matching, or preview deployments by default.

The browser cookie is host-only for the API host that sets it (currently `api.emiyjay.com.ng`); no `Domain` attribute is set. The frontend and API are cross-origin but same-site when both use HTTPS under `emiyjay.com.ng`. The cookie uses `SameSite=Lax`, `Secure`, `HttpOnly`, and `Path=/` in production.

Do not enable the browser flow until the production API host is HTTPS and the exact production frontend origin is configured. Do not put secrets or full environment dumps into the change record.

## Frontend integration still required

- Set Axios `withCredentials: true` for browser requests to the API.
- After browser login/verification, keep the returned CSRF token in application memory only.
- On reload, call `GET /api/auth/csrf` with credentials to recover the token.
- Attach `X-CSRF-Token` to every state-changing cookie-authenticated request.
- Keep native iOS/Android requests on SecureStore + Bearer tokens; do not send credentials cookies from native clients.
- Remove browser bearer-token persistence only after browser integration and end-to-end tests pass.
- Do not persist the CSRF token in localStorage; memory plus the authenticated recovery endpoint is sufficient.

## Validation before release

- Verify browser login and OTP verification set the cookie and omit the JWT from JSON.
- Verify browser reload restores session through `/csrf` and `/me`.
- Verify POST/PATCH/PUT/DELETE fail without a CSRF header and pass with the matching token.
- Verify disallowed origins fail and CORS never reflects arbitrary origins with credentials.
- Verify logout clears the cookie and invalidates the JWT through `tokenVersion`.
- Verify account suspension, password reset, and role lifecycle changes invalidate sessions as intended.
- Verify native Bearer login, protected requests, and logout remain compatible.
- Test the actual production domain topology in staging with HTTPS, not only localhost.
- Run browser E2E tests and independent security review before deployment.

## Current implementation boundaries

- The cookie session transport is additive; native Bearer transport remains supported.
- This backend branch does not change frontend Axios configuration or remove frontend localStorage usage.
- Cookie authentication does not prevent active XSS from making authenticated requests or reading rendered plaintext.
- SameSite and CORS are not substitutes for CSRF-token validation.
- The cookie flow has not been deployed or verified against production environment variables.
- No production account, session, secret, or database record was modified.
