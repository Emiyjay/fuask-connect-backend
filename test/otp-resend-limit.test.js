const test = require('node:test')
const assert = require('node:assert/strict')
const {
  RESEND_WINDOW_MS,
  RESEND_COOLDOWN_MS,
  MAX_RESENDS_PER_WINDOW,
  buildOtpResendReservation
} = require('../utils/otpResendLimit')

test('OTP resend policy uses a one-hour window, one-minute cooldown, and three sends', () => {
  assert.equal(RESEND_WINDOW_MS, 60 * 60 * 1000)
  assert.equal(RESEND_COOLDOWN_MS, 60 * 1000)
  assert.equal(MAX_RESENDS_PER_WINDOW, 3)
})

test('reservation is an atomic pending-account update with a rolling-window cap', () => {
  const now = new Date('2026-12-31T12:00:00.000Z')
  const { filter, update } = buildOtpResendReservation(now)

  assert.equal(filter.isVerified, false)
  assert.ok(filter.$expr.$and.length === 2)
  assert.equal(update.length, 1)
  assert.equal(update[0].$set.verificationOTPLastSentAt, now)
  assert.equal(update[0].$set.verificationOTPResendCount.$cond[1], 1)
})
