const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { parseCursor, parseLimit } = require('../routes/notifications')

test('notification cursor requires both timestamp and ObjectId tie-breaker', () => {
  assert.equal(parseCursor(undefined, undefined).valid, true)
  assert.equal(parseCursor('2026-12-26T10:00:00.000Z', undefined).valid, false)
  assert.equal(parseCursor(undefined, '507f1f77bcf86cd799439011').valid, false)
  assert.equal(parseCursor('not-a-date', '507f1f77bcf86cd799439011').valid, false)
  assert.equal(parseCursor('2026-12-26T10:00:00.000Z', 'not-an-id').valid, false)
})

test('notification cursor builds stable compound descending boundary', () => {
  const id = '507f1f77bcf86cd799439011'
  const result = parseCursor('2026-12-26T10:00:00.000Z', id)
  assert.equal(result.valid, true)
  assert.equal(result.filter.$or.length, 2)
  assert.deepEqual(result.filter.$or[0].createdAt.$lt, new Date('2026-12-26T10:00:00.000Z'))
  assert.equal(result.filter.$or[1]._id.toHexString(), new mongoose.Types.ObjectId(id).toHexString())
})

test('notification limit is bounded to 1–50 with a safe default', () => {
  assert.equal(parseLimit(undefined), 20)
  assert.equal(parseLimit('0'), 20)
  assert.equal(parseLimit('-1'), 20)
  assert.equal(parseLimit('25'), 25)
  assert.equal(parseLimit('500'), 50)
})
