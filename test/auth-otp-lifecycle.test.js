const test = require('node:test')
const assert = require('node:assert/strict')
const bcrypt = require('bcryptjs')
const express = require('express')
const http = require('node:http')

const User = require('../models/User')
const groupSyncPath = require.resolve('../utils/groupSync')
const originalFindOne = User.findOne
const originalFindOneAndUpdate = User.findOneAndUpdate
const sendEmailPath = require.resolve('../utils/sendEmail')
let shouldFailOtpEmail = false

const previousJwtSecret = process.env.JWT_SECRET
const previousJwtExpiresIn = process.env.JWT_EXPIRES_IN
process.env.JWT_SECRET = 'test-only-jwt-secret'
process.env.JWT_EXPIRES_IN = '7d'
require.cache[groupSyncPath] = {
  id: groupSyncPath,
  filename: groupSyncPath,
  loaded: true,
  exports: {
    syncStudentGroups: async () => {},
    syncStaffGroups: async () => {}
  }
}

require.cache[sendEmailPath] = {
  id: sendEmailPath,
  filename: sendEmailPath,
  loaded: true,
  exports: {
    sendOTPEmail: async () => {
      if (shouldFailOtpEmail) throw new Error('Simulated email provider failure')
      return { id: 'test-email-id' }
    }
  }
}

const authRoutes = require('../routes/auth')

let requestSequence = 0

async function request(path, body) {
  const app = express()
  app.set('trust proxy', 1)
  app.use(express.json())
  app.use('/api/auth', authRoutes)
  const server = http.createServer(app)

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth${path}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.51.100.${(requestSequence++ % 200) + 1}`
      },
      body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

function mockUserLookup(user) {
  User.findOne = () => ({
    select: async () => user
  })

  // Simulate MongoDB's single-document atomic conditional update.
  User.findOneAndUpdate = async (filter, update) => {
    const otpField = Object.prototype.hasOwnProperty.call(filter, 'verificationOTP')
      ? 'verificationOTP'
      : 'passwordResetOTP'
    const expiryField = `${otpField}Expiry`
    const attemptsField = `${otpField}Attempts`

    if (String(user._id) !== String(filter._id)) return null
    if (filter.isVerified === false && user.isVerified !== false) return null
    if (user[otpField] !== filter[otpField]) return null
    if (!(user[expiryField] > filter[expiryField].$gt)) return null
    const attemptsFilter = filter.$or
    if (attemptsFilter) {
      const belowLimit = attemptsFilter.some(condition => {
        const rule = condition[attemptsField]
        if (rule && rule.$exists === false) return user[attemptsField] === undefined
        return rule && rule.$lt !== undefined && (user[attemptsField] || 0) < rule.$lt
      })
      if (!belowLimit) return null
    } else if (!((user[attemptsField] || 0) < filter[attemptsField].$lt)) {
      return null
    }

    for (const [field, amount] of Object.entries(update.$inc || {})) {
      user[field] = (user[field] || 0) + amount
    }
    Object.assign(user, update.$set || {})
    for (const field of Object.keys(update.$unset || {})) {
      delete user[field]
    }
    return user
  }
}

function makeUser(overrides = {}) {
  return {
    _id: '507f1f77bcf86cd799439011',
    email: 'student@example.com',
    displayName: 'Test Student',
    role: 'student',
    isVerified: false,
    verificationOTP: null,
    verificationOTPExpiry: null,
    verificationOTPAttempts: 0,
    passwordResetOTP: null,
    passwordResetOTPExpiry: null,
    passwordResetOTPAttempts: 0,
    passwordHash: 'old-password-hash',
    tokenVersion: 3,
    save: async function () { return this },
    ...overrides
  }
}

test.after(() => {
  User.findOne = originalFindOne
  User.findOneAndUpdate = originalFindOneAndUpdate
  if (previousJwtSecret === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = previousJwtSecret
  if (previousJwtExpiresIn === undefined) delete process.env.JWT_EXPIRES_IN
  else process.env.JWT_EXPIRES_IN = previousJwtExpiresIn
  delete require.cache[groupSyncPath]
  delete require.cache[sendEmailPath]
})

test('verification does not disclose whether an email exists or is already verified', async () => {
  mockUserLookup(null)
  const unknown = await request('/verify', { email: 'unknown@example.com', otp: '123456' })

  const verifiedUser = makeUser({ isVerified: true })
  mockUserLookup(verifiedUser)
  const alreadyVerified = await request('/verify', { email: verifiedUser.email, otp: '123456' })

  assert.equal(unknown.status, 400)
  assert.deepEqual(alreadyVerified, unknown)
})

test('resend OTP returns the same response for unknown and already-verified accounts', async () => {
  User.findOne = async () => null
  const unknown = await request('/resend-otp', { email: 'unknown@example.com' })

  const verifiedUser = makeUser({ isVerified: true })
  User.findOne = async () => verifiedUser
  const alreadyVerified = await request('/resend-otp', { email: verifiedUser.email })

  assert.equal(unknown.status, 200)
  assert.deepEqual(alreadyVerified, unknown)
})


test('resend OTP keeps the privacy-safe response when email delivery fails', async () => {
  const unknownResponse = await request('/resend-otp', { email: 'unknown@example.com' })

  const pendingUser = makeUser()
  User.findOne = async () => pendingUser
  shouldFailOtpEmail = true
  const deliveryFailureResponse = await request('/resend-otp', { email: pendingUser.email })
  shouldFailOtpEmail = false

  assert.deepEqual(deliveryFailureResponse, unknownResponse)
  assert.equal(deliveryFailureResponse.status, 200)
  assert.match(deliveryFailureResponse.body.message, /may be sent/)
  assert.doesNotMatch(deliveryFailureResponse.body.message, /has been sent/)
})


test('forgot password keeps the same privacy-safe response when email delivery fails', async () => {
  User.findOne = async () => null
  const unknownResponse = await request('/forgot-password', { email: 'unknown@example.com' })

  const existingUser = makeUser()
  User.findOne = async () => existingUser
  shouldFailOtpEmail = true
  const deliveryFailureResponse = await request('/forgot-password', { email: existingUser.email })
  shouldFailOtpEmail = false

  assert.deepEqual(deliveryFailureResponse, unknownResponse)
  assert.equal(deliveryFailureResponse.status, 200)
  assert.match(deliveryFailureResponse.body.message, /may be sent/)
  assert.doesNotMatch(deliveryFailureResponse.body.message, /has been sent/)
})

test('verification rejects an expired code without verifying the account', async () => {
  const user = makeUser({
    verificationOTP: await bcrypt.hash('123456', 4),
    verificationOTPExpiry: new Date(Date.now() - 1000)
  })
  mockUserLookup(user)

  const result = await request('/verify', { email: user.email, otp: '123456' })
  assert.equal(result.status, 400)
  assert.equal(user.isVerified, false)
})

test('verification increments incorrect attempts and blocks at five', async () => {
  const user = makeUser({
    verificationOTP: await bcrypt.hash('654321', 4),
    verificationOTPExpiry: new Date(Date.now() + 60_000),
    verificationOTPAttempts: 4
  })
  mockUserLookup(user)

  const incorrect = await request('/verify', { email: user.email, otp: '123456' })
  assert.equal(incorrect.status, 400)
  assert.equal(user.verificationOTPAttempts, 5)

  const blocked = await request('/verify', { email: user.email, otp: '123456' })
  assert.equal(blocked.status, 429)
  assert.equal(user.verificationOTPAttempts, 5)
})

test('concurrent incorrect verification and reset requests cannot exceed five attempts', async () => {
  const verificationUser = makeUser({
    verificationOTP: await bcrypt.hash('654321', 4),
    verificationOTPExpiry: new Date(Date.now() + 60_000),
    verificationOTPAttempts: 0
  })
  mockUserLookup(verificationUser)

  const verificationResults = await Promise.all(
    Array.from({ length: 8 }, () => request('/verify', {
      email: verificationUser.email,
      otp: '123456'
    }))
  )
  assert.equal(verificationUser.verificationOTPAttempts, 5)
  assert.equal(verificationResults.filter(result => result.status === 400).length, 5)
  assert.equal(verificationResults.filter(result => result.status === 429).length, 3)

  const resetUser = makeUser({
    passwordResetOTP: await bcrypt.hash('654321', 4),
    passwordResetOTPExpiry: new Date(Date.now() + 60_000),
    passwordResetOTPAttempts: 0
  })
  mockUserLookup(resetUser)

  const resetResults = await Promise.all(
    Array.from({ length: 8 }, () => request('/reset-password', {
      email: resetUser.email,
      otp: '123456',
      newPassword: 'NewStrongPassword@2026'
    }))
  )
  assert.equal(resetUser.passwordResetOTPAttempts, 5)
  assert.equal(resetResults.filter(result => result.status === 400).length, 5)
  assert.equal(resetResults.filter(result => result.status === 429).length, 3)
})

test('legacy verification OTP records without an attempt counter remain usable and become tracked', async () => {
  const user = makeUser({
    verificationOTP: await bcrypt.hash('654321', 4),
    verificationOTPExpiry: new Date(Date.now() + 60_000)
  })
  delete user.verificationOTPAttempts
  mockUserLookup(user)

  const incorrect = await request('/verify', { email: user.email, otp: '123456' })
  assert.equal(incorrect.status, 400)
  assert.equal(user.verificationOTPAttempts, 1)

  const validUser = makeUser({
    verificationOTP: await bcrypt.hash('123456', 4),
    verificationOTPExpiry: new Date(Date.now() + 60_000)
  })
  delete validUser.verificationOTPAttempts
  mockUserLookup(validUser)

  const valid = await request('/verify', { email: validUser.email, otp: '123456' })
  assert.equal(valid.status, 200)
  assert.equal(validUser.isVerified, true)
})

test('legacy password-reset OTP records without an attempt counter remain usable and become tracked', async () => {
  const user = makeUser({
    passwordResetOTP: await bcrypt.hash('654321', 4),
    passwordResetOTPExpiry: new Date(Date.now() + 60_000)
  })
  delete user.passwordResetOTPAttempts
  mockUserLookup(user)

  const incorrect = await request('/reset-password', {
    email: user.email,
    otp: '123456',
    newPassword: 'NewStrongPassword@2026'
  })
  assert.equal(incorrect.status, 400)
  assert.equal(user.passwordResetOTPAttempts, 1)

  const validUser = makeUser({
    passwordResetOTP: await bcrypt.hash('123456', 4),
    passwordResetOTPExpiry: new Date(Date.now() + 60_000)
  })
  delete validUser.passwordResetOTPAttempts
  mockUserLookup(validUser)

  const valid = await request('/reset-password', {
    email: validUser.email,
    otp: '123456',
    newPassword: 'NewStrongPassword@2026'
  })
  assert.equal(valid.status, 200)
  assert.equal(validUser.passwordResetOTP, undefined)
  assert.equal(validUser.tokenVersion, 4)
})

test('valid verification consumes its OTP and marks the account verified', async () => {
  const user = makeUser({
    verificationOTP: await bcrypt.hash('123456', 4),
    verificationOTPExpiry: new Date(Date.now() + 60_000)
  })
  mockUserLookup(user)

  const result = await request('/verify', { email: user.email, otp: '123456' })
  assert.equal(result.status, 200)
  assert.equal(user.isVerified, true)
  assert.equal(user.verificationOTP, undefined)
  assert.equal(user.verificationOTPExpiry, undefined)
  assert.equal(user.verificationOTPAttempts, 0)
  assert.ok(result.body.token)
})

test('valid password reset consumes its OTP and increments token version', async () => {
  const user = makeUser({
    passwordResetOTP: await bcrypt.hash('123456', 4),
    passwordResetOTPExpiry: new Date(Date.now() + 60_000),
    passwordResetOTPAttempts: 2
  })
  mockUserLookup(user)

  const result = await request('/reset-password', {
    email: user.email,
    otp: '123456',
    newPassword: 'NewStrongPassword@2026'
  })

  assert.equal(result.status, 200)
  assert.equal(user.passwordResetOTP, undefined)
  assert.equal(user.passwordResetOTPExpiry, undefined)
  assert.equal(user.passwordResetOTPAttempts, 0)
  assert.equal(user.tokenVersion, 4)
  assert.notEqual(user.passwordHash, 'old-password-hash')
  assert.equal(await bcrypt.compare('NewStrongPassword@2026', user.passwordHash), true)
})

test('password reset increments failed attempts and blocks at five', async () => {
  const user = makeUser({
    passwordResetOTP: await bcrypt.hash('654321', 4),
    passwordResetOTPExpiry: new Date(Date.now() + 60_000),
    passwordResetOTPAttempts: 4
  })
  mockUserLookup(user)

  const incorrect = await request('/reset-password', {
    email: user.email,
    otp: '123456',
    newPassword: 'NewStrongPassword@2026'
  })
  assert.equal(incorrect.status, 400)
  assert.equal(user.passwordResetOTPAttempts, 5)

  const blocked = await request('/reset-password', {
    email: user.email,
    otp: '123456',
    newPassword: 'NewStrongPassword@2026'
  })
  assert.equal(blocked.status, 429)
  assert.equal(user.passwordResetOTPAttempts, 5)
})
