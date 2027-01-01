const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')

const authRoutes = require('../routes/auth')

async function request(path, ip) {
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
        'x-forwarded-for': ip
      },
      body: JSON.stringify({})
    })
    return {
      status: response.status,
      headers: response.headers,
      body: await response.json()
    }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('login and OTP verification are limited to five attempts per minute per IP', async () => {
  const ip = '198.51.100.240'

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await request('/login', ip)
    assert.equal(result.status, 400, `login attempt ${attempt + 1} should reach validation`)
  }

  const blockedLogin = await request('/login', ip)
  assert.equal(blockedLogin.status, 429)
  assert.equal(blockedLogin.headers.get('ratelimit-limit'), '5')

  // Exhausting the login allowance must not consume the verification allowance.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const result = await request('/verify', ip)
    assert.equal(result.status, 400, `verification attempt ${attempt + 1} should reach validation`)
  }

  const blockedVerification = await request('/verify', ip)
  assert.equal(blockedVerification.status, 429)
  assert.equal(blockedVerification.headers.get('ratelimit-limit'), '5')
})
