'use strict'

// Register a first key or accept an idempotent re-registration. Never silently
// replace an established identity key: doing so can strand old conversations.
async function registerPublicKey(User, userId, publicKey) {
  return User.findOneAndUpdate(
    {
      _id: userId,
      $or: [
        { publicKey: null },
        { publicKey: { $exists: false } },
        { publicKey }
      ]
    },
    { $set: { publicKey } },
    { new: true, projection: { _id: 1 } }
  )
}

module.exports = { registerPublicKey }
