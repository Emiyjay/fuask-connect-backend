const Connection = require('../models/Connection')
const Block = require('../models/Block')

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

async function canMessage(firstId, secondId) {
  if (await isBlockedEitherWay(firstId, secondId)) return false
  return hasAcceptedConnection(firstId, secondId)
}

module.exports = { pairKeyFor, hasAcceptedConnection, isBlockedEitherWay, canMessage }
