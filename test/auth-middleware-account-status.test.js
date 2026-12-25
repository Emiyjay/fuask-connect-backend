const test = require('node:test')
const assert = require('node:assert/strict')

const AUTH_PATH = require.resolve('../middleware/auth')
const JWT_PATH = require.resolve('jsonwebtoken')
const USER_PATH = require.resolve('../models/User')

function loadProtect(user, decoded = { id: 'user-1', tokenVersion: 4 }) {
  delete require.cache[AUTH_PATH]

  require.cache[JWT_PATH] = {
    id: JWT_PATH,
    filename: JWT_PATH,
    loaded: true,
    exports: { verify: () => decoded }
  }

  require.cache[USER_PATH] = {
    id: USER_PATH,
    filename: USER_PATH,
    loaded: true,
    exports: { findById: async () => user }
  }

  return require('../middleware/auth').protect
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code
      return this
    },
    json(body) {
      this.body = body
      return this
    }
  }
}

test('protect permits active accounts with a current token version', async () => {
  const user = { _id: 'user-1', accountStatus: 'active', tokenVersion: 4 }
  const protect = loadProtect(user)
  const req = { headers: { authorization: 'Bearer valid-token' } }
  const res = responseRecorder()
  let nextCalled = false

  await protect(req, res, () => { nextCalled = true })

  assert.equal(nextCalled, true)
  assert.equal(req.user, user)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body, null)
})

test('protect rejects sessions for suspended, withdrawn, and expelled accounts', async (t) => {
  for (const accountStatus of ['suspended', 'withdrawn', 'expelled']) {
    await t.test(accountStatus, async () => {
      const user = { _id: 'user-1', accountStatus, tokenVersion: 4 }
      const protect = loadProtect(user)
      const req = { headers: { authorization: 'Bearer previously-issued-token' } }
      const res = responseRecorder()
      let nextCalled = false

      await protect(req, res, () => { nextCalled = true })

      assert.equal(nextCalled, false)
      assert.equal(res.statusCode, 403)
      assert.equal(res.body.success, false)
      assert.match(res.body.error, /account is not active/i)
    })
  }
})

test('protect rejects a token with an outdated token version', async () => {
  const user = { _id: 'user-1', accountStatus: 'active', tokenVersion: 5 }
  const protect = loadProtect(user, { id: 'user-1', tokenVersion: 4 })
  const req = { headers: { authorization: 'Bearer old-token' } }
  const res = responseRecorder()
  let nextCalled = false

  await protect(req, res, () => { nextCalled = true })

  assert.equal(nextCalled, false)
  assert.equal(res.statusCode, 401)
  assert.match(res.body.error, /session expired/i)
})
