const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{16,128}$/
const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/
const MAX_ENVELOPES = 20
const MAX_ENVELOPE_CIPHERTEXT = 10000
const MAX_ENVELOPE_NONCE = 1000
const MAX_TOTAL_ENVELOPE_BYTES = 100000

function isCanonicalBase64(value, maxLength) {
  if (typeof value !== 'string' || !value || value.length > maxLength || !BASE64_PATTERN.test(value)) {
    return false
  }
  return Buffer.from(value, 'base64').toString('base64') === value
}

function validateV2MessageInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Request body must be an object' }
  }

  const allowed = new Set([
    'encryptionVersion', 'protocol', 'receiverId', 'senderDeviceId', 'senderKeyFingerprint',
    'senderDeviceKeySetVersion', 'recipientDeviceKeySetVersion', 'envelopes'
  ])
  if (Object.keys(input).some(key => !allowed.has(key))) {
    return { ok: false, error: 'Unsupported version 2 message field' }
  }

  if (input.encryptionVersion !== 2 || input.protocol !== 'nacl-box-v1') {
    return { ok: false, error: 'Unsupported encryption version or protocol' }
  }
  if (typeof input.receiverId !== 'string' || !/^[a-fA-F0-9]{24}$/.test(input.receiverId)) {
    return { ok: false, error: 'Invalid recipient ID' }
  }
  if (typeof input.senderDeviceId !== 'string' || !DEVICE_ID_PATTERN.test(input.senderDeviceId)) {
    return { ok: false, error: 'Invalid sender device ID' }
  }
  if (typeof input.senderKeyFingerprint !== 'string' || !FINGERPRINT_PATTERN.test(input.senderKeyFingerprint)) {
    return { ok: false, error: 'Invalid sender key fingerprint' }
  }
  for (const field of ['senderDeviceKeySetVersion', 'recipientDeviceKeySetVersion']) {
    if (!Number.isSafeInteger(input[field]) || input[field] < 1) {
      return { ok: false, error: `${field} must be a positive integer` }
    }
  }
  if (!Array.isArray(input.envelopes) || input.envelopes.length < 2 || input.envelopes.length > MAX_ENVELOPES) {
    return { ok: false, error: 'Version 2 messages require 2–20 device envelopes' }
  }

  const ids = new Set()
  let totalBytes = 0
  const envelopes = []
  for (const item of input.envelopes) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        Object.keys(item).some(key => !['deviceId', 'keyFingerprint', 'nonce', 'ciphertext'].includes(key))) {
      return { ok: false, error: 'Invalid envelope structure' }
    }
    if (typeof item.deviceId !== 'string' || !DEVICE_ID_PATTERN.test(item.deviceId) || ids.has(item.deviceId)) {
      return { ok: false, error: 'Invalid or duplicate envelope device ID' }
    }
    if (typeof item.keyFingerprint !== 'string' || !FINGERPRINT_PATTERN.test(item.keyFingerprint)) {
      return { ok: false, error: 'Invalid envelope key fingerprint' }
    }
    if (!isCanonicalBase64(item.nonce, MAX_ENVELOPE_NONCE) ||
        !isCanonicalBase64(item.ciphertext, MAX_ENVELOPE_CIPHERTEXT)) {
      return { ok: false, error: 'Envelope nonce and ciphertext must be canonical base64 within size limits' }
    }
    ids.add(item.deviceId)
    totalBytes += Buffer.byteLength(item.nonce, 'utf8') + Buffer.byteLength(item.ciphertext, 'utf8')
    if (totalBytes > MAX_TOTAL_ENVELOPE_BYTES) {
      return { ok: false, error: 'Total encrypted envelope payload is too large' }
    }
    envelopes.push({
      deviceId: item.deviceId,
      keyFingerprint: item.keyFingerprint,
      nonce: item.nonce,
      ciphertext: item.ciphertext
    })
  }

  if (!ids.has(input.senderDeviceId)) {
    return { ok: false, error: 'Sender device history envelope is required' }
  }

  return {
    ok: true,
    value: {
      encryptionVersion: 2,
      protocol: input.protocol,
      receiverId: input.receiverId.toLowerCase(),
      senderDeviceId: input.senderDeviceId,
      senderKeyFingerprint: input.senderKeyFingerprint,
      senderDeviceKeySetVersion: input.senderDeviceKeySetVersion,
      recipientDeviceKeySetVersion: input.recipientDeviceKeySetVersion,
      envelopes
    }
  }
}

module.exports = { validateV2MessageInput, isCanonicalBase64 }
