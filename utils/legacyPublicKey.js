const LEGACY_NACL_PUBLIC_KEY_BYTES = 32

function normalizeLegacyPublicKey(value) {
  if (typeof value !== 'string') return null
  const key = value.trim()
  if (!key || key.length > 128 || !/^[A-Za-z0-9+/]+={0,2}$/.test(key)) return null

  const decoded = Buffer.from(key, 'base64')
  if (
    decoded.length !== LEGACY_NACL_PUBLIC_KEY_BYTES ||
    decoded.toString('base64') !== key
  ) return null

  return key
}

module.exports = { normalizeLegacyPublicKey }
