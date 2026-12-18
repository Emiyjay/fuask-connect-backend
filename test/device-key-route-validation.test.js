const test = require('node:test')
const assert = require('node:assert/strict')
const express = require('express')
const http = require('node:http')

const authPath = require.resolve('../middleware/auth')
const routePath = require.resolve('../routes/messages')

test('device key registration rejects invalid input before database access', async () => {
  require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: {
      protect(req, res, next) {
        req.user = { _id: '507f1f77bcf86cd799439011' }
        next()
      },
      hasRole() { return false }
    }
  }
  delete require.cache[routePath]

  const app = express()
  app.use(express.json())
  app.use('/api/messages', require('../routes/messages'))
  const server = http.createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceId: 'short', protocol: 'nacl-box-v1', publicKey: 'invalid' })
    })
    assert.equal(response.status, 400)
    const body = await response.json()
    assert.equal(body.success, false)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
})
