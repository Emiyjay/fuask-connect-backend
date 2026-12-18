const jwt = require('jsonwebtoken')

const SESSION_COOKIE = 'fuask_session'
const CSRF_HEADER = 'x-csrf-token'
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

function getAllowedOrigins() {
  return (process.env.ALLOWED_ORIGINS || 'http://localhost:8081')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
}

function isAllowedBrowserOrigin(origin) {
  return typeof origin === 'string' && getAllowedOrigins().includes(origin)
}

function parseCookies(header = '') {
  const cookies = {}
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 1) continue
    const name = part.slice(0, separator).trim()
    const value = part.slice(separator + 1).trim()
    if (!name || Object.prototype.hasOwnProperty.call(cookies, name)) continue
    try {
      cookies[name] = decodeURIComponent(value)
    } catch {
      cookies[name] = value
    }
  }
  return cookies
}

function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/'
  }
}

function setBrowserSession(res, token, csrfToken) {
  const decoded = jwt.decode(token)
  const expires = decoded && Number.isFinite(decoded.exp) ? new Date(decoded.exp * 1000) : undefined
  res.cookie(SESSION_COOKIE, token, {
    ...sessionCookieOptions(),
    ...(expires ? { expires } : {})
  })
  return { csrfToken }
}

function clearBrowserSession(res) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions())
}

function verifyCsrfToken(decoded, suppliedToken) {
  if (typeof decoded?.csrfToken !== 'string' || typeof suppliedToken !== 'string') return false
  const expected = Buffer.from(decoded.csrfToken)
  const supplied = Buffer.from(suppliedToken)
  return expected.length >= 32 && expected.length === supplied.length &&
    require('node:crypto').timingSafeEqual(expected, supplied)
}

function isSafeMethod(method) {
  return SAFE_METHODS.has(String(method || '').toUpperCase())
}

module.exports = {
  SESSION_COOKIE,
  CSRF_HEADER,
  getAllowedOrigins,
  isAllowedBrowserOrigin,
  parseCookies,
  sessionCookieOptions,
  setBrowserSession,
  clearBrowserSession,
  verifyCsrfToken,
  isSafeMethod
}
