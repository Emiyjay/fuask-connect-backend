const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const Report = require('../models/Report')

test('report schema requires reporter, reported user, message, disclosed content and reason', () => {
  const report = new Report({})
  const error = report.validateSync()

  assert.ok(error)
  for (const field of ['reporterId', 'reportedUserId', 'messageId', 'disclosedContent', 'reason']) {
    assert.ok(error.errors[field], `expected ${field} to be required`)
  }
})

test('report schema accepts the exact field names used by the message report route', () => {
  const report = new Report({
    reporterId: new mongoose.Types.ObjectId(),
    reportedUserId: new mongoose.Types.ObjectId(),
    messageId: new mongoose.Types.ObjectId(),
    disclosedContent: 'User-submitted excerpt',
    reason: 'Harassment'
  })

  assert.equal(report.validateSync(), undefined)
  assert.equal(report.status, 'pending')
})

test('report schema rejects oversized disclosed content and reasons', () => {
  const report = new Report({
    reporterId: new mongoose.Types.ObjectId(),
    reportedUserId: new mongoose.Types.ObjectId(),
    messageId: new mongoose.Types.ObjectId(),
    disclosedContent: 'x'.repeat(5001),
    reason: 'x'.repeat(501)
  })

  const error = report.validateSync()
  assert.ok(error.errors.disclosedContent)
  assert.ok(error.errors.reason)
})
