const MAX_MEDIA_BYTES = 3 * 1024 * 1024
const NONCE_BYTES = 24
const BOX_OVERHEAD_BYTES = 16

function decodeCanonicalBase64(value) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null
  const decoded = Buffer.from(value, 'base64')
  return decoded.toString('base64') === value ? decoded : null
}

function isValidEncryptedMediaEnvelope({ ciphertext, nonce, senderCiphertext, senderNonce, fileSize }) {
  if (!Number.isInteger(fileSize) || fileSize < 1 || fileSize > MAX_MEDIA_BYTES) return false
  const recipientCipher = decodeCanonicalBase64(ciphertext)
  const recipientNonce = decodeCanonicalBase64(nonce)
  const senderCipher = decodeCanonicalBase64(senderCiphertext)
  const senderNonceBytes = decodeCanonicalBase64(senderNonce)
  return Boolean(
    recipientCipher && recipientNonce && senderCipher && senderNonceBytes &&
    recipientNonce.length === NONCE_BYTES &&
    senderNonceBytes.length === NONCE_BYTES &&
    recipientCipher.length === fileSize + BOX_OVERHEAD_BYTES &&
    senderCipher.length === fileSize + BOX_OVERHEAD_BYTES
  )
}

module.exports = { decodeCanonicalBase64, isValidEncryptedMediaEnvelope, MAX_MEDIA_BYTES }
