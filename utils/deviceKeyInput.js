const crypto = require('node:crypto')
const { normalizeLegacyPublicKey } = require('./legacyPublicKey')

function validateDeviceKeyInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, error: 'Device key payload is required' }
  }

  const { deviceId, protocol, publicKey, label } = input

  if (typeof deviceId !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(deviceId)) {
    return { ok: false, error: 'deviceId must be 16–128 URL-safe characters' }
  }

  if (protocol !== 'nacl-box-v1') {
    return { ok: false, error: 'Unsupported messaging key protocol' }
  }

  const normalizedPublicKey = normalizeLegacyPublicKey(publicKey)
  if (!normalizedPublicKey) {
    return { ok: false, error: 'publicKey must be a valid base64-encoded 32-byte NaCl public key' }
  }

  if (label !== undefined && label !== null &&
      (typeof label !== 'string' || label.trim().length > 80)) {
    return { ok: false, error: 'label must be a string of at most 80 characters' }
  }

  const fingerprint = crypto
    .createHash('sha256')
    .update('FUASK-DEVICE-KEY\0', 'utf8')
    .update(protocol, 'utf8')
    .update('\0', 'utf8')
    .update(Buffer.from(normalizedPublicKey, 'base64'))
    .digest('hex')

  return {
    ok: true,
    value: {
      deviceId,
      protocol,
      publicKey: normalizedPublicKey,
      fingerprint,
      label: typeof label === 'string' && label.trim() ? label.trim() : null
    }
  }
}

module.exports = { validateDeviceKeyInput }
