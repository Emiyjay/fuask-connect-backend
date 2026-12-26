const test = require('node:test')
const assert = require('node:assert/strict')
const {
  getRetryDelayMs,
  createNotificationOutboxWorker
} = require('../utils/notificationOutboxWorker')

const fixedNow = new Date('2026-12-26T12:00:00.000Z')

function makeHarness({ job, deliverJob = async () => {}, clock = () => new Date(fixedNow) } = {}) {
  const updates = []
  const claims = []
  const errors = []
  let claimed = false
  const Outbox = {
    async findOneAndUpdate(filter, update, options) {
      claims.push({ filter, update, options })
      if (!job || claimed) return null
      claimed = true
      return job
    },
    async updateOne(filter, update) {
      updates.push({ filter, update })
      return { modifiedCount: 1 }
    }
  }
  const worker = createNotificationOutboxWorker({
    Outbox,
    deliverJob,
    clock,
    logger: { error: (...args) => errors.push(args) }
  })
  return { worker, updates, claims, errors }
}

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

test('worker completes a successfully delivered job', async () => {
  let delivered = false
  const job = { _id: 'job-1', eventKey: 'event-1', attempts: 1, maxAttempts: 8 }
  const harness = makeHarness({ job, deliverJob: async () => { delivered = true } })

  assert.equal(await harness.worker.processOne(), true)
  assert.equal(delivered, true)
  assert.equal(harness.updates.length, 1)
  assert.equal(harness.updates[0].update.$set.status, 'completed')
  assert.equal(harness.updates[0].update.$set.lockedAt, null)
  assert.equal(harness.updates[0].update.$set.lastError, null)
})

test('worker schedules a failed delivery for retry with bounded backoff', async () => {
  const job = { _id: 'job-2', eventKey: 'event-2', attempts: 2, maxAttempts: 8 }
  const harness = makeHarness({
    job,
    deliverJob: async () => { throw new Error('temporary provider failure') }
  })

  assert.equal(await harness.worker.processOne(), true)
  assert.equal(harness.updates[0].update.$set.status, 'pending')
  assert.equal(harness.updates[0].update.$set.nextAttemptAt.toISOString(), '2026-12-26T12:00:10.000Z')
  assert.equal(harness.updates[0].update.$set.lastError, 'temporary provider failure')
  assert.equal(harness.errors.length, 1)
})

test('worker marks a job failed after its final permitted attempt', async () => {
  const job = { _id: 'job-3', eventKey: 'event-3', attempts: 8, maxAttempts: 8 }
  const harness = makeHarness({
    job,
    deliverJob: async () => { throw new Error('permanent failure') }
  })

  await harness.worker.processOne()
  assert.equal(harness.updates[0].update.$set.status, 'failed')
})

test('worker does not update the outbox when no eligible job exists', async () => {
  const harness = makeHarness()
  assert.equal(await harness.worker.processOne(), false)
  assert.equal(harness.updates.length, 0)
})

test('worker claim includes pending jobs and stale processing locks', async () => {
  const job = { _id: 'job-4', eventKey: 'event-4', attempts: 1, maxAttempts: 8 }
  const harness = makeHarness({ job })
  await harness.worker.processOne()

  const claim = harness.claims[0]
  assert.equal(claim.filter.$or.length, 2)
  assert.equal(claim.filter.$or[0].status, 'pending')
  assert.equal(claim.filter.$or[1].status, 'processing')
  assert.equal(claim.update.$inc.attempts, 1)
  assert.equal(claim.options.new, true)
})

test('worker tick prevents overlapping poll cycles', async () => {
  let releaseDelivery
  const job = { _id: 'job-5', eventKey: 'event-5', attempts: 1, maxAttempts: 8 }
  const harness = makeHarness({
    job,
    deliverJob: () => new Promise(resolve => { releaseDelivery = resolve })
  })

  const first = harness.worker.tick()
  await new Promise(resolve => setImmediate(resolve))
  const second = harness.worker.tick()
  releaseDelivery()
  await Promise.all([first, second])
  assert.equal(harness.claims.length, 2) // one successful claim, then one empty poll
})
