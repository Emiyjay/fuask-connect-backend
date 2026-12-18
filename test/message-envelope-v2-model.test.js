const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Message = require('../models/Message')

function legacyMessage() {
  return new Message({
    senderId: new mongoose.Types.ObjectId(),
    receiverId: new mongoose.Types.ObjectId(),
    ciphertext: 'legacy-ciphertext',
    nonce: 'legacy-nonce'
  })
}

function v2Message(overrides = {}) {
  return new Message({
    senderId: new mongoose.Types.ObjectId(),
    receiverId: new mongoose.Types.ObjectId(),
    encryptionVersion: 2,
    protocol: 'nacl-box-v1',
    senderDeviceId: 'sender_device_identifier',
    senderKeyFingerprint: 'b'.repeat(64),
    senderDeviceKeySetVersion: 1,
    recipientDeviceKeySetVersion: 1,
    envelopes: [
      { deviceId: 'recipient_device_identifier', keyFingerprint: 'a'.repeat(64), nonce: 'nonce-a', ciphertext: 'cipher-a' },
      { deviceId: 'sender_device_identifier', keyFingerprint: 'b'.repeat(64), nonce: 'nonce-b', ciphertext: 'cipher-b' }
    ],
    ...overrides
  })
}

test('legacy messages remain valid without version 2 fields', async () => {
  await assert.doesNotReject(() => legacyMessage().validate())
})

test('version 2 messages validate with bounded unique device envelopes', async () => {
  await assert.doesNotReject(() => v2Message().validate())
})

test('version 2 fields cannot be supplied without encryptionVersion 2', async () => {
  const doc = legacyMessage()
  doc.senderDeviceId = 'sender_device_identifier'
  await assert.rejects(() => doc.validate(), /require encryptionVersion: 2/)
})

test('version 2 requires a sender key fingerprint', async () => {
  const doc = v2Message({ senderKeyFingerprint: undefined })
  await assert.rejects(() => doc.validate(), /Incomplete version 2 message envelope/)
})

test('version 2 requires protocol, sender device, revision and at least two envelopes', async () => {
  const doc = v2Message({ envelopes: undefined })
  await assert.rejects(() => doc.validate(), /Incomplete version 2 message envelope/)
})

test('version 2 rejects duplicate envelope device IDs', async () => {
  const doc = v2Message({
    envelopes: [
      { deviceId: 'same_device_identifier', keyFingerprint: 'a'.repeat(64), nonce: 'nonce-a', ciphertext: 'cipher-a' },
      { deviceId: 'same_device_identifier', keyFingerprint: 'b'.repeat(64), nonce: 'nonce-b', ciphertext: 'cipher-b' }
    ]
  })
  await assert.rejects(() => doc.validate(), /Duplicate device envelopes/)
})

test('version 2 envelope count is bounded', async () => {
  const envelopes = Array.from({ length: 21 }, (_, index) => ({
    deviceId: `device_identifier_${index.toString().padStart(2, '0')}`,
    keyFingerprint: 'c'.repeat(64),
    nonce: 'nonce',
    ciphertext: 'cipher'
  }))
  await assert.rejects(() => v2Message({ envelopes }).validate())
})
