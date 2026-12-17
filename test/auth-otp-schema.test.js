const test = require('node:test')
const assert = require('node:assert/strict')
const User = require('../models/User')

test('verification and password reset use independent OTP state', () => {
  for (const field of ['verificationOTP', 'verificationOTPExpiry', 'verificationOTPAttempts', 'passwordResetOTP', 'passwordResetOTPExpiry', 'passwordResetOTPAttempts']) {
    assert.ok(User.schema.path(field), `Expected schema path: ${field}`)
  }
  assert.notEqual(User.schema.path('verificationOTP'), User.schema.path('passwordResetOTP'))
})

test('OTP hashes and expiries are excluded from default query selection', () => {
  for (const field of ['verificationOTP', 'verificationOTPExpiry', 'passwordResetOTP', 'passwordResetOTPExpiry']) {
    assert.equal(User.schema.path(field).options.select, false, field)
  }
})

test('OTP attempt counters default to zero and are excluded from default selection', () => {
  for (const field of ['verificationOTPAttempts', 'passwordResetOTPAttempts']) {
    assert.equal(User.schema.path(field).options.default, 0, field)
    assert.equal(User.schema.path(field).options.select, false, field)
  }
})
