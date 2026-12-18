const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const express = require('express')
const http = require('node:http')
const { randomUUID } = require('node:crypto')
const DeviceKey = require('../models/DeviceKey')
const DeviceKeySet = require('../models/DeviceKeySet')
const { validateDeviceKeyInput } = require('../utils/deviceKeyInput')
const AuditLog = require('../models/AuditLog')

const uri = process.env.MONGODB_TEST_URI
const authPath = require.resolve('../middleware/auth')
const routePath = require.resolve('../routes/messages')

test('device key list and revoke integration', { skip: !uri }, async t => {
  const dbName = `fuask_device_key_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  let activeUserId
  require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: {
      protect(req, res, next) {
        req.user = { _id: activeUserId }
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

  const userA = new mongoose.Types.ObjectId()
  const userB = new mongoose.Types.ObjectId()
  const deviceId = 'device_identifier_123'
  const publicKey = Buffer.alloc(32, 9).toString('base64')
  let key

  try {
    await Promise.all([DeviceKey.init(), DeviceKeySet.init(), AuditLog.init()])
    await t.test('lists only the authenticated account device keys', async () => {
      activeUserId = userA
      const registration = validateDeviceKeyInput({
        deviceId,
        protocol: 'nacl-box-v1',
        publicKey,
        label: 'Primary phone'
      })
      assert.equal(registration.ok, true)
      const registerResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          protocol: 'nacl-box-v1',
          publicKey,
          label: 'Primary phone'
        })
      })
      assert.equal(registerResponse.status, 201)
      key = await DeviceKey.findOne({ userId: userA, deviceId })
      assert.equal((await DeviceKeySet.findOne({ userId: userA })).revision, 1)
      await DeviceKey.create({
        userId: userB,
        deviceId: 'another_device_identifier',
        protocol: 'nacl-box-v1',
        publicKey: Buffer.alloc(32, 8).toString('base64'),
        fingerprint: 'c'.repeat(64)
      })

      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys`)
      const body = await response.json()
      assert.equal(response.status, 200)
      assert.equal(body.count, 1)
      assert.equal(body.data[0].deviceId, deviceId)
    })

    await t.test('cannot revoke another account device key', async () => {
      activeUserId = userB
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys/${deviceId}`, {
        method: 'DELETE'
      })
      assert.equal(response.status, 404)
      assert.equal((await DeviceKey.findById(key._id)).status, 'active')
    })

    await t.test('revokes an owned active key and writes an audit record', async () => {
      activeUserId = userA
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys/${deviceId}`, {
        method: 'DELETE'
      })
      const body = await response.json()
      assert.equal(response.status, 200)
      assert.equal(body.data.status, 'revoked')
      assert.ok(body.data.revokedAt)
      assert.equal(await AuditLog.countDocuments({
        actor: userA,
        action: 'messaging.device_key.revoked',
        targetId: key._id
      }), 1)
      assert.equal((await DeviceKeySet.findOne({ userId: userA })).revision, 2)
    })

    await t.test('revocation is not repeatable and remains revoked', async () => {
      activeUserId = userA
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys/${deviceId}`, {
        method: 'DELETE'
      })
      assert.equal(response.status, 409)
      assert.equal((await DeviceKey.findById(key._id)).status, 'revoked')
    })
  } finally {
    await new Promise(resolve => server.close(resolve))
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
  }
})
