const Connection = require('../models/Connection')
const Block = require('../models/Block')
const Message = require('../models/Message')

function pairKeyFor(firstId, secondId) {
  return [String(firstId), String(secondId)].sort().join(':')
}

async function hasAcceptedConnection(firstId, secondId) {
  const connection = await Connection.findOne({
    pairKey: pairKeyFor(firstId, secondId),
    status: 'accepted'
  }).select('_id')
  return Boolean(connection)
}

async function isBlockedEitherWay(firstId, secondId) {
  const block = await Block.exists({
    $or: [
      { blockerId: firstId, blockedUserId: secondId },
      { blockerId: secondId, blockedUserId: firstId }
    ]
  })
  return Boolean(block)
}

async function hasLegacyConversation(firstId, secondId) {
  // Preserve access to conversations created before connection requests existed.
  // New conversations still require an accepted connection.
  const existing = await Message.exists({
    $or: [
      { senderId: firstId, receiverId: secondId },
      { senderId: secondId, receiverId: firstId }
    ]
  })
  return Boolean(existing)
}

async function canMessage(firstId, secondId) {
  if (await isBlockedEitherWay(firstId, secondId)) return false
  const connection = await Connection.findOne({
    pairKey: pairKeyFor(firstId, secondId)
  }).select('status')
  if (connection) return connection.status === 'accepted'
  return hasLegacyConversation(firstId, secondId)
}

module.exports = { pairKeyFor, hasAcceptedConnection, isBlockedEitherWay, canMessage }
