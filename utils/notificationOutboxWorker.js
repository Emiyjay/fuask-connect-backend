const NotificationOutbox = require('../models/NotificationOutbox')
const { createLevelNotifications } = require('./academicNotifications')
const { createAnnouncementNotifications } = require('./announcementNotifications')

const POLL_INTERVAL_MS = 5000
const LOCK_TIMEOUT_MS = 2 * 60 * 1000
const BASE_RETRY_MS = 5000
const MAX_RETRY_MS = 60 * 60 * 1000

function getRetryDelayMs(attempt) {
  const exponent = Math.max(0, Number(attempt || 1) - 1)
  return Math.min(BASE_RETRY_MS * (2 ** exponent), MAX_RETRY_MS)
}

async function deliver(job) {
  if (job.type === 'academic') return createLevelNotifications(job.payload)
  if (job.type === 'announcement') return createAnnouncementNotifications(job.payload)
  throw new Error(`Unsupported notification outbox type: ${job.type}`)
}

function createNotificationOutboxWorker({
  Outbox = NotificationOutbox,
  deliverJob = deliver,
  clock = () => new Date(),
  logger = console
} = {}) {
  let running = false

  async function processOne() {
    const now = clock()
    const staleLock = new Date(now.getTime() - LOCK_TIMEOUT_MS)
    // A worker may crash on its final permitted attempt. Do not revive that
    // event indefinitely when its processing lease expires.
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
          lastError: 'Worker lock expired after maximum delivery attempts'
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
      {
        $set: { status: 'processing', lockedAt: now },
        $inc: { attempts: 1 }
      },
      { new: true, sort: { nextAttemptAt: 1, createdAt: 1 } }
    )
    if (!job) return false

    try {
      await deliverJob(job)
      await Outbox.updateOne(
        { _id: job._id, status: 'processing', lockedAt: now },
        { $set: { status: 'completed', completedAt: clock(), lockedAt: null, lastError: null } }
      )
    } catch (error) {
      const exhausted = job.attempts >= job.maxAttempts
      const delay = getRetryDelayMs(job.attempts)
      await Outbox.updateOne(
        { _id: job._id, status: 'processing', lockedAt: now },
        {
          $set: {
            status: exhausted ? 'failed' : 'pending',
            nextAttemptAt: new Date(clock().getTime() + delay),
            lockedAt: null,
            lastError: String(error.message || error).slice(0, 1000)
          }
        }
      )
      logger.error('Notification outbox delivery failed:', job.eventKey, { errorName: error?.name || 'Error', errorCode: error?.code || undefined })
    }
    return true
  }

  async function tick() {
    if (running) return
    running = true
    try {
      // Bound each poll cycle so inbox fan-out cannot monopolise the API process.
      for (let index = 0; index < 10; index += 1) {
        const processed = await processOne()
        if (!processed) break
      }
    } catch (error) {
      logger.error('Notification outbox worker error:', error.message || error)
    } finally {
      running = false
    }
  }

  return { processOne, tick }
}

const defaultWorker = createNotificationOutboxWorker()
let timer = null

function startNotificationOutboxWorker() {
  if (timer) return
  timer = setInterval(defaultWorker.tick, POLL_INTERVAL_MS)
  timer.unref?.()
  defaultWorker.tick()
  console.log('Notification outbox worker started')
}

module.exports = {
  startNotificationOutboxWorker,
  processOne: defaultWorker.processOne,
  getRetryDelayMs,
  createNotificationOutboxWorker
}
