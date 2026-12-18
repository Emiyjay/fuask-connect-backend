const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const DeviceKey = require('../models/DeviceKey')

test('device key schema enforces user ownership and immutable protocol identity', async () => {
  const doc = new DeviceKey({
    userId: new mongoose.Types.ObjectId(),
    deviceId: 'device_identifier_123',
    protocol: 'nacl-box-v1',
    publicKey: Buffer.alloc(32, 3).toString('base64'),
    fingerprint: 'a'.repeat(64)
  })
  await doc.validate()
  assert.ok(doc._id)
  assert.equal(doc.userId.toString().length, 24)
  assert.equal(DeviceKey.schema.path('userId').options.immutable, true)
  assert.equal(DeviceKey.schema.path('deviceId').options.immutable, true)
  assert.equal(DeviceKey.schema.path('publicKey').options.immutable, true)
})

test('device key schema declares unique ownership-scoped device identity', () => {
  const indexes = DeviceKey.schema.indexes()
  assert.ok(indexes.some(([keys, options]) =>
    keys.userId === 1 && keys.deviceId === 1 &&
    options.unique === true && options.name === 'unique_user_device_key'
  ))
})

test('revoked device keys receive a revocation timestamp', async () => {
  const doc = new DeviceKey({
    userId: new mongoose.Types.ObjectId(),
    deviceId: 'device_identifier_123',
    protocol: 'nacl-box-v1',
    publicKey: Buffer.alloc(32, 3).toString('base64'),
    fingerprint: 'a'.repeat(64),
    status: 'revoked'
  })
  await doc.validate()
  assert.ok(doc.revokedAt instanceof Date)
})
