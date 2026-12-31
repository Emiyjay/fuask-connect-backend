const test = require('node:test')
const assert = require('node:assert/strict')
const { registerPublicKey } = require('../utils/registerPublicKey')

test('registers a first public key with an atomic empty-or-same-key condition', async () => {
  const userId = 'user-123'
  const publicKey = Buffer.alloc(32, 5).toString('base64')
  let received

  const User = {
    findOneAndUpdate: async (...args) => {
      received = args
      return { _id: userId }
    }
  }

  const result = await registerPublicKey(User, userId, publicKey)
  assert.equal(result._id, userId)
  assert.deepEqual(received[0], {
    _id: userId,
    $or: [
      { publicKey: null },
      { publicKey: { $exists: false } },
      { publicKey }
    ]
  })
  assert.deepEqual(received[1], { $set: { publicKey } })
  assert.deepEqual(received[2], { new: true, projection: { _id: 1 } })
})

test('returns null when an existing different key prevents replacement', async () => {
  const User = { findOneAndUpdate: async () => null }
  const result = await registerPublicKey(User, 'user-123', Buffer.alloc(32, 6).toString('base64'))
  assert.equal(result, null)
})
