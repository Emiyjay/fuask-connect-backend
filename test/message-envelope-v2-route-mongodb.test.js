const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const express = require('express')
const http = require('node:http')
const { randomUUID } = require('node:crypto')
const User = require('../models/User')
const DeviceKey = require('../models/DeviceKey')
const DeviceKeySet = require('../models/DeviceKeySet')
const Message = require('../models/Message')
const Block = require('../models/Block')

const uri = process.env.MONGODB_TEST_URI
const authPath = require.resolve('../middleware/auth')
const routePath = require.resolve('../routes/messages')

test('version 2 message send enforces ownership, complete key set and revision fences', { skip: !uri }, async t => {
  const dbName = `fuask_message_v2_ci_${randomUUID().replace(/-/g, '')}`
  await mongoose.connect(uri, { dbName, serverSelectionTimeoutMS: 10000 })
  const senderId = new mongoose.Types.ObjectId()
  const recipientId = new mongoose.Types.ObjectId()
  const senderDeviceId = 'sender_device_identifier'
  const recipientDeviceId = 'recipient_device_identifier'
  const senderFingerprint = 'a'.repeat(64)
  const recipientFingerprint = 'b'.repeat(64)
  require.cache[authPath] = {
    id: authPath,
    filename: authPath,
    loaded: true,
    exports: {
      protect(req, res, next) {
        req.user = { _id: senderId, displayName: 'Test Sender' }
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
  const url = () => `http://127.0.0.1:${server.address().port}/api/messages/v2`
  const requestBody = () => ({
    encryptionVersion: 2,
    protocol: 'nacl-box-v1',
    receiverId: recipientId.toString(),
    senderDeviceId,
    senderKeyFingerprint: senderFingerprint,
    senderDeviceKeySetVersion: 1,
    recipientDeviceKeySetVersion: 1,
    envelopes: [
      { deviceId: senderDeviceId, keyFingerprint: senderFingerprint, nonce: Buffer.alloc(24, 1).toString('base64'), ciphertext: Buffer.from('sender-cipher').toString('base64') },
      { deviceId: recipientDeviceId, keyFingerprint: recipientFingerprint, nonce: Buffer.alloc(24, 2).toString('base64'), ciphertext: Buffer.from('recipient-cipher').toString('base64') }
    ]
  })
  const send = body => fetch(url(), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body)
  })

  try {
    await Promise.all([DeviceKey.init(), DeviceKeySet.init(), Message.init(), Block.init()])
    const now = new Date()
    await User.collection.insertMany([
      { _id: senderId, email: 'sender@test.invalid', passwordHash: 'x', displayName: 'Test Sender', accountStatus: 'active', role: 'student', createdAt: now, updatedAt: now },
      { _id: recipientId, email: 'recipient@test.invalid', passwordHash: 'x', displayName: 'Test Recipient', accountStatus: 'active', role: 'student', createdAt: now, updatedAt: now }
    ])
    await DeviceKey.create([
      { userId: senderId, deviceId: senderDeviceId, protocol: 'nacl-box-v1', publicKey: Buffer.alloc(32, 3).toString('base64'), fingerprint: senderFingerprint },
      { userId: recipientId, deviceId: recipientDeviceId, protocol: 'nacl-box-v1', publicKey: Buffer.alloc(32, 4).toString('base64'), fingerprint: recipientFingerprint },
      { userId: recipientId, deviceId: 'recipient_old_device', protocol: 'nacl-box-v1', publicKey: Buffer.alloc(32, 6).toString('base64'), fingerprint: 'd'.repeat(64), status: 'revoked', revokedAt: now }
    ])
    await DeviceKeySet.create([
      { userId: senderId, revision: 1, fence: 0 },
      { userId: recipientId, revision: 1, fence: 0 }
    ])

    await t.test('returns owner revision and authenticated public recipient device set', async () => {
      const ownResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys`)
      const ownBody = await ownResponse.json()
      assert.equal(ownResponse.status, 200)
      assert.equal(ownBody.revision, 1)
      assert.equal(ownBody.count, 1)
      assert.equal(ownBody.data[0].deviceId, senderDeviceId)

      const recipientResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys/user/${recipientId}`)
      const recipientBody = await recipientResponse.json()
      assert.equal(recipientResponse.status, 200)
      assert.equal(recipientBody.revision, 1)
      assert.equal(recipientBody.count, 1)
      assert.equal(recipientBody.data[0].deviceId, recipientDeviceId)
      assert.equal(recipientBody.data[0].fingerprint, recipientFingerprint)
      assert.equal(Object.hasOwn(recipientBody.data[0], 'status'), false)

      const historyResponse = await fetch(`http://127.0.0.1:${server.address().port}/api/messages/device-keys/user/${recipientId}?includeRevoked=true`)
      const historyBody = await historyResponse.json()
      assert.equal(historyResponse.status, 200)
      assert.equal(historyBody.count, 2)
      assert.equal(historyBody.data.find(key => key.deviceId === 'recipient_old_device').status, 'revoked')
    })

    await t.test('accepts complete envelopes for current active device sets', async () => {
      const response = await send(requestBody())
      const body = await response.json()
      assert.equal(response.status, 201)
      assert.equal(body.data.encryptionVersion, 2)
      assert.equal(await Message.countDocuments({ senderId, receiverId: recipientId, encryptionVersion: 2 }), 1)
    })

    await t.test('rejects stale key-set revisions', async () => {
      const body = requestBody()
      body.recipientDeviceKeySetVersion = 99
      const response = await send(body)
      assert.equal(response.status, 409)
      assert.match((await response.json()).error, /device-key set changed/i)
    })

    await t.test('rejects a mismatched sender-device fingerprint', async () => {
      const body = requestBody()
      body.senderKeyFingerprint = 'c'.repeat(64)
      const response = await send(body)
      assert.equal(response.status, 409)
      assert.match((await response.json()).error, /sender device fingerprint/i)
    })

    await t.test('rejects a mismatched recipient envelope fingerprint', async () => {
      const body = requestBody()
      body.envelopes[1].keyFingerprint = 'c'.repeat(64)
      const response = await send(body)
      assert.equal(response.status, 409)
      assert.match((await response.json()).error, /fingerprint/i)
    })

    await t.test('rejects when recipient blocks sender', async () => {
      await Block.create({ blockerId: recipientId, blockedUserId: senderId })
      const response = await send(requestBody())
      assert.equal(response.status, 403)
    })
  } finally {
    await new Promise(resolve => server.close(resolve))
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
    delete require.cache[routePath]
    delete require.cache[authPath]
  }
})
