const test = require('node:test')
const assert = require('node:assert/strict')
const { isValidNaClPublicKey } = require('../utils/validatePublicKey')

test('accepts canonical base64 encoding of a 32-byte NaCl public key', () => {
  const publicKey = Buffer.alloc(32, 7).toString('base64')
  assert.equal(isValidNaClPublicKey(publicKey), true)
})

test('rejects missing, non-string, malformed, and non-canonical public keys', () => {
  for (const value of [
    undefined,
    null,
    123,
    '',
    'not-a-key',
    'A'.repeat(42) + 'B=',
    Buffer.alloc(31).toString('base64'),
    Buffer.alloc(33).toString('base64'),
    Buffer.alloc(32).toString('base64').replace(/=$/, ''),
    Buffer.alloc(32, 255).toString('base64').replace(/\//g, '_')
  ]) {
    assert.equal(isValidNaClPublicKey(value), false, String(value))
  }
})
