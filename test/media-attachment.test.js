const test = require('node:test')
const assert = require('node:assert/strict')
const MediaAttachment = require('../models/MediaAttachment')
const { isValidEncryptedMediaEnvelope, MAX_MEDIA_BYTES } = require('../utils/validateMediaEnvelope')

function b64(size, value = 7) {
  return Buffer.alloc(size, value).toString('base64')
}

test('media schema hides both ciphertext copies from default queries', () => {
  for (const field of ['ciphertext', 'nonce', 'senderCiphertext', 'senderNonce']) {
    assert.equal(MediaAttachment.schema.path(field).options.select, false)
  }
  assert.deepEqual(MediaAttachment.schema.path('mediaKind').enumValues, ['image', 'file', 'voice'])
  assert.equal(MediaAttachment.schema.path('fileSize').options.max, MAX_MEDIA_BYTES)
})

test('accepts canonical paired NaCl boxes for the declared plaintext size', () => {
  const payload = {
    ciphertext: b64(117),
    nonce: b64(24),
    senderCiphertext: b64(117, 8),
    senderNonce: b64(24, 9),
    fileSize: 101
  }
  assert.equal(isValidEncryptedMediaEnvelope(payload), true)
})

test('rejects mismatched lengths, invalid nonces, and oversized payloads', () => {
  const valid = {
    ciphertext: b64(117),
    nonce: b64(24),
    senderCiphertext: b64(117, 8),
    senderNonce: b64(24, 9),
    fileSize: 101
  }
  assert.equal(isValidEncryptedMediaEnvelope({ ...valid, fileSize: 100 }), false)
  assert.equal(isValidEncryptedMediaEnvelope({ ...valid, nonce: b64(23) }), false)
  assert.equal(isValidEncryptedMediaEnvelope({ ...valid, fileSize: MAX_MEDIA_BYTES + 1 }), false)
  assert.equal(isValidEncryptedMediaEnvelope({ ...valid, ciphertext: 'not base64!' }), false)
})
