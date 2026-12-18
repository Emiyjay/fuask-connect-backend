const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')
const jwt = require('jsonwebtoken')

const AUTH_PATH = require.resolve('../middleware/auth')
const USER_PATH = require.resolve('../models/User')
const secret = 'browser-session-test-secret'

async function requestWithAuth({ method = 'GET', cookie, authorization, origin = 'https://emiyjay.com.ng', csrf }) {
  process.env.JWT_SECRET = secret
  process.env.ALLOWED_ORIGINS = 'https://emiyjay.com.ng'
  const user = {
    _id: '507f1f77bcf86cd799439011',
    role: 'student',
    roles: ['student'],
    tokenVersion: 4,
    accountStatus: 'active',
    isVerified: true,
    isGraduated: false
  }

  delete require.cache[AUTH_PATH]
  require.cache[USER_PATH] = {
    id: USER_PATH,
    filename: USER_PATH,
    loaded: true,
    exports: { findById: async id => id === user._id ? user : null }
  }
  const { protect } = require('../middleware/auth')
  const app = express()
  app.all('/protected', protect, (req, res) => res.json({ success: true, transport: req.auth.transport }))
  const server = http.createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    const headers = {}
    if (cookie) headers.cookie = cookie
    if (authorization) headers.authorization = authorization
    if (origin !== undefined) headers.origin = origin
    if (csrf) headers['x-csrf-token'] = csrf
    const response = await fetch(`http://127.0.0.1:${server.address().port}/protected`, { method, headers })
    return { status: response.status, body: await response.json() }
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('browser cookie session permits safe requests from an allowlisted origin', async () => {
  const csrfToken = 'a'.repeat(43)
  const token = jwt.sign({ id: '507f1f77bcf86cd799439011', tokenVersion: 4, csrfToken }, secret, { expiresIn: '5m' })
  const result = await requestWithAuth({ cookie: `fuask_session=${token}` })
  assert.equal(result.status, 200)
  assert.equal(result.body.transport, 'cookie')
})

test('browser cookie session rejects state changes without CSRF token', async () => {
  const csrfToken = 'b'.repeat(43)
  const token = jwt.sign({ id: '507f1f77bcf86cd799439011', tokenVersion: 4, csrfToken }, secret, { expiresIn: '5m' })
  const result = await requestWithAuth({ method: 'POST', cookie: `fuask_session=${token}` })
  assert.equal(result.status, 403)
  assert.match(result.body.error, /CSRF/)
})

test('browser cookie session accepts exact CSRF token for state changes', async () => {
  const csrfToken = 'c'.repeat(43)
  const token = jwt.sign({ id: '507f1f77bcf86cd799439011', tokenVersion: 4, csrfToken }, secret, { expiresIn: '5m' })
  const result = await requestWithAuth({ method: 'PATCH', cookie: `fuask_session=${token}`, csrf: csrfToken })
  assert.equal(result.status, 200)
  assert.equal(result.body.transport, 'cookie')
})

test('browser cookie session rejects unapproved origins', async () => {
  const token = jwt.sign({ id: '507f1f77bcf86cd799439011', tokenVersion: 4, csrfToken: 'd'.repeat(43) }, secret, { expiresIn: '5m' })
  const result = await requestWithAuth({ cookie: `fuask_session=${token}`, origin: 'https://attacker.example' })
  assert.equal(result.status, 403)
})

test('native bearer token remains compatible without browser CSRF headers', async () => {
  const token = jwt.sign({ id: '507f1f77bcf86cd799439011', tokenVersion: 4 }, secret, { expiresIn: '5m' })
  const result = await requestWithAuth({ method: 'POST', authorization: `Bearer ${token}`, origin: undefined })
  assert.equal(result.status, 200)
  assert.equal(result.body.transport, 'bearer')
})
