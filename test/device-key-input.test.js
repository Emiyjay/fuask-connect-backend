const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { validateDeviceKeyInput } = require('../utils/deviceKeyInput')

const publicKey = Buffer.alloc(32, 11).toString('base64')
const deviceId = 'device_identifier_123'

test('validates a device key and derives a stable SHA-256 fingerprint', () => {
  const result = validateDeviceKeyInput({
    deviceId,
    protocol: 'nacl-box-v1',
    publicKey,
    label: 'Personal phone'
  })

  assert.equal(result.ok, true)
  assert.equal(result.value.deviceId, deviceId)
  assert.equal(result.value.publicKey, publicKey)
  assert.equal(result.value.label, 'Personal phone')
  assert.equal(
    result.value.fingerprint,
    crypto.createHash('sha256').update('FUASK-DEVICE-KEY\0', 'utf8').update('nacl-box-v1', 'utf8').update('\0', 'utf8').update(Buffer.from(publicKey, 'base64')).digest('hex')
  )
})

test('rejects malformed device identifiers and unsupported protocols', () => {
  assert.equal(validateDeviceKeyInput({ deviceId: 'short', protocol: 'nacl-box-v1', publicKey }).ok, false)
  assert.equal(validateDeviceKeyInput({ deviceId, protocol: 'unknown', publicKey }).ok, false)
  assert.equal(validateDeviceKeyInput({ deviceId, protocol: 'nacl-box-v1', publicKey: 'bad' }).ok, false)
})

test('rejects oversized labels and malformed payloads', () => {
  assert.equal(validateDeviceKeyInput(null).ok, false)
  assert.equal(validateDeviceKeyInput({ deviceId, protocol: 'nacl-box-v1', publicKey, label: 'x'.repeat(81) }).ok, false)
})
