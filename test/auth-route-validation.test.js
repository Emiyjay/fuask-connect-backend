const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')

const authRoutes = require('../routes/auth')

// Each request gets a distinct test IP so the module-level auth limiter does not
// make unrelated validation cases depend on execution order.
let requestIpCounter = 1

async function request(method, path, body) {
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
      method,
      headers: {
        'content-type': 'application/json',
        'x-forwarded-for': `198.51.100.${requestIpCounter++}`
      },
      body: JSON.stringify(body)
    })
    return { status: response.status, body: await response.json() }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('verification rejects malformed email and non-six-digit OTP before database access', async () => {
  const missingEmail = await request('POST', '/verify', { otp: '123456' })
  assert.equal(missingEmail.status, 400)

  const malformedOTP = await request('POST', '/verify', { email: 'student@example.com', otp: '12345' })
  assert.equal(malformedOTP.status, 400)

  const nonNumericOTP = await request('POST', '/verify', { email: 'student@example.com', otp: '12ab56' })
  assert.equal(nonNumericOTP.status, 400)
})

test('forgot-password rejects non-string and blank email values', async () => {
  const nonString = await request('POST', '/forgot-password', { email: { value: 'student@example.com' } })
  assert.equal(nonString.status, 400)

  const blank = await request('POST', '/forgot-password', { email: '   ' })
  assert.equal(blank.status, 400)
})

test('reset-password rejects malformed OTP and missing password before database access', async () => {
  const malformedOTP = await request('POST', '/reset-password', {
    email: 'student@example.com',
    otp: '1234',
    newPassword: 'StrongPassword@2026'
  })
  assert.equal(malformedOTP.status, 400)

  const missingPassword = await request('POST', '/reset-password', {
    email: 'student@example.com',
    otp: '123456'
  })
  assert.equal(missingPassword.status, 400)
})

test('student registration rejects non-string required fields before database access', async () => {
  const invalidEmail = await request('POST', '/register/student', {
    matricNumber: 'FUAS/CPC/CSE/25/0095',
    email: { value: 'student@example.com' },
    password: 'StrongPassword@2026',
    displayName: 'Test Student'
  })
  assert.equal(invalidEmail.status, 400)

  const invalidPassword = await request('POST', '/register/student', {
    matricNumber: 'FUAS/CPC/CSE/25/0095',
    email: 'student@example.com',
    password: { value: 'StrongPassword@2026' },
    displayName: 'Test Student'
  })
  assert.equal(invalidPassword.status, 400)

  const invalidDisplayName = await request('POST', '/register/student', {
    matricNumber: 'FUAS/CPC/CSE/25/0095',
    email: 'student@example.com',
    password: 'StrongPassword@2026',
    displayName: ['Test Student']
  })
  assert.equal(invalidDisplayName.status, 400)
})

test('staff registration rejects non-string required fields before database access', async () => {
  const invalidPhone = await request('POST', '/register/staff', {
    phoneNumber: { value: '+2348012345678' },
    email: 'staff@example.com',
    password: 'StrongPassword@2026',
    displayName: 'Test Staff'
  })
  assert.equal(invalidPhone.status, 400)

  const invalidEmail = await request('POST', '/register/staff', {
    phoneNumber: '+2348012345678',
    email: ['staff@example.com'],
    password: 'StrongPassword@2026',
    displayName: 'Test Staff'
  })
  assert.equal(invalidEmail.status, 400)

  const invalidPassword = await request('POST', '/register/staff', {
    phoneNumber: '+2348012345678',
    email: 'staff@example.com',
    password: { value: 'StrongPassword@2026' },
    displayName: 'Test Staff'
  })
  assert.equal(invalidPassword.status, 400)
})

test('student and staff registration reject malformed email strings before database access', async () => {
  const student = await request('POST', '/register/student', {
    matricNumber: 'FUAS/CPC/CSE/25/0095',
    email: 'student@invalid',
    password: 'StrongPassword@2026',
    displayName: 'Test Student'
  })
  assert.equal(student.status, 400)
  assert.match(student.body.error, /valid email/i)

  const staff = await request('POST', '/register/staff', {
    phoneNumber: '+2348012345678',
    email: 'staff..name@example.com',
    password: 'StrongPassword@2026',
    displayName: 'Test Staff',
    deptCode: 'CSE'
  })
  assert.equal(staff.status, 400)
  assert.match(staff.body.error, /valid email/i)
})

test('verification, resend, and password reset reject malformed email strings', async () => {
  const verification = await request('POST', '/verify', { email: 'bad-email', otp: '123456' })
  const resend = await request('POST', '/resend-otp', { email: 'bad-email' })
  const reset = await request('POST', '/reset-password', {
    email: 'bad-email',
    otp: '123456',
    newPassword: 'StrongPassword@2026'
  })
  assert.equal(verification.status, 400)
  assert.equal(resend.status, 400)
  assert.equal(reset.status, 400)
})
