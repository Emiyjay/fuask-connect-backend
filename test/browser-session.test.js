const test = require('node:test')
const assert = require('node:assert/strict')
const {
  SESSION_COOKIE,
  CSRF_HEADER,
  getAllowedOrigins,
  isAllowedBrowserOrigin,
  parseCookies,
  sessionCookieOptions,
  verifyCsrfToken,
  isSafeMethod
} = require('../utils/browserSession')

test('browser origins are exact matches after trimming configuration', () => {
  const original = process.env.ALLOWED_ORIGINS
  process.env.ALLOWED_ORIGINS = ' https://emiyjay.com.ng, https://staging.emiyjay.com.ng '
  try {
    assert.deepEqual(getAllowedOrigins(), ['https://emiyjay.com.ng', 'https://staging.emiyjay.com.ng'])
    assert.equal(isAllowedBrowserOrigin('https://emiyjay.com.ng'), true)
    assert.equal(isAllowedBrowserOrigin('https://evil-emiyjay.com.ng'), false)
    assert.equal(isAllowedBrowserOrigin('https://emiyjay.com.ng.evil.test'), false)
    assert.equal(isAllowedBrowserOrigin(undefined), false)
  } finally {
    if (original === undefined) delete process.env.ALLOWED_ORIGINS
    else process.env.ALLOWED_ORIGINS = original
  }
})

test('cookie parsing handles encoded values and ignores duplicate cookie names', () => {
  assert.deepEqual(parseCookies('other=value; fuask_session=abc%3D123; fuask_session=attacker'), {
    other: 'value',
    fuask_session: 'abc=123'
  })
})

test('session cookie is HttpOnly, host-only, path scoped, and SameSite Lax', () => {
  const original = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const options = sessionCookieOptions()
    assert.equal(options.httpOnly, true)
    assert.equal(options.secure, true)
    assert.equal(options.sameSite, 'lax')
    assert.equal(options.path, '/')
    assert.equal(Object.hasOwn(options, 'domain'), false)
    assert.equal(SESSION_COOKIE, 'fuask_session')
  } finally {
    if (original === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = original
  }
})

test('CSRF validation requires an exact sufficiently long token', () => {
  const decoded = { csrfToken: 'a'.repeat(43) }
  assert.equal(verifyCsrfToken(decoded, 'a'.repeat(43)), true)
  assert.equal(verifyCsrfToken(decoded, 'b'.repeat(43)), false)
  assert.equal(verifyCsrfToken(decoded, 'short'), false)
  assert.equal(verifyCsrfToken(decoded, undefined), false)
  assert.equal(verifyCsrfToken({}, 'a'.repeat(43)), false)
  assert.equal(CSRF_HEADER, 'x-csrf-token')
})

test('safe HTTP methods are the only methods exempt from CSRF header validation', () => {
  assert.equal(isSafeMethod('GET'), true)
  assert.equal(isSafeMethod('HEAD'), true)
  assert.equal(isSafeMethod('OPTIONS'), true)
  assert.equal(isSafeMethod('POST'), false)
  assert.equal(isSafeMethod('PATCH'), false)
  assert.equal(isSafeMethod('DELETE'), false)
})
