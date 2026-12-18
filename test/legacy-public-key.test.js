const test = require('node:test')
const assert = require('node:assert/strict')
const { normalizeLegacyPublicKey } = require('../utils/legacyPublicKey')

test('accepts a canonical 32-byte NaCl public key', () => {
  const key = Buffer.alloc(32, 7).toString('base64')
  assert.equal(normalizeLegacyPublicKey(key), key)
})

test('rejects malformed, non-canonical, and wrong-length public keys', () => {
  assert.equal(normalizeLegacyPublicKey(''), null)
  assert.equal(normalizeLegacyPublicKey('not-base64!'), null)
  assert.equal(normalizeLegacyPublicKey(Buffer.alloc(31).toString('base64')), null)
  assert.equal(normalizeLegacyPublicKey(Buffer.alloc(33).toString('base64')), null)
  assert.equal(normalizeLegacyPublicKey('A'.repeat(500)), null)
  assert.equal(normalizeLegacyPublicKey(123), null)
})
