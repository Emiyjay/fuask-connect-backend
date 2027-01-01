const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Connection = require('../models/Connection')
const { pairKeyFor } = require('../utils/connectionAccess')

test('connection pair key is symmetric and stable', () => {
  const first = new mongoose.Types.ObjectId('507f1f77bcf86cd799439011')
  const second = new mongoose.Types.ObjectId('507f1f77bcf86cd799439012')
  assert.equal(pairKeyFor(first, second), pairKeyFor(second, first))
  assert.equal(pairKeyFor(first, second).split(':').length, 2)
})

test('connection schema limits lifecycle states and enforces unique pair key', () => {
  const statusPath = Connection.schema.path('status')
  assert.deepEqual(statusPath.enumValues, ['pending', 'accepted', 'declined', 'cancelled', 'removed'])
  assert.equal(Connection.schema.path('pairKey').options.unique, true)
  assert.equal(Connection.schema.path('requesterId').isRequired, true)
  assert.equal(Connection.schema.path('recipientId').isRequired, true)
})
