const test = require('node:test')
const assert = require('node:assert/strict')
const { sendOTPEmail } = require('../utils/sendEmail')

test('password reset OTP emails use a password-reset subject', async () => {
  const previousApiKey = process.env.RESEND_API_KEY
  const previousFrom = process.env.EMAIL_FROM
  const previousFetch = global.fetch
  let sentPayload

  process.env.RESEND_API_KEY = 'test-key'
  process.env.EMAIL_FROM = 'FUASK Connect <no-reply@example.com>'
  global.fetch = async (_url, options) => {
    sentPayload = JSON.parse(options.body)
    return {
      ok: true,
      json: async () => ({ id: 'test-email-id' })
    }
  }

  try {
    await sendOTPEmail('student@example.com', '123456', 'Test Student', 'password-reset')
    assert.equal(sentPayload.subject, 'Reset your FUASK Connect password')
    assert.match(sentPayload.text, /password reset code/)
    assert.match(sentPayload.text, /123456/)
  } finally {
    global.fetch = previousFetch
    if (previousApiKey === undefined) delete process.env.RESEND_API_KEY
    else process.env.RESEND_API_KEY = previousApiKey
    if (previousFrom === undefined) delete process.env.EMAIL_FROM
    else process.env.EMAIL_FROM = previousFrom
  }
})
