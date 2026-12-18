const test = require('node:test')
const assert = require('node:assert/strict')
const { validateV2MessageInput } = require('../utils/messageEnvelopeV2')

const senderDeviceId = 'sender_device_identifier'
const recipientDeviceId = 'recipient_device_identifier'
const valid = () => ({
  encryptionVersion: 2,
  protocol: 'nacl-box-v1',
  receiverId: '507f1f77bcf86cd799439011',
  senderDeviceId,
  senderKeyFingerprint: 'a'.repeat(64),
  senderDeviceKeySetVersion: 1,
  recipientDeviceKeySetVersion: 2,
  envelopes: [
    { deviceId: senderDeviceId, keyFingerprint: 'a'.repeat(64), nonce: Buffer.alloc(24, 1).toString('base64'), ciphertext: Buffer.from('sender-encrypted').toString('base64') },
    { deviceId: recipientDeviceId, keyFingerprint: 'b'.repeat(64), nonce: Buffer.alloc(24, 2).toString('base64'), ciphertext: Buffer.from('recipient-encrypted').toString('base64') }
  ]
})

test('accepts a structurally valid v2 message', () => {
  const result = validateV2MessageInput(valid())
  assert.equal(result.ok, true)
  assert.equal(result.value.envelopes.length, 2)
})

test('rejects unsupported protocol and version', () => {
  assert.equal(validateV2MessageInput({ ...valid(), protocol: 'unknown' }).ok, false)
  assert.equal(validateV2MessageInput({ ...valid(), encryptionVersion: 1 }).ok, false)
})

test('rejects unexpected fields rather than silently accepting downgrade data', () => {
  assert.equal(validateV2MessageInput({ ...valid(), ciphertext: 'legacy-fallback' }).ok, false)
})

test('requires a valid sender device fingerprint', () => {
  assert.equal(validateV2MessageInput({ ...valid(), senderKeyFingerprint: 'invalid' }).ok, false)
})

test('requires both positive device-key-set revisions', () => {
  assert.equal(validateV2MessageInput({ ...valid(), recipientDeviceKeySetVersion: 0 }).ok, false)
  assert.equal(validateV2MessageInput({ ...valid(), senderDeviceKeySetVersion: 1.5 }).ok, false)
})

test('requires sender history envelope and rejects duplicate IDs', () => {
  assert.equal(validateV2MessageInput({ ...valid(), envelopes: valid().envelopes.slice(1) }).ok, false)
  const duplicate = valid()
  duplicate.envelopes[1].deviceId = senderDeviceId
  assert.equal(validateV2MessageInput(duplicate).ok, false)
})

test('rejects malformed base64 and excessive envelope count', () => {
  const malformed = valid()
  malformed.envelopes[0].ciphertext = 'not base64!'
  assert.equal(validateV2MessageInput(malformed).ok, false)
  const excessive = valid()
  excessive.envelopes = Array.from({ length: 21 }, (_, i) => ({
    deviceId: `device_identifier_${String(i).padStart(2, '0')}`,
    keyFingerprint: 'c'.repeat(64),
    nonce: Buffer.alloc(24).toString('base64'),
    ciphertext: Buffer.from('x').toString('base64')
  }))
  excessive.senderDeviceId = excessive.envelopes[0].deviceId
  assert.equal(validateV2MessageInput(excessive).ok, false)
})

test('rejects aggregate payloads above the configured limit', () => {
  const oversized = valid()
  oversized.envelopes = oversized.envelopes.map((envelope, i) => ({
    ...envelope,
    ciphertext: Buffer.alloc(60000, i + 1).toString('base64')
  }))
  assert.equal(validateV2MessageInput(oversized).ok, false)
})
