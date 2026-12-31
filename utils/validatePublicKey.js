'use strict'

// tweetnacl.box public keys are exactly 32 bytes. Accept only canonical
// standard base64 so permissive Buffer decoding cannot normalize malformed input.
function isValidNaClPublicKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) {
    return false
  }

  const decoded = Buffer.from(value, 'base64')
  return decoded.length === 32 && decoded.toString('base64') === value
}

module.exports = { isValidNaClPublicKey }
