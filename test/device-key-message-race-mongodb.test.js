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
const AuditLog = require('../models/AuditLog')

const uri = process.env.MONGODB_TEST_URI
const authPath = require.resolve('../middleware/auth')
const routePath = require.resolve('../routes/messages')

test('HTTP device registration and revocation serialize against v2 message sends', { skip: !uri }, async () => {
  const dbName = `fuask_message_key_race_ci_${randomUUID().replace(/-/g, '')}`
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
        req.user = { _id: new mongoose.Types.ObjectId(req.headers['x-test-user']), displayName: 'Race Test' }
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
  const base = `http://127.0.0.1:${server.address().port}/api/messages`
  const post = (path, userId, body) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-user': userId.toString() },
    body: JSON.stringify(body)
  })
  const del = (path, userId) => fetch(`${base}${path}`, {
    method: 'DELETE',
    headers: { 'x-test-user': userId.toString() }
  })
  const messageBody = (senderRevision, recipientRevision) => ({
    encryptionVersion: 2,
    protocol: 'nacl-box-v1',
    receiverId: recipientId.toString(),
    senderDeviceId,
    senderKeyFingerprint: senderFingerprint,
    senderDeviceKeySetVersion: senderRevision,
    recipientDeviceKeySetVersion: recipientRevision,
    envelopes: [
      { deviceId: senderDeviceId, keyFingerprint: senderFingerprint, nonce: Buffer.alloc(24, 1).toString('base64'), ciphertext: Buffer.from('sender-envelope').toString('base64') },
      { deviceId: recipientDeviceId, keyFingerprint: recipientFingerprint, nonce: Buffer.alloc(24, 2).toString('base64'), ciphertext: Buffer.from('recipient-envelope').toString('base64') }
    ]
  })

  try {
    await Promise.all([DeviceKey.init(), DeviceKeySet.init(), Message.init(), Block.init(), AuditLog.init()])
    const now = new Date()
    await User.collection.insertMany([
      { _id: senderId, email: 'race-sender@test.invalid', passwordHash: 'x', displayName: 'Race Sender', accountStatus: 'active', role: 'student', createdAt: now, updatedAt: now },
      { _id: recipientId, email: 'race-recipient@test.invalid', passwordHash: 'x', displayName: 'Race Recipient', accountStatus: 'active', role: 'student', createdAt: now, updatedAt: now }
    ])
    await DeviceKey.create([
      { userId: senderId, deviceId: senderDeviceId, protocol: 'nacl-box-v1', publicKey: Buffer.alloc(32, 3).toString('base64'), fingerprint: senderFingerprint },
      { userId: recipientId, deviceId: recipientDeviceId, protocol: 'nacl-box-v1', publicKey: Buffer.alloc(32, 4).toString('base64'), fingerprint: recipientFingerprint }
    ])
    await DeviceKeySet.create([
      { userId: senderId, revision: 1, fence: 0 },
      { userId: recipientId, revision: 1, fence: 0 }
    ])

    // Race A: register an additional sender device while sending against revision 1.
    const [registration, firstSend] = await Promise.all([
      post('/device-keys', senderId, {
        deviceId: 'sender_second_device',
        protocol: 'nacl-box-v1',
        publicKey: Buffer.alloc(32, 5).toString('base64'),
        label: 'Second device'
      }),
      post('/v2', senderId, messageBody(1, 1))
    ])
    assert.equal(registration.status, 201)
    assert.ok([201, 409].includes(firstSend.status), `unexpected send status during registration race: ${firstSend.status}`)
    assert.equal((await DeviceKeySet.findOne({ userId: senderId })).revision, 2)
    assert.equal(await DeviceKey.countDocuments({ userId: senderId, status: 'active' }), 2)
    if (firstSend.status === 201) {
      const body = await firstSend.json()
      assert.equal(body.data.senderDeviceKeySetVersion, 1)
    } else {
      const body = await firstSend.json()
      assert.match(body.error, /device-key set changed/i)
    }

    // Race B: revoke the recipient device while sending against recipient revision 1.
    const [revocation, secondSend] = await Promise.all([
      del(`/device-keys/${recipientDeviceId}`, recipientId),
      post('/v2', senderId, messageBody(2, 1))
    ])
    assert.equal(revocation.status, 200)
    assert.ok([201, 409].includes(secondSend.status), `unexpected send status during revocation race: ${secondSend.status}`)
    assert.equal((await DeviceKey.findOne({ userId: recipientId, deviceId: recipientDeviceId })).status, 'revoked')
    assert.equal((await DeviceKeySet.findOne({ userId: recipientId })).revision, 2)
    if (secondSend.status === 201) {
      const body = await secondSend.json()
      assert.equal(body.data.recipientDeviceKeySetVersion, 1)
    } else {
      const body = await secondSend.json()
      assert.match(body.error, /device-key set changed/i)
    }
  } finally {
    await new Promise(resolve => server.close(resolve))
    await mongoose.connection.dropDatabase()
    await mongoose.disconnect()
    delete require.cache[routePath]
    delete require.cache[authPath]
  }
})
