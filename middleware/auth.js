const jwt = require('jsonwebtoken')
const crypto = require('node:crypto')
const User = require('../models/User')
const {
  SESSION_COOKIE,
  CSRF_HEADER,
  isAllowedBrowserOrigin,
  parseCookies,
  verifyCsrfToken,
  isSafeMethod
} = require('../utils/browserSession')

function hasRole(user, role) {
  if (!user) return false
  const roles = new Set([user.role, ...(Array.isArray(user.roles) ? user.roles : [])].filter(Boolean))
  return roles.has(role)
}

async function protect(req, res, next) {
  try {
    const authHeader = req.headers.authorization
    const bearerToken = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null
    const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE]
    const usingCookie = !bearerToken && Boolean(cookieToken)
    const token = bearerToken || cookieToken

    if (!token) {
      return res.status(401).json({ success: false, error: 'No token provided' })
    }

    if (usingCookie && !isAllowedBrowserOrigin(req.headers.origin)) {
      return res.status(403).json({ success: false, error: 'Browser session origin is not allowed' })
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET)

    if (usingCookie && !isSafeMethod(req.method) &&
      !verifyCsrfToken(decoded, req.headers[CSRF_HEADER])) {
      return res.status(403).json({ success: false, error: 'Invalid or missing CSRF token' })
    }

    const user = await User.findById(decoded.id)
    if (!user) {
      return res.status(401).json({ success: false, error: 'User no longer exists' })
    }

    if (decoded.tokenVersion !== user.tokenVersion) {
      return res.status(401).json({ success: false, error: 'Session expired. Please log in again' })
    }

    if (user.accountStatus !== 'active' || !user.isVerified || (user.role === 'student' && user.isGraduated)) {
      return res.status(401).json({ success: false, error: 'Account is not eligible for an active session' })
    }

    req.user = user
    req.auth = { token: decoded, transport: usingCookie ? 'cookie' : 'bearer' }
    return next()
  } catch (error) {
    return res.status(401).json({ success: false, error: 'Invalid or expired token' })
  }
}

module.exports = { protect, hasRole }
