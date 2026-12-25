const test = require('node:test')
const assert = require('node:assert/strict')
const { getRetryDelayMs } = require('../utils/notificationOutboxWorker')

test('notification outbox retry delay increases exponentially', () => {
  assert.equal(getRetryDelayMs(1), 5000)
  assert.equal(getRetryDelayMs(2), 10000)
  assert.equal(getRetryDelayMs(3), 20000)
})

test('notification outbox retry delay is bounded at one hour', () => {
  assert.equal(getRetryDelayMs(20), 60 * 60 * 1000)
})

test('notification outbox retry delay handles an absent attempt defensively', () => {
  assert.equal(getRetryDelayMs(undefined), 5000)
})
