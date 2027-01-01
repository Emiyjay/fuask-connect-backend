const CloudinaryCleanupOutbox = require('../models/CloudinaryCleanupOutbox')
const cloudinary = require('../config/cloudinary')

const POLL_INTERVAL_MS = 10000
const LOCK_TIMEOUT_MS = 2 * 60 * 1000
const BASE_RETRY_MS = 10000
const MAX_RETRY_MS = 6 * 60 * 60 * 1000

function getRetryDelayMs(attempt) {
  const exponent = Math.max(0, Number(attempt || 1) - 1)
  return Math.min(BASE_RETRY_MS * (2 ** exponent), MAX_RETRY_MS)
}

function createCloudinaryCleanupWorker({
  Outbox = CloudinaryCleanupOutbox,
  destroyAsset = (publicId, resourceType) => cloudinary.uploader.destroy(publicId, {
    resource_type: resourceType,
    invalidate: true
  }),
  clock = () => new Date(),
  logger = console
} = {}) {
  let running = false

  async function processOne() {
    const now = clock()
    const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS)
    await Outbox.updateMany(
      {
        status: 'processing',
        lockedAt: { $lte: staleLock },
        $expr: { $gte: [{ $ifNull: ['$attempts', 0] }, { $ifNull: ['$maxAttempts', 8] }] }
      },
      {
        $set: {
          status: 'failed',
          lockedAt: null,
          lastError: 'Cleanup lease expired at retry limit'
        }
      }
    )

    const job = await Outbox.findOneAndUpdate(
      {
        $and: [
          {
            $or: [
              { status: 'pending', nextAttemptAt: { $lte: now } },
              { status: 'processing', lockedAt: { $lte: staleLock } }
            ]
          },
          { $expr: { $lt: [{ $ifNull: ['$attempts', 0] }, { $ifNull: ['$maxAttempts', 8] }] } }
        ]
      },
      { $set: { status: 'processing', lockedAt: now }, $inc: { attempts: 1 } },
      { returnDocument: 'after', sort: { nextAttemptAt: 1, createdAt: 1 } }
    )
    if (!job) return false

    try {
      const response = await destroyAsset(job.publicId, job.resourceType)
      // Cloudinary's "not found" result is idempotent success: the asset is already gone.
      if (!response || !['ok', 'not found'].includes(String(response.result || '').toLowerCase())) {
        throw new Error('Cloudinary did not confirm asset deletion')
      }
      await Outbox.updateOne(
        { _id: job._id, status: 'processing', lockedAt: now },
        { $set: { status: 'completed', completedAt: clock(), lockedAt: null, lastError: null } }
      )
    } catch {
      const exhausted = job.attempts >= job.maxAttempts
      await Outbox.updateOne(
        { _id: job._id, status: 'processing', lockedAt: now },
        {
          $set: {
            status: exhausted ? 'failed' : 'pending',
            nextAttemptAt: new Date(clock().getTime() + getRetryDelayMs(job.attempts)),
            lockedAt: null,
            lastError: 'Cloudinary asset deletion failed'
          }
        }
      )
      logger.error('Cloudinary cleanup attempt failed.')
    }
    return true
  }

  async function tick() {
    if (running) return
    running = true
    try {
      for (let index = 0; index < 10; index += 1) {
        if (!await processOne()) break
      }
    } catch {
      logger.error('Cloudinary cleanup worker failed.')
    } finally {
      running = false
    }
  }

  return { processOne, tick }
}

const defaultWorker = createCloudinaryCleanupWorker()
let timer = null

function startCloudinaryCleanupWorker() {
  if (timer) return
  timer = setInterval(defaultWorker.tick, POLL_INTERVAL_MS)
  timer.unref?.()
  defaultWorker.tick()
  console.info('Cloudinary cleanup worker started.')
}

module.exports = { createCloudinaryCleanupWorker, getRetryDelayMs, startCloudinaryCleanupWorker }
