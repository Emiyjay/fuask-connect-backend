'use strict'

const MAX_MEDIA_BYTES = 3 * 1024 * 1024
const NONCE_BYTES = 24
const BOX_OVERHEAD_BYTES = 16

function isCanonicalBase64(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return false
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false
  return Buffer.from(value, 'base64').toString('base64') === value
}

function isValidEncryptedMediaEnvelope(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const { ciphertext, nonce, senderCiphertext, senderNonce, fileSize } = payload
  if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_MEDIA_BYTES) return false
  if (![ciphertext, nonce, senderCiphertext, senderNonce].every(isCanonicalBase64)) return false

  const expectedCiphertextBytes = fileSize + BOX_OVERHEAD_BYTES
  return Buffer.from(ciphertext, 'base64').length === expectedCiphertextBytes &&
    Buffer.from(senderCiphertext, 'base64').length === expectedCiphertextBytes &&
    Buffer.from(nonce, 'base64').length === NONCE_BYTES &&
    Buffer.from(senderNonce, 'base64').length === NONCE_BYTES
}

module.exports = { isValidEncryptedMediaEnvelope, MAX_MEDIA_BYTES }
