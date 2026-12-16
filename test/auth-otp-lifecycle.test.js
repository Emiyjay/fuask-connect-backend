const test = require('node:test')
const assert = require('node:assert/strict')
const bcrypt = require('bcryptjs')
const express = require('express')
const http = require('node:http')

const User = require('../models/User')
const groupSyncPath = require.resolve('../utils/groupSync')
const originalFindOne = User.findOne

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

const authRoutes = require('../routes/auth')

async function request(path, body) {
  const app = express()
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
      headers: { 'content-type': 'application/json' },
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
  if (previousJwtSecret === undefined) delete process.env.JWT_SECRET
  else process.env.JWT_SECRET = previousJwtSecret
  if (previousJwtExpiresIn === undefined) delete process.env.JWT_EXPIRES_IN
  else process.env.JWT_EXPIRES_IN = previousJwtExpiresIn
  delete require.cache[groupSyncPath]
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
