const test = require('node:test')
const assert = require('node:assert/strict')

const Connection = require('../models/Connection')
const Block = require('../models/Block')
const Message = require('../models/Message')
const { canMessage } = require('../utils/connectionAccess')

const firstId = '507f1f77bcf86cd799439011'
const secondId = '507f1f77bcf86cd799439012'
const originals = {
  findOne: Connection.findOne,
  blockExists: Block.exists,
  messageExists: Message.exists
}

test('blocks deny messaging even when an accepted connection or old conversation exists', async () => {
  Block.exists = async () => ({ _id: 'blocked' })
  Connection.findOne = () => ({ select: async () => ({ status: 'accepted' }) })
  Message.exists = async () => ({ _id: 'old-message' })
  assert.equal(await canMessage(firstId, secondId), false)
})

test('accepted connections can message', async () => {
  Block.exists = async () => null
  Connection.findOne = () => ({ select: async () => ({ status: 'accepted' }) })
  Message.exists = async () => { throw new Error('legacy lookup should not run') }
  assert.equal(await canMessage(firstId, secondId), true)
})

test('existing conversations remain accessible during connection rollout', async () => {
  Block.exists = async () => null
  Connection.findOne = () => ({ select: async () => null })
  Message.exists = async () => ({ _id: 'old-message' })
  assert.equal(await canMessage(firstId, secondId), true)
})


test('removed or declined connections cannot use the legacy-conversation fallback', async () => {
  Block.exists = async () => null
  Connection.findOne = () => ({ select: async () => ({ status: 'removed' }) })
  Message.exists = async () => ({ _id: 'old-message' })
  assert.equal(await canMessage(firstId, secondId), false)
})

test('new conversations require an accepted connection', async () => {
  Block.exists = async () => null
  Connection.findOne = () => ({ select: async () => null })
  Message.exists = async () => null
  assert.equal(await canMessage(firstId, secondId), false)
})

test.after(() => {
  Connection.findOne = originals.findOne
  Block.exists = originals.blockExists
  Message.exists = originals.messageExists
})
