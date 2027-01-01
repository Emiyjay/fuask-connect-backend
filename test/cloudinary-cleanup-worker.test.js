const test = require('node:test')
const assert = require('node:assert/strict')
const {
  createCloudinaryCleanupWorker,
  getRetryDelayMs
} = require('../utils/cloudinaryCleanupWorker')

const fixedNow = new Date('2027-01-01T12:00:00.000Z')

function harness({ job, destroyAsset = async () => ({ result: 'ok' }) } = {}) {
  const updates = []
  const errors = []
  let claimed = false
  const Outbox = {
    async updateMany(filter, update) {
      updates.push({ operation: 'updateMany', filter, update })
      return { modifiedCount: 0 }
    },
    async findOneAndUpdate(filter, update, options) {
      if (!job || claimed) return null
      claimed = true
      return job
    },
    async updateOne(filter, update) {
      updates.push({ operation: 'updateOne', filter, update })
      return { modifiedCount: 1 }
    }
  }
  const worker = createCloudinaryCleanupWorker({
    Outbox,
    destroyAsset,
    clock: () => new Date(fixedNow),
    logger: { error: (...args) => errors.push(args) }
  })
  return { worker, updates, errors }
}

test('Cloudinary cleanup retry delay is exponential and capped at six hours', () => {
  assert.equal(getRetryDelayMs(1), 10000)
  assert.equal(getRetryDelayMs(2), 20000)
  assert.equal(getRetryDelayMs(3), 40000)
  assert.equal(getRetryDelayMs(20), 6 * 60 * 60 * 1000)
})

test('worker marks successful Cloudinary deletion as completed', async () => {
  const job = { _id: 'cleanup-1', publicId: 'uploads/file', resourceType: 'raw', attempts: 1, maxAttempts: 8 }
  const calls = []
  const h = harness({ job, destroyAsset: async (...args) => { calls.push(args); return { result: 'ok' } } })
  assert.equal(await h.worker.processOne(), true)
  assert.deepEqual(calls, [['uploads/file', 'raw']])
  const update = h.updates.find(item => item.operation === 'updateOne')
  assert.equal(update.update.$set.status, 'completed')
  assert.equal(update.update.$set.lastError, null)
})

test('already-missing Cloudinary asset is treated as successful idempotent cleanup', async () => {
  const h = harness({
    job: { _id: 'cleanup-2', publicId: 'uploads/missing', resourceType: 'image', attempts: 1, maxAttempts: 8 },
    destroyAsset: async () => ({ result: 'not found' })
  })
  await h.worker.processOne()
  assert.equal(h.updates.find(item => item.operation === 'updateOne').update.$set.status, 'completed')
})

test('failed Cloudinary deletion is retried with bounded backoff and generic error state', async () => {
  const h = harness({
    job: { _id: 'cleanup-3', publicId: 'uploads/retry', resourceType: 'image', attempts: 2, maxAttempts: 8 },
    destroyAsset: async () => { throw new Error('provider response contains private details') }
  })
  await h.worker.processOne()
  const update = h.updates.find(item => item.operation === 'updateOne')
  assert.equal(update.update.$set.status, 'pending')
  assert.equal(update.update.$set.nextAttemptAt.toISOString(), '2027-01-01T12:00:20.000Z')
  assert.equal(update.update.$set.lastError, 'Cloudinary asset deletion failed')
  assert.equal(h.errors.length, 1)
})

test('worker marks cleanup failed after its final permitted attempt', async () => {
  const h = harness({
    job: { _id: 'cleanup-4', publicId: 'uploads/permanent', resourceType: 'raw', attempts: 8, maxAttempts: 8 },
    destroyAsset: async () => { throw new Error('permanent provider failure') }
  })
  await h.worker.processOne()
  assert.equal(h.updates.find(item => item.operation === 'updateOne').update.$set.status, 'failed')
})
